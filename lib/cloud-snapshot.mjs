import {AppError,ROLES,TAGS,REVIEWS} from './store.mjs';
import {summarizeReceivedFeedback} from './received-feedback-work.mjs';
import {courseSummary} from './course-schedule.mjs';

// One server-only query replaces per-comment/parent/version round trips.
// The bundle is never returned to the browser: projection below whitelists every field.
export const studentSnapshotSQL=`WITH
 my_courses AS (SELECT c.id,c.name,c.term,c.academic_year,c.term_code,c.meeting_times,m.nickname,m.mail_enabled,m.status FROM courses c JOIN memberships m ON m.course_id=c.id WHERE m.user_id=$1 AND m.active=1 AND m.status='active'),
 chosen AS (SELECT * FROM my_courses WHERE ($2::text IS NULL OR id=$2) ORDER BY id LIMIT 1),
 cp AS (SELECT p.*,v.title,v.audience,v.question,
   (SELECT count(*) FROM likes l WHERE l.project_id=p.id) like_total,
   EXISTS(SELECT 1 FROM project_reading r WHERE r.project_id=p.id AND r.user_id=$1 AND r.reviewed=1) reviewed,
   EXISTS(SELECT 1 FROM likes l WHERE l.project_id=p.id AND l.user_id=$1) liked_by_me,
   (SELECT count(*) FROM feedbacks f WHERE f.project_id=p.id AND f.version=p.current_version AND f.kind='feedback' AND f.deleted=0 AND f.hidden=0) feedback_total
   FROM projects p JOIN chosen c ON c.id=p.course_id JOIN versions v ON v.project_id=p.id AND v.version=p.current_version),
 cf AS (SELECT f.* FROM feedbacks f JOIN cp p ON p.id=f.project_id WHERE f.project_id=$3 OR p.owner_id=$1 OR f.author_id=$1 OR f.parent_id IN (SELECT id FROM feedbacks WHERE author_id=$1)),
 cv AS (SELECT v.* FROM versions v JOIN cp p ON p.id=v.project_id WHERE v.version=p.current_version OR p.id=$3 OR EXISTS(SELECT 1 FROM cf f WHERE f.project_id=v.project_id AND f.version=v.version)),
 cl AS (SELECT l.feedback_id,l.version_id,v.version FROM version_links l JOIN versions v ON v.id=l.version_id WHERE l.feedback_id IN (SELECT id FROM cf))
 SELECT json_build_object(
 'courses',coalesce((SELECT json_agg(row_to_json(c) ORDER BY c.id) FROM my_courses c),'[]'::json),
 'chosen',(SELECT row_to_json(c) FROM chosen c),
 'profile',(SELECT json_build_object('student_number',student_number,'mail_default',mail_default,'language',language) FROM profiles WHERE id=$1),
 'projects',coalesce((SELECT json_agg(row_to_json(p) ORDER BY p.updated_at DESC,p.id) FROM cp p),'[]'::json),
 'feedbacks',coalesce((SELECT json_agg(row_to_json(f) ORDER BY f.created_at,f.id) FROM cf f),'[]'::json),
 'versions',coalesce((SELECT json_agg(row_to_json(v) ORDER BY v.version DESC) FROM cv v),'[]'::json),
 'links',coalesce((SELECT json_agg(row_to_json(l) ORDER BY l.version) FROM cl l),'[]'::json)
 ) bundle`;

export async function studentSnapshot(client,user,courseId,projectId,version,history=false){
 const {rows}=await client.query(studentSnapshotSQL,[user.id,courseId||null,projectId||null]);
 const {bundle}=rows[0];
 if(courseId&&!bundle.chosen)throw new AppError('참여 중인 강의에서만 이용할 수 있어요.',403);
 return projectStudentSnapshot(bundle,user,projectId,version,history);
}

