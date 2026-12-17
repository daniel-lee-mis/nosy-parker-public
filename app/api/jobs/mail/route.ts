import {timingSafeEqual,randomUUID} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {runMailJobs,deliverNotification} from '../../../../lib/mail-jobs.mjs';
import {configureMailSchedule,withCloudStore} from '../../../../lib/cloud-runtime.mjs';
import {ADMIN_EMAIL,MAIL_FROM} from '../../../../lib/store.mjs';
import {REPORT_EMAIL} from '../../../../lib/evolution.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
function allowed(request:NextRequest){const token=request.headers.get('authorization')?.replace(/^Bearer /,'')||'',expected=process.env.MAIL_JOB_SECRET||'';const supplied=Buffer.from(token),required=Buffer.from(expected);return required.length>=32&&supplied.length===required.length&&timingSafeEqual(supplied,required);}
export async function POST(request:NextRequest){
 if(!allowed(request))return NextResponse.json({error:'Unauthorized'},{status:401});
 try{
  if(request.nextUrl.searchParams.get('setup')==='1')return NextResponse.json(await configureMailSchedule());
  if(request.nextUrl.searchParams.get('test')==='1'){
   const id=await withCloudStore(async(s:any)=>{const owner=await s.one('SELECT p.id,c.id course_id FROM profiles p JOIN courses c ON c.owner_id=p.id WHERE p.email=? LIMIT 1',ADMIN_EMAIL);if(!owner)throw Error('No course owner');const existing=await s.one('SELECT id FROM notifications WHERE event_key=?','mail-connection-20261117');if(existing)return existing.id;const id=randomUUID(),now=Date.now();await s.run("INSERT INTO notifications(id,recipient_id,course_id,type,payload,created_at,updated_at,event_key) VALUES(?,?,?,'admin-mail',?,?,?,?)",id,owner.id,owner.course_id,JSON.stringify({from:MAIL_FROM,to:REPORT_EMAIL,subject:'[프로참견러] Gmail 발송 연결 확인',text:`Gmail 발송 연결 확인 메일입니다.\n서비스: ${process.env.APP_ORIGIN}\n\n신고·제안/버그는 접수 후 바로 알리고, 학생의 새 피드백은 약 1분 단위로 묶어 보냅니다.\n이 메일은 연결 검증을 위해 담당 교수에게 한 번만 보냅니다.`}),now,now,'mail-connection-20261117');return id;});
   return NextResponse.json(await deliverNotification(id));
  }
  return NextResponse.json(await runMailJobs());
 }catch(error){console.error('[mail-job]',error instanceof Error?error.name:'Error',(error as any)?.code,(error as any)?.mailStage);return NextResponse.json({error:'메일 작업을 완료하지 못했습니다.',code:(error as any)?.code,stage:(error as any)?.mailStage},{status:500});}
}
