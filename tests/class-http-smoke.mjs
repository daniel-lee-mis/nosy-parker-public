// Isolated HTTP workload: 50 distinct accounts, 50 projects, 250 writes. No SMTP.
import assert from 'node:assert/strict';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {classFixture} from './class-fixture.mjs';
const root=resolve('.'),origin='http://127.0.0.1:3115';
await mkdir(join(root,'artifacts'),{recursive:true});const dir=await mkdtemp(join(root,'artifacts','class-http-'));
const{s,users,courseId}=classFixture(50,join(dir,'test.sqlite'));
const actors=users.map(u=>{const token=randomBytes(32).toString('hex');s.run('INSERT INTO sessions VALUES(?,?,?,?)',createHash('sha256').update(token).digest('hex'),u.id,u.csrf,Date.now()+3600000);return{cookie:`chamgyeon_session=${token}`,csrf:u.csrf};});s.close();
let logs='',child;const report={scenario:'isolated localhost SQLite HTTP, 50 distinct authenticated students, 50 projects, 5 simultaneous rounds, SMTP disabled',writes:[],reads:null,privacy:true,idempotency:true};
const request=async(i,body)=>{const start=performance.now();const r=await fetch(origin+'/api/workspace',{method:'POST',headers:{origin,'content-type':'application/json',cookie:actors[i].cookie,'x-csrf-token':actors[i].csrf},body:JSON.stringify({action:'feedback',courseId,...body})});const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return{ms:Math.round(performance.now()-start),feedbackId:data.feedbackId};};
const stats=ms=>{const a=ms.toSorted((a,b)=>a-b);return{count:a.length,p50Ms:a[Math.floor(a.length*.5)],p95Ms:a[Math.floor(a.length*.95)],maxMs:a.at(-1)};};
try{
 child=spawn(process.execPath,[join(root,'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port','3115'],{cwd:root,env:{...process.env,APP_MODE:'local',VERCEL:'0',CHAMGYEON_DB:join(dir,'test.sqlite'),MAIL_TRANSPORT:'preview',MAIL_ENABLE_LIVE:'false',NEXT_TELEMETRY_DISABLED:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);
 for(let n=0;n<100;n++){try{if((await fetch(origin)).ok)break;}catch{}if(child.exitCode!==null)throw Error(logs);await pause(200);}
 let first;
 for(let round=0;round<5;round++){
  const results=await Promise.all(users.map((u,i)=>{const body={projectId:`p-${(i+round+1)%50}`,version:1,tag:'아이디어 제안',content:`동시 작성 ${round+1}차 검증 의견입니다. 목표 사용자를 세 명 정해 현재 대안과 비교해보면 첫 기능을 결정하는 데 도움이 될 것 같습니다.`,requestId:randomUUID()};if(!round&&!i)first=body;return request(i,body);}));
  report.writes.push({round:round+1,...stats(results.map(r=>r.ms))});
 }
 const duplicate=await request(0,first);assert.ok(duplicate.feedbackId);
 const timings=await Promise.all(users.map(async(u,i)=>{const start=performance.now();const r=await fetch(origin+`/api/workspace?course=${courseId}&project=p-${i}`,{headers:{cookie:actors[i].cookie}});assert.equal(r.status,200);const d=await r.json();assert.equal(d.detail.feedbacks.length,5);assert.equal(d.me.email,u.email);assert.equal(d.admin,undefined);assert.equal(d.detail.ownerEmail,undefined);assert.ok(d.detail.feedbacks.every(f=>!f.authorEmail&&!f.authorStudentNumber));return Math.round(performance.now()-start);}));report.reads=stats(timings);
 const {createStore}=await import('../lib/store.mjs');const persisted=createStore(join(dir,'test.sqlite'),{seed:false});
 assert.equal(persisted.one('SELECT count(*) n FROM feedbacks').n,250);assert.equal(persisted.one('SELECT count(*) n FROM notifications').n,250);assert.equal(persisted.one("SELECT count(*) n FROM notifications WHERE status='preview'").n,250);persisted.close();
 await writeFile(join(root,'artifacts/class-http-report-20261117.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{if(child&&child.exitCode===null){const stopped=new Promise(r=>child.once('exit',r));child.kill();await stopped;}}