export function projectStudentSnapshot(b,user,projectId,version,history=false){
 const base={localMode:false,accounts:[],roles:ROLES,tags:TAGS,reviews:REVIEWS,authReady:true,mailMode:process.env.MAIL_TRANSPORT||'preview'};
 const courses=b.courses.map(courseSummary);
 const me={nickname:b.chosen?.nickname||'새로운 학우',role:user.role,mailEnabled:Boolean(b.chosen?b.chosen.mail_enabled:b.profile.mail_default),studentNumber:b.profile.student_number,email:user.email,language:b.profile.language||'ko',localKey:user.id,csrf:user.csrf};
 if(!courses.length)return{...base,needsOnboarding:!me.studentNumber,needsCourse:true,me,courses};
 const c=b.chosen;if(!c||c.status!=='active')throw new AppError('참여 중인 강의에서만 이용할 수 있어요.',403);
 const course=courseSummary(c);
 if(!me.studentNumber)return{...base,needsOnboarding:true,me,courses,course};
 const card=p=>({id:p.id,title:p.hidden?'블라인드 검토 중인 프로젝트':p.title,audience:p.hidden?'':p.audience,question:p.hidden?'':p.question,version:p.current_version,sos:Boolean(p.sos),mine:p.owner_id===user.id,archived:Boolean(p.archived),hidden:Boolean(p.hidden),updatedAt:p.updated_at,likes:Number(p.like_total),liked:Boolean(p.liked_by_me),reviewed:Boolean(p.reviewed),feedbackCount:Number(p.feedback_total)});
 const feedbackById=new Map(b.feedbacks.map(f=>[f.id,f]));
 const projectById=new Map(b.projects.map(p=>[p.id,p]));
 const safe=(f,p)=>{
  const hidden=Boolean(f.hidden||p.hidden||feedbackById.get(f.parent_id)?.hidden),masked=Boolean(f.deleted||hidden);
  return{id:f.id,projectId:f.project_id,version:f.version,nickname:f.author_id===p.owner_id?'프로젝트 주인장':f.nickname,isOwner:f.author_id===p.owner_id,kind:f.kind,parentId:f.parent_id,tag:masked?null:f.tag,role:masked?null:f.role,content:masked?(hidden?'블라인드 처리된 피드백입니다. 담당 교수가 검토합니다.':'삭제된 피드백입니다.'):f.content,review:masked?'pending':f.review,reason:masked?'':f.reason,createdAt:f.created_at,editedAt:f.edited_at,deleted:Boolean(f.deleted),hidden,mine:f.author_id===user.id,canReply:!masked&&f.kind==='feedback'&&!p.archived&&!p.hidden&&[p.owner_id,f.author_id].includes(user.id),linkedVersions:masked?[]:b.links.filter(l=>l.feedback_id===f.id).map(l=>l.version)};
 };
 const owned=b.projects.filter(p=>p.owner_id===user.id);
 const roots=b.feedbacks.filter(f=>{const p=projectById.get(f.project_id);return f.author_id===user.id&&f.kind==='feedback'&&!f.deleted&&!f.hidden&&!p.hidden&&!p.archived;}).sort((a,b)=>b.created_at-a.created_at);
 const ownerReplies=new Set(b.feedbacks.filter(f=>f.kind==='reply'&&!f.deleted&&!f.hidden&&
  f.author_id===projectById.get(f.project_id)?.owner_id).map(r=>r.parent_id));
 const versionLinked=new Set(b.links.map(link=>link.feedback_id));
 const replied=f=>ownerReplies.has(f.id);
 const received=b.feedbacks.filter(f=>projectById.get(f.project_id)?.owner_id===user.id&&f.kind==='feedback'&&!f.deleted&&!f.hidden)
  .map(f=>({...f,owner_replied:replied(f),version_linked:versionLinked.has(f.id)}));
 const myProjects=owned.map(p=>({...card(p),...summarizeReceivedFeedback(p,received)}));
 const activities=roots.map(f=>({...safe(f,projectById.get(f.project_id)),projectTitle:b.versions.find(v=>v.project_id===f.project_id&&v.version===f.version).title,hasReply:replied(f)}));
 let detail=null;
 if(projectId){
  const p=projectById.get(projectId);
  if(!p)throw new AppError('프로젝트를 찾을 수 없어요.',404);
  if((p.hidden||p.archived)&&p.owner_id!==user.id)throw new AppError('현재 공개되지 않은 프로젝트예요.',404);
  const versions=b.versions.filter(v=>v.project_id===projectId),selectedVersion=history?Number(version)||p.current_version:p.current_version;
  if(!versions.some(v=>v.version===selectedVersion))throw new AppError('해당 버전을 찾을 수 없어요.',404);
  detail={...card(p),versions:versions.map(v=>({id:v.id,version:v.version,title:p.hidden?'블라인드 검토 중인 프로젝트':v.title,audience:p.hidden?'':v.audience,solution:p.hidden?'':v.solution,question:p.hidden?'':v.question,reference:p.hidden?'':v.reference,mvpUrl:p.hidden?'':v.mvp_url,githubUrl:p.hidden?'':v.github_url,changelog:p.hidden?'':v.changelog,createdAt:v.created_at,feedbackIds:p.hidden?[]:b.links.filter(l=>l.version_id===v.id).map(l=>l.feedback_id)})),selectedVersion,feedbacks:b.feedbacks.filter(f=>f.project_id===projectId).map(f=>safe(f,p))};
 }
 return{...base,me,courses,course,projects:b.projects.filter(p=>!p.hidden&&!p.archived).map(card),myProject:myProjects[0]||null,myProjects,detail,activities,journey:{visited:Math.min(new Set(roots.map(f=>f.project_id)).size,3),received:received.length,answered:received.filter(replied).length,pending:received.filter(f=>f.review==='pending').length,grew:owned.some(p=>p.current_version>1)||received.some(f=>['keep','defer'].includes(f.review)&&f.reason)}};
}
