import { randomBytes, randomUUID, createHash } from 'node:crypto';
import {validateOfficialRosterRows,insertOfficialRosterRows} from './official-roster.mjs';
import {validStudentNumber,rethrowStudentNumberConflict} from './student-number-corrections.mjs';
import {COURSE_SCHEDULE_COLUMNS,COURSE_SCHEDULE_MIGRATION,courseScheduleInput} from './course-schedule.mjs';

export const REPORT_EMAIL = process.env.REPORT_EMAIL?.trim() || process.env.ADMIN_EMAIL?.trim() || 'reports@example.test';
const hash = value => createHash('sha256').update(value).digest('hex');

export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(id TEXT PRIMARY KEY,applied_at INTEGER NOT NULL)');
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get('20261112-feedback-review')) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    const add = (table, name, type) => {
      if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    };
    add('profiles','student_number','TEXT');
    add('courses','owner_id','TEXT');
    add('courses','invite_code','TEXT');
    add('projects','hidden_source','TEXT');
    add('feedbacks','hidden_source','TEXT');
    add('reports','content_snapshot','TEXT');
    add('reports','resolution','TEXT');
    add('notifications','report_id','TEXT REFERENCES reports(id)');
    add('notifications','event_key','TEXT');
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS profile_student_number ON profiles(student_number) WHERE student_number IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS notification_event_key ON notifications(event_key) WHERE event_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS report_notification ON notifications(report_id);
      UPDATE memberships SET mail_enabled=1 WHERE consent_at IS NULL;
      UPDATE courses SET owner_id=(SELECT p.id FROM profiles p JOIN memberships m ON m.user_id=p.id WHERE p.role='admin' AND m.course_id=courses.id LIMIT 1) WHERE owner_id IS NULL;`);
    db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run('20261112-feedback-review',Date.now());
    db.exec('COMMIT');
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}

export function migrateCourseSchedule(db) {
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get(COURSE_SCHEDULE_MIGRATION)) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = new Set(db.prepare('PRAGMA table_info(courses)').all().map(column=>column.name));
    for (const column of COURSE_SCHEDULE_COLUMNS) {
      if (!existing.has(column.split(' ')[0])) db.exec(`ALTER TABLE courses ADD COLUMN ${column}`);
    }
    db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES(?,?)').run(COURSE_SCHEDULE_MIGRATION,Date.now());
    db.exec('COMMIT');
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}

export function createEvolution({one,all,run,transaction,member,admin,projectFor,feedbackFor,rate,check,text,mailFrom}) {
  const numberOf = user => one('SELECT student_number FROM profiles WHERE id=?',user.id)?.student_number || null;
  function requireRegistration(user) { check(user.role!=='student'||numberOf(user),'먼저 학번을 등록해 주세요.',403); }
  function saveStudentNumber(user,body) {
    check(user?.role==='student','학생 계정에서 학번을 등록할 수 있어요.',403);
    const number=validStudentNumber(body.studentNumber,check,text);
    const message='학번을 저장했어요. 본인과 담당 교수만 확인할 수 있어요.';
    const correction='이미 등록된 학번은 정정 요청을 통해 변경할 수 있어요.';
    return transaction(()=>{
      const current=numberOf(user);
      if(current===number)return {message};
      check(!current,correction,409);
      rate(`${user.id}:student-number`,10);
      check(!one('SELECT 1 FROM profiles WHERE student_number=? AND id<>?',number,user.id),'이미 다른 계정에 등록된 학번입니다. 담당 교수에게 확인해 주세요.',409);
      let saved;
      try { saved=run('UPDATE profiles SET student_number=? WHERE id=? AND student_number IS NULL',number,user.id); }
      catch(error){ rethrowStudentNumberConflict(error,check); }
      if(Number(saved.changes)===0){check(numberOf(user)===number,correction,409);return {message};}
      if(typeof body.mailEnabled==='boolean') run('UPDATE memberships SET mail_enabled=?,consent_at=? WHERE user_id=?',+body.mailEnabled,Date.now(),user.id);
      return {message};
    });
  }
  function createCourse(user,body) {
    check(user?.role==='admin','담당 교수만 강의를 개설할 수 있어요.',403);
    rate(`${user.id}:create-course`,10);
    const name=text(body.name,'강의명',100);
    const {term,academicYear,termCode,meetingTimes}=courseScheduleInput(body,check,text);
    const rosterRows=body.rosterRows===undefined?null:validateOfficialRosterRows(body.rosterRows,check,text);
    return transaction(()=>{
      const id=`course-${randomUUID()}`,code=`PC-${randomBytes(6).toString('hex').toUpperCase()}`;
      run('INSERT INTO courses(id,name,term,code_hash,owner_id,invite_code,academic_year,term_code,meeting_times) VALUES(?,?,?,?,?,?,?,?,?)',
        id,name,term,hash(code),user.id,code,academicYear,termCode,meetingTimes);
      run('INSERT INTO memberships(user_id,course_id,nickname,mail_enabled) VALUES(?,?,?,1)',user.id,id,'담당 교수');
      if(rosterRows)insertOfficialRosterRows(run,id,rosterRows);
      return {message:'강의를 개설했어요. 초대코드를 학생들에게 알려주세요.',courseId:id,inviteCode:code};
    });
  }
  function report(user,body,origin) {
    const course=body.courseId,reason=text(body.reason,'신고 사유',1000);member(user,course);
    return transaction(()=>{
      const old=one("SELECT * FROM reports WHERE course_id=? AND reporter_id=? AND project_id=? AND coalesce(feedback_id,'')=? AND reason=? AND status='open'",course,user.id,body.projectId,body.feedbackId||'',reason);
      if(old) return {message:'이미 접수되어 블라인드 검토 중이에요.',reportId:old.id,notificationId:one('SELECT id FROM notifications WHERE report_id=?',old.id)?.id};
      const p=projectFor(user,text(body.projectId,'프로젝트',100));check(p.course_id===course,'현재 강의의 프로젝트가 아닙니다.',403);
      const v=one('SELECT * FROM versions WHERE project_id=? AND version=?',p.id,p.current_version);
      let f=null;if(body.feedbackId){f=feedbackFor(user,body.feedbackId).f;check(f.project_id===p.id&&!f.deleted,'신고 대상을 확인해 주세요.');}
      const snapshot={title:v.title,kind:f?f.kind:'project',version:f?f.version:p.current_version,content:f?f.content:`대상과 문제: ${v.audience}\n\n해결 방식: ${v.solution}\n\n원하는 피드백: ${v.question}`};
      const id=randomUUID(),now=Date.now();
      run('INSERT INTO reports(id,reporter_id,course_id,project_id,feedback_id,reason,created_at,content_snapshot) VALUES(?,?,?,?,?,?,?,?)',id,user.id,course,p.id,f?.id||null,reason,now,JSON.stringify(snapshot));
      if(f){run("UPDATE feedbacks SET hidden=1,hidden_source=coalesce(hidden_source,'report') WHERE id=?",f.id);run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE type='feedback' AND feedback_id=? AND status IN ('pending','failed','unknown')",now,f.id);}
      else {run("UPDATE projects SET hidden=1,hidden_source=coalesce(hidden_source,'report') WHERE id=?",p.id);run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE type='feedback' AND feedback_id IN (SELECT id FROM feedbacks WHERE project_id=?) AND status IN ('pending','failed','unknown')",now,p.id);}
      run('INSERT INTO moderation_log VALUES(?,NULL,?,?,?,?,?)',randomUUID(),f?.id||p.id,f?'auto-report-feedback':'auto-report-project',1,'신고 접수에 따른 자동 블라인드',now);
      const teacher=one("SELECT p.id FROM courses c JOIN profiles p ON p.id=c.owner_id JOIN memberships m ON m.user_id=p.id AND m.course_id=c.id WHERE c.id=? AND p.role='admin' AND m.active=1",course);
      check(teacher,'담당 교수 정보를 확인할 수 없어 신고를 접수하지 못했어요.',409);
      const notificationId=randomUUID(),link=`${origin}/?course=${encodeURIComponent(course)}&view=admin&report=${encodeURIComponent(id)}#report-${id}`;
      const payload={from:mailFrom,to:REPORT_EMAIL,subject:'[프로참견러] 신고 접수 · 자동 블라인드 검토 요청',text:`신고가 접수되어 해당 콘텐츠를 즉시 블라인드했습니다.\n\n프로젝트: ${snapshot.title}\n대상: ${f?'피드백/답글':'프로젝트'} · v${snapshot.version}\n\n신고 사유:\n${reason}\n\n접수 시점의 원문:\n${snapshot.content}\n\n검토하고 조치하기: ${link}\n\n담당 교수 로그인 후 원문과 신고를 확인하고 ‘복구 후 처리 완료’ 또는 ‘블라인드 유지 후 완료’를 선택해 주세요.\n이 알림은 학생의 새 피드백 메일 설정과 관계없이 담당 교수에게 전달됩니다.\n이미 발송된 메일의 원문은 회수할 수 없습니다.`};
      run("INSERT INTO notifications(id,feedback_id,recipient_id,course_id,type,payload,created_at,updated_at,report_id,event_key) VALUES(?,?,?,?,'report',?,?,?,?,?)",notificationId,f?.id||null,teacher.id,course,JSON.stringify(payload),now,now,id,`report/${id}`);
      return {message:'신고를 접수해 즉시 블라인드했어요. 담당 교수에게 검토 알림을 준비했습니다.',reportId:id,notificationId};
    });
  }
  function resolveReport(user,body) {
    admin(user,body.courseId);check(['restore','keep'].includes(body.disposition),'복구 또는 블라인드 유지를 선택해 주세요.');
    return transaction(()=>{
      const r=one('SELECT * FROM reports WHERE id=? AND course_id=?',body.reportId,body.courseId);check(r,'신고를 찾을 수 없어요.',404);
      check(r.status==='open','이미 처리된 신고예요. 새로고침해 주세요.',409);
      const hidden=body.disposition==='keep'?1:0;
      if(r.feedback_id)run('UPDATE feedbacks SET hidden=?,hidden_source=? WHERE id=?',hidden,hidden?'manual':null,r.feedback_id);
      else run('UPDATE projects SET hidden=?,hidden_source=? WHERE id=?',hidden,hidden?'manual':null,r.project_id);
      const related=all("SELECT id FROM reports WHERE course_id=? AND project_id=? AND coalesce(feedback_id,'')=? AND status='open'",body.courseId,r.project_id,r.feedback_id||'');
      for(const item of related){run("UPDATE reports SET status='resolved',resolution=?,resolved_by=?,resolved_at=? WHERE id=?",body.disposition,user.id,Date.now(),item.id);run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE report_id=? AND status IN ('pending','failed','unknown')",Date.now(),item.id);}
      run('INSERT INTO moderation_log VALUES(?,?,?,?,?,?,?)',randomUUID(),user.id,r.feedback_id||r.project_id,r.feedback_id?'feedback':'project',hidden,hidden?'신고 검토 후 블라인드 유지':'신고 검토 후 원문 복구',Date.now());
      return {message:hidden?'블라인드를 유지하고 신고 처리를 완료했어요.':'원문을 복구하고 신고 처리를 완료했어요.'};
    });
  }
  return {numberOf,requireRegistration,saveStudentNumber,createCourse,report,resolveReport};
}
