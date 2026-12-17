import {randomUUID} from 'node:crypto';
import {feedbackMailPayload,PROJECT_REGISTRATION_REMINDER_MAIL,projectRegistrationReminderPayload} from './mail-content.mjs';
import {COURSE_STUDENTS_CTE,RANKING_CTES,STUDENT_ACTIVITY_CTES,STUDENT_FEEDBACK_COUNTS_CTES,groupStudentActivity} from './student-activity.mjs';
export const HELPFULNESS_DDL=`
 CREATE TABLE IF NOT EXISTS feedback_helpful(
  feedback_id TEXT NOT NULL REFERENCES feedbacks(id),
  user_id TEXT NOT NULL REFERENCES profiles(id),
  created_at BIGINT NOT NULL,
  PRIMARY KEY(feedback_id,user_id)
 );
 CREATE INDEX IF NOT EXISTS feedback_helpful_week ON feedback_helpful(created_at,feedback_id);
`;

export function migrateCommunity(db){
 if(db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get('20261117-community'))return;
 db.exec('BEGIN IMMEDIATE');
 try{
  const add=(table,name,type)=>{if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===name))db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);};
  add('memberships','status',"TEXT NOT NULL DEFAULT 'active'");add('notifications','due_at','INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS support_messages(id TEXT PRIMARY KEY,course_id TEXT NOT NULL REFERENCES courses(id),author_id TEXT NOT NULL REFERENCES profiles(id),category TEXT NOT NULL,content TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',created_at INTEGER NOT NULL,resolved_at INTEGER);
   CREATE INDEX IF NOT EXISTS support_course ON support_messages(course_id,created_at);
   CREATE TABLE IF NOT EXISTS mail_windows(recipient_id TEXT REFERENCES profiles(id),course_id TEXT REFERENCES courses(id),next_at INTEGER NOT NULL,PRIMARY KEY(recipient_id,course_id));
   CREATE INDEX IF NOT EXISTS notification_due ON notifications(status,type,due_at);
   UPDATE memberships SET status='left' WHERE active=0;
   UPDATE notifications SET due_at=created_at+60000 WHERE type='feedback' AND status='pending' AND due_at=0;`);
  db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run('20261117-community',Date.now());db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export function migrateMailInterval(db){
 if(db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get('20261117-one-minute-mail'))return;
 db.exec('BEGIN IMMEDIATE');
 try{
  db.exec("UPDATE notifications SET due_at=created_at+60000 WHERE type='feedback' AND status='pending';UPDATE mail_windows SET next_at=next_at-1740000");
  db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run('20261117-one-minute-mail',Date.now());db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export function createCommunity({one,all,run,transaction,admin,member,check,text,idempotent,mailFrom,reportEmail,allocateNickname,projectReminderRecipient}){
 function repairNicknames(){
  if(one('SELECT 1 FROM schema_migrations WHERE id=?','20261117-nicknames'))return;
  return transaction(()=>{for(const m of all("SELECT * FROM memberships WHERE nickname LIKE '호기심 많은 여우-%' ORDER BY course_id,user_id")){
   if(!/^호기심 많은 여우-[0-9a-f]{6}$/i.test(m.nickname))continue;
   const name=allocateNickname(m.course_id);run('UPDATE memberships SET nickname=? WHERE user_id=? AND course_id=?',name,m.user_id,m.course_id);
   run('UPDATE feedbacks SET nickname=? WHERE author_id=? AND project_id IN (SELECT id FROM projects WHERE course_id=?)',name,m.user_id,m.course_id);
  }run('INSERT INTO schema_migrations VALUES(?,?)','20261117-nicknames',Date.now());});
 }
 function roster(user,course){
  admin(user,course);
  return all(`WITH ${COURSE_STUDENTS_CTE}, ${STUDENT_FEEDBACK_COUNTS_CTES}, project_counts AS (
      SELECT owner_id,COUNT(*) AS n FROM projects WHERE course_id=? GROUP BY owner_id
    )
    SELECT p.id,m.nickname,p.email,p.student_number studentNumber,m.status,
      COALESCE(project_counts.n,0) AS project_count,COALESCE(feedback_counts.n,0) AS feedback_count,
      COALESCE(helpful_counts.n,0) AS helpful_received
    FROM memberships m JOIN profiles p ON p.id=m.user_id
    LEFT JOIN project_counts ON project_counts.owner_id=m.user_id
    LEFT JOIN feedback_counts ON feedback_counts.author_id=m.user_id
    LEFT JOIN helpful_counts ON helpful_counts.author_id=m.user_id
    WHERE m.course_id=? AND p.role='student'
    ORDER BY m.nickname`,course,course,course,course);
 }
 function boardRankings(user,course){
  member(user,course);
  const rows=all(`WITH ${COURSE_STUDENTS_CTE}, ${STUDENT_FEEDBACK_COUNTS_CTES}
    SELECT s.nickname,COALESCE(feedback_counts.n,0) AS feedback_count,
      COALESCE(helpful_counts.n,0) AS helpful_received
    FROM ranked_students s
    LEFT JOIN feedback_counts ON feedback_counts.author_id=s.id
    LEFT JOIN helpful_counts ON helpful_counts.author_id=s.id
    ORDER BY s.nickname`,course,course);
  const rank=field=>rows.map(row=>({nickname:row.nickname,count:Number(row[field])}))
    .sort((a,b)=>b.count-a.count);
  return {
    commentReport:rank('feedback_count'),
    helpfulRanking:rank('helpful_received').filter(row=>row.count>0)
  };
 }
 function commentReport(user,course){
  return boardRankings(user,course).commentReport;
 }
 function helpfulSummary(user,course,projectId){
  member(user,course);
  // Preserve a member's own toggle even when their reaction does not count.
  return all(`WITH ${COURSE_STUDENTS_CTE}, ${RANKING_CTES}
    SELECT f.id,COUNT(r.counted_by) AS total,
    MAX(CASE WHEN r.user_id=? THEN 1 ELSE 0 END) AS mine,
    MAX(CASE WHEN r.counted_by=p.owner_id THEN 1 ELSE 0 END) AS owner_mark
    FROM visible_feedback f JOIN projects p ON p.id=f.project_id
    JOIN helpful_votes r ON r.feedback_id=f.id
    WHERE ${projectId?'p.id':'f.author_id'}=? AND (r.counted_by IS NOT NULL OR r.user_id=?)
    GROUP BY f.id`,course,course,user.id,projectId||user.id,user.id);
 }
 function topHelpful(user,course){
  member(user,course);
  return all(`WITH ${COURSE_STUDENTS_CTE}, ${RANKING_CTES}
    SELECT f.id,p.id AS project_id,f.version,v.title AS project_title,f.content,f.nickname,COUNT(*) AS votes
    FROM projects p JOIN feedbacks f ON f.project_id=p.id
    JOIN versions v ON v.project_id=f.project_id AND v.version=f.version
    JOIN helpful_votes r ON r.feedback_id=f.id AND r.counted_by IS NOT NULL
    GROUP BY f.id,p.id,f.version,v.title,f.content,f.nickname,f.created_at
    ORDER BY votes DESC,MAX(r.created_at) DESC,f.id LIMIT 5`,course,course);
 }
 function studentActivity(user,course){
  admin(user,course);
  const rows=all(`WITH ${COURSE_STUDENTS_CTE}, ${STUDENT_ACTIVITY_CTES}
    SELECT nickname,status,feedback_count,helpful_received,project_id,title,current_version,archived,hidden
    FROM student_activity ORDER BY nickname,updated_at DESC,project_id`,course,course);
  return [...groupStudentActivity(rows).values()].map(({helpfulReceived,...legacyActivity})=>legacyActivity);
 }
 function feedbackByNickname(user,course,nickname,staff=false){
  if(staff)admin(user,course);
  else member(user,course);
  const name=text(nickname,'닉네임',120);
  return all(`WITH ${COURSE_STUDENTS_CTE}, ${RANKING_CTES}
    SELECT f.id,f.project_id,f.version,v.title AS project_title,f.content,f.created_at,
    CASE WHEN f.author_id=? THEN 1 ELSE 0 END AS authored_by_me,
    COUNT(r.counted_by) AS votes,MAX(CASE WHEN r.user_id=? THEN 1 ELSE 0 END) AS voted_by_me
    FROM memberships author
    JOIN profiles profile ON profile.id=author.user_id AND profile.role='student'
    JOIN feedbacks f ON f.author_id=author.user_id
    JOIN projects p ON p.id=f.project_id AND p.course_id=author.course_id
    JOIN versions v ON v.project_id=p.id AND v.version=f.version
    LEFT JOIN helpful_votes r ON r.feedback_id=f.id
    WHERE author.course_id=? AND author.nickname=?
      ${staff?'':"AND author.active=1 AND author.status='active'"}
      AND p.hidden=0 AND p.archived=0 AND f.kind='feedback' AND f.deleted=0 AND f.hidden=0
    GROUP BY f.id,f.project_id,f.version,v.title,f.content,f.created_at,f.author_id
    ORDER BY f.created_at DESC,f.id`,course,course,user.id,user.id,course,name);
 }
 function manageStudent(user,body){
  admin(user,body.courseId);check(['suspend','remove','restore'].includes(body.disposition),'처리 방법을 확인해 주세요.');const reason=text(body.reason,'처리 사유',500,2);
  return transaction(()=>{const target=one("SELECT m.* FROM memberships m JOIN profiles p ON p.id=m.user_id WHERE m.user_id=? AND m.course_id=? AND p.role='student'",body.studentId,body.courseId);check(target,'이 강의의 학생이 아닙니다.',404);
   const status=body.disposition==='restore'?'active':body.disposition==='suspend'?'suspended':'left';
   run('UPDATE memberships SET active=?,status=? WHERE user_id=? AND course_id=?',status==='active'?1:0,status,body.studentId,body.courseId);
   if(status!=='active')run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE recipient_id=? AND course_id=? AND type IN ('feedback','admin-mail') AND status IN ('pending','failed')",Date.now(),body.studentId,body.courseId);
   run('INSERT INTO moderation_log VALUES(?,?,?,?,?,?,?)',randomUUID(),user.id,body.studentId,'membership',status==='active'?0:1,`${status}: ${reason}`,Date.now());
   return {message:status==='active'?'강의 이용을 다시 허용했어요.':status==='suspended'?'이 강의의 이용을 정지했어요.':'이 강의에서 탈퇴 처리했어요. 기존 작성물은 보존됩니다.'};
  });
 }
 function queueMessage({recipient,course,type,payload,eventKey}){const id=randomUUID(),now=Date.now();run('INSERT INTO notifications(id,recipient_id,course_id,type,payload,created_at,updated_at,due_at,event_key) VALUES(?,?,?,?,?,?,?,?,?)',id,recipient,course,type,JSON.stringify(payload),now,now,now,eventKey);return id;}
 function submitSupport(user,body,origin){
  member(user,body.courseId);check(user.role==='student','학생 계정에서 제안과 버그를 접수할 수 있어요.',403);check(['suggestion','bug'].includes(body.category),'제안 또는 버그를 선택해 주세요.');const content=text(body.content,'접수 내용',3000,10);
  return idempotent(user,'support',body,()=>{const id=randomUUID(),now=Date.now(),teacher=one('SELECT owner_id FROM courses WHERE id=?',body.courseId);check(teacher?.owner_id,'담당 교수를 찾을 수 없어요.',409);
   run('INSERT INTO support_messages(id,course_id,author_id,category,content,created_at) VALUES(?,?,?,?,?,?)',id,body.courseId,user.id,body.category,content,now);
   const notificationId=queueMessage({recipient:teacher.owner_id,course:body.courseId,type:'support',eventKey:`support/${id}`,payload:{from:mailFrom,to:reportEmail,subject:`[프로참견러] ${body.category==='bug'?'버그 신고':'서비스 제안'} 접수`,text:`${content}\n\n퍼실리테이터 메뉴에서 확인: ${origin}/?course=${encodeURIComponent(body.courseId)}&view=admin#support-${id}\n\n작성 계정은 퍼실리테이터 메뉴에서만 확인할 수 있습니다.`}});
   return {message:'담당 교수에게 접수했어요. 다른 학생에게는 공개되지 않습니다.',supportId:id,notificationId};
  });
 }
 function supportInbox(user,course){admin(user,course);return all('SELECT s.*,m.nickname FROM support_messages s JOIN memberships m ON m.user_id=s.author_id AND m.course_id=s.course_id WHERE s.course_id=? ORDER BY s.created_at DESC LIMIT 100',course);}
 function resolveSupport(user,body){
  admin(user,body.courseId);
  check(['open','resolved'].includes(body.status),'접수 상태를 확인해 주세요.');
  return transaction(()=>{
   const now=Date.now(),resolved=body.status==='resolved';
   const updated=run('UPDATE support_messages SET status=?,resolved_at=? WHERE id=? AND course_id=?',body.status,resolved?now:null,body.supportId,body.courseId);
   check(updated.changes,'접수 내역이 없습니다.',404);
   if(resolved)run(`UPDATE notifications SET status='cancelled',payload=NULL,updated_at=?
    WHERE course_id=? AND type='support' AND event_key=? AND status IN ('pending','failed')`,
    now,body.courseId,`support/${body.supportId}`);
   return{message:'접수 상태를 변경했어요.'};
  });
 }
 function supportIdentity(user,body){admin(user,body.courseId);const p=one('SELECT p.email,p.student_number FROM support_messages s JOIN profiles p ON p.id=s.author_id WHERE s.id=? AND s.course_id=?',body.supportId,body.courseId);check(p,'접수 내역이 없습니다.',404);return p;}
 function teacherMail(user,body,origin){
  admin(user,body.courseId);const target=one("SELECT p.id,p.email FROM memberships m JOIN profiles p ON p.id=m.user_id WHERE m.user_id=? AND m.course_id=? AND p.role='student' AND m.status='active'",body.studentId,body.courseId);check(target,'현재 참여 중인 학생에게만 발송할 수 있어요.',404);
  const subject=text(body.subject,'메일 제목',120),content=text(body.content,'메일 본문',5000,2);
  return idempotent(user,'teacher-mail',body,()=>({message:'학생에게 보낼 메일을 접수했어요.',notificationId:queueMessage({recipient:target.id,course:body.courseId,type:'admin-mail',eventKey:`teacher/${user.id}/${body.requestId}`,payload:{from:mailFrom,to:target.email,replyTo:reportEmail,subject:`[담당 교수] ${subject}`,text:`${content}\n\n이 메일은 담당 교수가 보낸 강의 운영 안내입니다.\n서비스: ${origin}\n문의: ${reportEmail}`}})}));
 }
 function projectRegistrationReminder(user,body,origin){
  const courseId=text(body.courseId,'강의',80);
  admin(user,courseId);
  const studentId=text(body.studentId,'학생',100);
  return idempotent(user,PROJECT_REGISTRATION_REMINDER_MAIL,body,()=>{
   const target=projectReminderRecipient(courseId,studentId);
   check(target,'공식 명단에 연결된 프로젝트 미등록 학생에게만 안내할 수 있어요.',409);
   const existing=one(`SELECT id FROM notifications WHERE course_id=? AND recipient_id=? AND type=?
     AND status IN ('pending','processing','unknown') ORDER BY created_at DESC,id DESC LIMIT 1`,courseId,studentId,PROJECT_REGISTRATION_REMINDER_MAIL);
   if(existing)return {message:'이미 이 학생에게 등록 안내를 접수했어요.',notificationId:existing.id};
   const payload=projectRegistrationReminderPayload({from:mailFrom,to:target.email,replyTo:reportEmail,language:target.language,origin,courseId});
   const notificationId=queueMessage({recipient:studentId,course:courseId,type:PROJECT_REGISTRATION_REMINDER_MAIL,
    payload,eventKey:`${PROJECT_REGISTRATION_REMINDER_MAIL}/${user.id}/${body.requestId}`});
   return {message:'프로젝트 등록 안내를 접수했어요.',notificationId};
  });
 }
 function notificationFeedbackPayload(id){
  const row=one("SELECT n.*,f.content mail_content,f.nickname mail_nickname,f.tag mail_tag,f.version mail_version,p.id mail_project_id,v.title mail_title,r.email mail_to,r.language mail_language FROM notifications n JOIN feedbacks f ON f.id=n.feedback_id JOIN projects p ON p.id=f.project_id AND p.owner_id=n.recipient_id AND p.course_id=n.course_id JOIN versions v ON v.project_id=f.project_id AND v.version=f.version JOIN profiles r ON r.id=n.recipient_id WHERE n.id=? AND f.kind='feedback' AND f.deleted=0 AND f.hidden=0 AND p.hidden=0 AND p.archived=0",id);
  return row?feedbackMailPayload([row],mailFrom):null;
 }
 function digestRecipients(now=Date.now()){return all("SELECT n.recipient_id,n.course_id FROM notifications n LEFT JOIN mail_windows w ON w.recipient_id=n.recipient_id AND w.course_id=n.course_id WHERE n.type='feedback' AND n.status='pending' AND n.attempts<4 GROUP BY n.recipient_id,n.course_id,w.next_at HAVING MIN(n.due_at)<=? AND coalesce(w.next_at,0)<=? ORDER BY MIN(n.due_at),n.recipient_id,n.course_id LIMIT 80",now,now);}
 function claimDigest(recipient,course,now=Date.now()){
  return transaction(()=>{const window=one('SELECT next_at FROM mail_windows WHERE recipient_id=? AND course_id=?',recipient,course);if(window&&window.next_at>now)return null;
   const membership=one("SELECT 1 FROM memberships WHERE user_id=? AND course_id=? AND active=1 AND status='active' AND mail_enabled=1",recipient,course);
   if(!membership){run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE recipient_id=? AND course_id=? AND type='feedback' AND status='pending'",now,recipient,course);return null;}
   run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE recipient_id=? AND course_id=? AND type='feedback' AND status='pending' AND NOT EXISTS(SELECT 1 FROM feedbacks f JOIN projects p ON p.id=f.project_id WHERE f.id=notifications.feedback_id AND f.deleted=0 AND f.hidden=0 AND p.hidden=0 AND p.archived=0 AND p.owner_id=notifications.recipient_id AND p.course_id=notifications.course_id AND f.kind='feedback')",now,recipient,course);
   // One SMTP result governs the entire batch. New comments must not inherit exhausted retries.
   const due=one(`SELECT attempts FROM notifications WHERE recipient_id=? AND course_id=? AND type='feedback'
    AND status='pending' AND attempts<4 AND due_at<=? AND payload IS NOT NULL
    ORDER BY due_at,created_at,id LIMIT 1`,recipient,course,now);
   if(!due)return null;
   const items=all(`SELECT n.*,f.content mail_content,f.nickname mail_nickname,f.tag mail_tag,f.version mail_version,
    p.id mail_project_id,v.title mail_title,r.email mail_to,r.language mail_language FROM notifications n
    JOIN feedbacks f ON f.id=n.feedback_id
    JOIN projects p ON p.id=f.project_id AND p.owner_id=n.recipient_id AND p.course_id=n.course_id
    JOIN versions v ON v.project_id=f.project_id AND v.version=f.version JOIN profiles r ON r.id=n.recipient_id
    WHERE n.recipient_id=? AND n.course_id=? AND n.type='feedback' AND n.status='pending'
    AND n.attempts=? AND (n.attempts=0 OR n.due_at<=?) AND n.payload IS NOT NULL
    ORDER BY n.due_at,n.created_at,n.id LIMIT 40`,recipient,course,due.attempts,now);
   if(!items.length)return null;
   // A concurrent cancellation or single-message retry may have claimed some rows already.
   const claimed=all(`UPDATE notifications SET status='processing',attempts=attempts+1,
    first_attempt_at=coalesce(first_attempt_at,?),updated_at=?
    WHERE status='pending' AND attempts=? AND id IN (${items.map(()=>'?').join(',')}) RETURNING id`,
    now,now,due.attempts,...items.map(n=>n.id));
   if(!claimed.length)return null;
   const ids=new Set(claimed.map(n=>n.id));
   const batch=items.filter(n=>ids.has(n.id));
   run('INSERT INTO mail_windows(recipient_id,course_id,next_at) VALUES(?,?,?) ON CONFLICT(recipient_id,course_id) DO UPDATE SET next_at=excluded.next_at',recipient,course,now+60000);
   return{ids:batch.map(n=>n.id),attempts:due.attempts+1,payload:feedbackMailPayload(batch,mailFrom)};
  });
 }
 return{notificationFeedbackPayload,repairNicknames,roster,boardRankings,commentReport,helpfulSummary,topHelpful,studentActivity,feedbackByNickname,manageStudent,submitSupport,supportInbox,resolveSupport,supportIdentity,teacherMail,projectRegistrationReminder,digestRecipients,claimDigest};
}
