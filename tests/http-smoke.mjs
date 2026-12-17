import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

const root=resolve('.'),port=3113,origin=`http://127.0.0.1:${port}`;
await mkdir(join(root,'artifacts'),{recursive:true});
const directory=await mkdtemp(join(root,'artifacts','http-'));
let child,output='';
async function launch(){child=spawn(process.execPath,[join(root,'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...process.env,APP_MODE:'local',VERCEL:'0',CHAMGYEON_DB:join(directory,'test.sqlite'),MAIL_TRANSPORT:'preview',MAIL_ENABLE_LIVE:'false',NEXT_TELEMETRY_DISABLED:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);for(let i=0;i<120;i++){if(child.exitCode!==null)throw new Error(`Server exited: ${output}`);try{const r=await fetch(origin,{signal:AbortSignal.timeout(2000)});if(r.ok)return;}catch{}await pause(250);}throw new Error(`Server not ready: ${output}`);}
async function stop(){if(child&&child.exitCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}}
async function read(actor,path='/api/workspace?course=demo-design-lab'){const response=await fetch(origin+path,{headers:actor?{cookie:actor.cookie}:{}});return {status:response.status,body:await response.json()};}
async function post(actor,body,headers={}){const response=await fetch(origin+'/api/workspace',{method:'POST',headers:{'content-type':'application/json',origin,...(actor?{cookie:actor.cookie,'x-csrf-token':actor.csrf}:{}),...headers},body:JSON.stringify({courseId:'demo-design-lab',...body})});return {status:response.status,body:await response.json(),response};}
async function login(key){const r=await post(null,{action:'login',key});assert.equal(r.status,200,JSON.stringify(r.body));const cookie=r.response.headers.get('set-cookie').split(';')[0];assert.match(r.response.headers.get('set-cookie'),/HttpOnly/i);const d=await read({cookie});const actor={cookie,csrf:d.body.me.csrf};if(key.startsWith('student-')){const r=await post(actor,{action:'save-student-number',studentNumber:`2026${String(Number(key.split('-')[1])+1).padStart(5,'0')}`});assert.equal(r.status,200);}return actor;}
const report={checks:[],concurrency:null,persistence:false};const ok=name=>report.checks.push(name);
try{
 await launch();
 assert.equal((await read()).body.me,undefined);ok('anonymous has no course data');
 const owner=await login('student-0'),writer=await login('student-1'),fresh=await login('student-6'),professor=await login('professor');
 assert.equal((await post(owner,{action:'like',projectId:'project-1',liked:true},{origin:'https://other.example'})).status,403);
 assert.equal((await post(owner,{action:'like',projectId:'project-1',liked:true},{'x-csrf-token':'forged'})).status,403);ok('HTTP origin and CSRF protection');
 const created=await post(fresh,{action:'save-project',requestId:crypto.randomUUID(),title:'HTTP 검증용 아이디어',audience:'같이 공부할 학생을 위한 서비스',solution:'작은 모임으로 먼저 실험해봐요.',question:'첫 실험을 어떻게 하면 좋을까요?',reference:'',sos:true,feedbackIds:[]});assert.equal(created.status,200,JSON.stringify(created.body));ok('real HTTP project creation');
 const body={action:'feedback',projectId:'project-0',version:1,tag:'아이디어 제안',role:'coach',content:'같은 수업의 학생 세 명부터 시작해서 일주일간 사용해보면, 어떤 점이 불편한지 빠르게 확인할 수 있을 것 같습니다.',requestId:crypto.randomUUID()};
 const submitted=await post(writer,body);assert.equal(submitted.status,200,JSON.stringify(submitted.body));assert.equal((await post(writer,body)).body.feedbackId,submitted.body.feedbackId);ok('comment and idempotent duplicate request');
 const detail=(await read(owner,'/api/workspace?course=demo-design-lab&project=project-0')).body.detail;assert.ok(detail.feedbacks.some(f=>f.id===submitted.body.feedbackId));
 assert.equal((await post(owner,{action:'feedback',projectId:'project-0',version:1,parentId:submitted.body.feedbackId,content:'작은 실험부터 시작해볼게요. 고마워요!',requestId:crypto.randomUUID()})).status,200);ok('owner immediately reads and replies');
 assert.equal((await post(writer,{action:'like',projectId:'project-0',liked:true})).status,200);assert.equal((await post(writer,{action:'like',projectId:'project-0',liked:true})).status,200);ok('account-scoped like');
 const staffDetail=(await read(professor,'/api/workspace?course=demo-design-lab&project=project-0')).body;
 assert.ok(!('ownerEmail' in staffDetail.detail));
 assert.ok(staffDetail.detail.feedbacks.every(row=>!('authorEmail' in row)&&!('authorStudentNumber' in row)));
 const inspect={action:'project-author',projectId:'project-0',feedbackId:submitted.body.feedbackId};
 assert.equal((await post(writer,inspect)).status,403);
 assert.equal((await post(professor,inspect)).body.studentNumber,'202600002');
 assert.equal((await post(professor,{...inspect,projectId:'project-1'})).status,404);
 ok('only the facilitator can open author details for the selected post');
 assert.deepEqual(staffDetail.admin.notifications,[]);
 const studentMail=await post(professor,{action:'facilitator-mail',channel:'student'});
 assert.equal(studentMail.status,200);
 const notes=studentMail.body.rows;
 assert.equal(notes.length,1);
 assert.equal(notes[0].status,'preview');
 assert.ok(notes[0].payload.text.includes(body.content));
 assert.equal((await post(writer,{action:'facilitator-mail',channel:'student'})).status,403);
 ok('private email preview and no external delivery');
 const onboardingLogin=await post(null,{action:'login',key:'student-5'});const onboardingCookie=onboardingLogin.response.headers.get('set-cookie').split(';')[0];const onboardingData=await read({cookie:onboardingCookie});assert.equal(onboardingData.body.needsOnboarding,true);assert.equal(onboardingData.body.projects,undefined);const onboardingActor={cookie:onboardingCookie,csrf:onboardingData.body.me.csrf};assert.equal((await post(onboardingActor,{action:'like',projectId:'project-0',liked:true})).status,403);assert.equal((await post(onboardingActor,{action:'save-student-number',studentNumber:'002026005'})).status,200);ok('required first-time student number registration');
 const reported=await post(owner,{action:'report',projectId:'project-0',feedbackId:submitted.body.feedbackId,reason:'검증용 신고입니다. 원문을 확인해 주세요.'});assert.equal(reported.status,200,JSON.stringify(reported.body));assert.equal(reported.body.alertStatus,'preview');const afterReport=(await read(writer,'/api/workspace?course=demo-design-lab&project=project-0')).body;assert.equal(afterReport.detail.feedbacks.find(f=>f.id===submitted.body.feedbackId).hidden,true);assert.ok(!afterReport.detail.feedbacks.find(f=>f.id===submitted.body.feedbackId).content.includes(body.content));
 const staffMail=await post(professor,{action:'facilitator-mail',channel:'staff'});
 assert.equal(staffMail.status,200);
 const reportAlert=staffMail.body.rows.find(n=>n.type==='report');
 assert.equal(reportAlert.recipient_email,'reports@example.test');
 ok('automatic blind and moderation email preview');
 assert.equal((await post(professor,inspect)).body.original,body.content);
 assert.equal((await post(professor,{action:'resolve-report',reportId:reported.body.reportId,disposition:'restore'})).status,200);assert.equal((await read(owner,'/api/workspace?course=demo-design-lab&project=project-0')).body.detail.feedbacks.find(f=>f.id===submitted.body.feedbackId).content,body.content);ok('professor restores reviewed content');
 const vote=(actor,feedbackId)=>post(actor,{action:'helpful-feedback',feedbackId,helpful:true});
 assert.equal((await vote(fresh,submitted.body.feedbackId)).status,200);
 assert.equal((await vote(owner,submitted.body.feedbackId)).status,200);
 const matched=['202600001','202600002'].map((studentNumber,i)=>({studentNumber,name:'연습 학생 '+i,department:'연습학과'}));
 assert.equal((await post(professor,{action:'import-official-roster',rows:matched})).status,200);
 const rankings=(await read(writer,'/api/workspace?course=demo-design-lab&commentReport=1&courseActivity=1')).body;
 assert.equal(rankings.courseActivity.rosterCount,2);
 assert.equal(rankings.commentReport.length,2);
 assert.deepEqual(rankings.helpfulRanking,[{nickname:rankings.me.nickname,count:1}]);
 assert.equal(rankings.commentReport.find(row=>row.nickname===rankings.me.nickname).count,2);
 assert.ok(rankings.commentReport.every(r=>Object.keys(r).sort().join(',')==='count,nickname'));
 const mine=(await read(writer,'/api/workspace?course=demo-design-lab&activityReactions=1')).body.activities.find(f=>f.id===submitted.body.feedbackId);
 assert.equal(mine.helpfulCount,1);
 assert.equal(mine.helpfulByOwner,true);
 const visible=(await read(fresh,'/api/workspace?course=demo-design-lab&project=project-0')).body.detail.feedbacks.find(f=>f.id===submitted.body.feedbackId);
 assert.equal(visible.helpfulByMe,true);
 assert.equal(visible.helpfulCount,1);
 const author=(await read(writer,'/api/workspace?course=demo-design-lab&feedbackByNickname='+encodeURIComponent(rankings.me.nickname))).body.rows;
 assert.equal(author.find(f=>f.id===submitted.body.feedbackId).helpfulCount,1);
 ok('roster-matched ranking, detail, author list and dashboard without disclosing student numbers');
 const opened=await post(professor,{action:'create-course',name:'HTTP 강의 개설 확인',term:'2026-2'});assert.equal(opened.status,200,JSON.stringify(opened.body));assert.equal((await post(writer,{action:'join',code:opened.body.inviteCode})).status,200);const roster=(await post(professor,{action:'list-students',courseId:opened.body.courseId})).body.students;assert.equal(roster[0].studentNumber,'202600002');assert.equal((await read(writer,'/api/workspace?course='+opened.body.courseId)).body.admin,undefined);ok('professor course creation, invite enrollment and private roster');
 const updated=await post(owner,{action:'save-project',projectId:'project-0',baseVersion:1,title:'개선된 공강 스터디',audience:'같은 수업 학생',solution:'소수 학생과 작은 실험',question:'후속 의견이 궁금해요.',changelog:'대상을 좁혔어요.',feedbackIds:[submitted.body.feedbackId],requestId:crypto.randomUUID()});assert.equal(updated.status,200);assert.equal((await read(owner,'/api/workspace?course=demo-design-lab&project=project-0&version=1')).body.detail.selectedVersion,2);assert.equal((await read(owner,'/api/workspace?course=demo-design-lab&project=project-0&version=1&history=1')).body.detail.selectedVersion,1);ok('latest-first navigation and explicit version history');
 const starts=performance.now();const reads=await Promise.all(Array.from({length:100},async()=>{const start=performance.now();const r=await read(owner,'/api/workspace?course=demo-design-lab&project=project-0');assert.equal(r.status,200);return performance.now()-start;}));reads.sort((a,b)=>a-b);report.concurrency={scenario:'100 parallel reads, one session, one project, localhost',requests:100,elapsedMs:Math.round(performance.now()-starts),p50Ms:Math.round(reads[50]),p95Ms:Math.round(reads[95])};ok('100 parallel authenticated local reads');
 await stop();await launch();assert.equal((await read(fresh)).body.myProject.id,created.body.projectId);assert.ok((await read(owner,'/api/workspace?course=demo-design-lab&project=project-0')).body.detail.feedbacks.some(f=>f.id===submitted.body.feedbackId));report.persistence=true;ok('restart retains projects, comments and authenticated session');
 await writeFile(join(root,'artifacts/http-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await stop();}
