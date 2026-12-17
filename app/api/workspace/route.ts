import {NextRequest,NextResponse} from 'next/server';
import {getStore} from '../../../lib/runtime.mjs';
import {AppError} from '../../../lib/store.mjs';
import {isCloud,cloudConfigured,withCloudStore,attemptCourseJoin} from '../../../lib/cloud-runtime.mjs';
import {previewPending} from '../../../lib/mail.mjs';
import {deliverNotification} from '../../../lib/mail-jobs.mjs';
import {listFacilitatorMail,listStudentMail,studentMailBody} from '../../../lib/facilitator-mail.mjs';
import {lookupFacilitatorStudents} from '../../../lib/facilitator-student-lookup.mjs';
import {projectAuthor} from '../../../lib/project-author.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const cookieName='chamgyeon_session';
function requestOrigin(request:NextRequest){
 if(request.headers.get('sec-fetch-site')==='cross-site')throw new AppError('다른 사이트에서의 요청을 허용하지 않습니다.',403);
 if(isCloud()){
  if(!cloudConfigured())throw new AppError('운영 환경 연결을 준비 중입니다.',503);
  const origin=new URL(process.env.APP_ORIGIN!).origin;
  if(request.headers.get('host')!==new URL(origin).host)throw new AppError('서비스의 공식 주소로 접속해 주세요.',403);
  return origin;
 }
 if(!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(request.headers.get('host')||''))throw new AppError('로컬 주소로 접속해 주세요.',403);
 return `http://${request.headers.get('host')}`;
}
function failure(error:unknown){
 if(error instanceof AppError)return NextResponse.json({error:error.message},{status:error.status,headers:{'Cache-Control':'no-store'}});
 console.error('[workspace]',error instanceof Error?error.name:'Unknown error');
 return NextResponse.json({error:'요청을 완료하지 못했어요. 입력은 유지되니 잠시 후 다시 확인해 주세요.'},{status:500,headers:{'Cache-Control':'no-store'}});
}
const withStore=(fn:(store:any)=>Promise<any>)=>isCloud()?withCloudStore(fn):fn(getStore());
export async function GET(request:NextRequest){
 try{
  requestOrigin(request);
  return await withStore(async store=>{
   const user=await store.session(request.cookies.get(cookieName)?.value),params=request.nextUrl.searchParams;
   const author=params.get('feedbackByNickname');
   if(author!==null){
    if(!user)throw new AppError('먼저 로그인해 주세요.',401);
    await store.requireRegistration(user);
    const courseId=params.get('course');
    if(!courseId)throw new AppError('먼저 강의에 참여해 주세요.',400);
    const entries=await store.feedbackByNickname(user,courseId,author,params.get('staff')==='1');
    const rows=entries.map((f:{id:string;project_id:string;version:number;project_title:string;content:string;created_at:number;votes:number;voted_by_me:number;authored_by_me:number})=>({
     id:f.id,projectId:f.project_id,version:f.version,projectTitle:f.project_title,content:f.content,createdAt:f.created_at,
     helpfulCount:Number(f.votes),helpfulByMe:Boolean(f.voted_by_me),canReact:user.role==='student'&&!f.authored_by_me
    }));
    return NextResponse.json({rows},{headers:{'Cache-Control':'no-store'}});
   }
   const result=await store.snapshot(user,params.get('course'),params.get('project'),params.get('version'),params.get('history')==='1',false);
   if (user && result.course && !result.needsOnboarding) {
    const courseId=result.course.id;
    const showStudentActivity=Boolean(result.admin)&&params.get('studentActivity')==='1';
    if(showStudentActivity){
     const {rows,...summary}=await store.officialActivity(user,courseId);
     result.admin.studentActivity=rows;
     result.admin.officialActivity=summary;
    }
    if(showStudentActivity||params.get('courseActivity')==='1'){
     result.courseActivity=await store.courseActivitySummary(user,courseId);
    }
    if(params.get('commentReport')==='1'){
     const {commentReport,helpfulRanking}=await store.boardRankings(user,courseId);
     result.commentReport=commentReport;
     result.helpfulRanking=helpfulRanking;
    }
    const comments=result.detail?.feedbacks ?? (params.get('activityReactions')==='1' ? result.activities : undefined);
    if(comments?.length){
     const reactions=await store.helpfulSummary(user,courseId,result.detail?.id);
     const byId=new Map<string,{total:number;mine:number;owner_mark:number}>(reactions.map((r:{id:string})=>[r.id,r]));
     for(const f of comments){
      const reaction=byId.get(f.id);
      if(!reaction)continue;
      f.helpfulByMe=Boolean(reaction.mine);
      f.helpfulCount=Number(reaction.total);
      if(f.mine)f.helpfulByOwner=Boolean(reaction.owner_mark);
     }
    }
   }
   return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}});
  });
 }catch(error){return failure(error);}
}
export async function POST(request:NextRequest){
 try{
  const origin=requestOrigin(request);
  if(request.headers.get('origin')!==origin)throw new AppError('요청 출처를 확인할 수 없습니다. 페이지를 새로고침해 주세요.',403);
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new AppError('JSON 요청이 필요합니다.',415);
  const maxRosterRequestSize=400000;
  const raw=await request.text();if(raw.length>maxRosterRequestSize)throw new AppError('한 번에 보낼 수 있는 크기를 초과했어요.',413);
  let body:Record<string,any>;try{body=JSON.parse(raw);}catch{throw new AppError('요청 내용을 확인해 주세요.');}
  if(!body||typeof body!=='object'||Array.isArray(body))throw new AppError('요청 내용을 확인해 주세요.');
  const includesRoster=body.action==='import-official-roster'||(body.action==='create-course'&&body.rosterRows!==undefined);
  if(!includesRoster&&raw.length>50000)throw new AppError('한 번에 보낼 수 있는 크기를 초과했어요.',413);
  if(isCloud()&&body.action==='login')throw new AppError('운영 사이트에서는 Google 계정으로 로그인해 주세요.',403);
  let sendId:string|undefined,feedbackId:string|undefined;
  const result=await withStore(async store=>{
   const token=request.cookies.get(cookieName)?.value,user=await store.session(token);
   if(body.action==='login'){
    await store.rate('local-login',60);const login=await store.login(body.key);
    if(token)await store.logout(token);
    const response=NextResponse.json({message:'로컬 체험 계정으로 들어왔어요.'});
    response.cookies.set(cookieName,login.token,{httpOnly:true,sameSite:'strict',path:'/',maxAge:12*3600});return response;
   }
   if(!user)throw new AppError('먼저 로그인해 주세요.',401);
   if(request.headers.get('x-csrf-token')!==user.csrf)throw new AppError('페이지를 새로고침한 뒤 다시 시도해 주세요.',403);
   if(body.action==='logout'){await store.logout(token);const response=NextResponse.json({message:'로그아웃했어요.'});response.cookies.delete(cookieName);return response;}
   if(body.action==='set-language')return await store.saveLanguage(user,body.language);
   if(body.action==='save-student-number')return await store.saveStudentNumber(user,body);
   if(body.action==='create-course')return await store.createCourse(user,body);
   if(body.action==='join'){
    const outcome=await attemptCourseJoin(store,user,body.code);
    return outcome.error?failure(outcome.error):outcome.result;
   }
   if(body.action==='list-students')return {students:await store.roster(user,body.courseId)};
   if(body.action==='official-roster')return await store.officialRoster(user,body.courseId);
   if(body.action==='import-official-roster'){
    const result=await store.replaceOfficialRoster(user,body.courseId,body.rows);
    return {count:result.rows.length};
   }
   if(body.action==='official-issues')return await store.officialIssues(user,body.courseId);
   if(body.action==='facilitator-inbox'){
    const anchor=body.anchorId===undefined?undefined:{anchorId:body.anchorId,anchorKind:body.anchorKind};
    return await store.facilitatorInbox(user,body.courseId,body.page,anchor);
   }
   if(body.action==='facilitator-inbox-detail')return await store.facilitatorInboxDetail(user,body);
   if(body.action==='facilitator-mail')return await listFacilitatorMail(store,user,{courseId:body.courseId,channel:body.channel});
   if(body.action==='student-mail-history')return await listStudentMail(store,user,{courseId:body.courseId,studentId:body.studentId,cursor:body.cursor});
   if(body.action==='student-mail-body')return await studentMailBody(store,user,{courseId:body.courseId,studentId:body.studentId,notificationId:body.notificationId});
   if(body.action==='student-identity')return await store.studentIdentity(user,body.courseId,body.nickname);
   if(body.action==='project-author')return await projectAuthor(store,user,{courseId:body.courseId,projectId:body.projectId,feedbackId:body.feedbackId});
   if(body.action==='student-lookup')return await lookupFacilitatorStudents(store,user,{courseId:body.courseId,query:body.query});
   if(body.action==='activity-export')return await store.officialActivityExport(user,body.courseId);
   if(body.action==='reminder-preview')return await store.reminderPreview(user,body.courseId);
   if(body.action==='my-student-number-correction')return await store.myStudentNumberCorrection(user,body.courseId);
   if(body.action==='request-student-number-correction'){
    const result=await store.requestStudentNumberCorrection(user,body,origin);
    sendId=result.notificationId;
    return result;
   }
   if(body.action==='review-student-number-correction')return await store.reviewStudentNumberCorrection(user,body);
   if(body.action==='support-identity')return await store.supportIdentity(user,body);
   if(body.action==='retry-mail'){
    await store.admin(user,body.courseId);
    const item=await store.one('SELECT type,status FROM notifications WHERE id=? AND course_id=?',body.notificationId,body.courseId);
    if(!item)throw new AppError('메일 기록을 찾을 수 없어요.',404);
    // Pending feedback belongs to the scheduled digest, including its cooldown.
    if(item.type!=='feedback'||item.status!=='pending')sendId=body.notificationId;
    return {message:'메일 상태를 확인했어요.',alertStatus:item.status};
   }
   const result=await store.mutate(user,body.action,body,origin);
   if(body.action==='feedback'&&result.feedbackId)feedbackId=result.feedbackId;
   if(result.notificationId)sendId=result.notificationId;
   return result;
  });
  if(result instanceof NextResponse)return result;
  if(feedbackId&&!isCloud())await previewPending(getStore(),feedbackId);
  if(sendId){
   try{await deliverNotification(sendId);}catch{}
   const n=await withStore(async store=>store.one('SELECT status FROM notifications WHERE id=?',sendId));result.alertStatus=n?.status;
   if(body.action==='report')result.message=n?.status==='provider_accepted'?'즉시 블라인드하고 교수님께 검토 알림을 보냈어요.':n?.status==='preview'?'즉시 블라인드하고 교수용 메일 미리보기를 준비했어요.':'즉시 블라인드했어요. 메일 상태는 퍼실리테이터 메뉴에서 확인할 수 있어요.';
   if(body.action==='teacher-mail')result.message=n?.status==='provider_accepted'?'메일 서버가 발송을 수락했어요.':n?.status==='preview'?'메일 미리보기를 준비했어요. 실제 발송은 하지 않았습니다.':'메일은 저장됐지만 발송을 완료하지 못했어요. 메일 알림 작업대에서 확인해 주세요.';
   if(body.action==='project-registration-reminder'){
    const reminderMessages:Record<string,string>={
     provider_accepted:'메일 서버가 발송을 수락했어요.',
     preview:'메일 미리보기를 준비했어요. 실제 발송은 하지 않았습니다.',
     pending:'프로젝트 등록 안내 메일을 발송 대기열에 넣었어요.',
     processing:'프로젝트 등록 안내 메일을 발송 중이에요.',
     cancelled:'학생 상태가 바뀌어 프로젝트 등록 안내 메일을 취소했어요.',
     failed:'메일은 저장됐지만 발송을 완료하지 못했어요. 메일 알림 작업대에서 확인해 주세요.'
    };
    result.message=reminderMessages[n?.status]||'메일 알림 작업대에서 발송 결과를 확인해 주세요.';
   }
  }
  return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}});
 }catch(error){return failure(error);}
}
