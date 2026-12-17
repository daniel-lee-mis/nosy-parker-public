import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {createStore} from '../lib/store.mjs';

for(const backend of ['sqlite','postgres']){
 test(backend+' safeguards helpful reactions and ranks across weeks, and lists only visible feedback by nickname',async t=>{
  const db=backend==='postgres'?new PGlite():null;
  const store=db?await createRemoteStore(postgresDriver(db),{seed:true}):createStore(':memory:');
  t.after(()=>db?db.close():store.close());
  const courseId='demo-design-lab', projectId='project-0', feedbackId='welcome-feedback';
  async function account(name,number){
   const user=await store.session((await store.login(name)).token);
   if(number)await store.saveStudentNumber(user,{studentNumber:number});
   return user;
  }
  const owner=await account('student-0','202611001');
  const author=await account('student-1','202611002');
  const peer=await account('student-2','202611003');
  const professor=await account('professor');
  const vote=(user,helpful=true,id=feedbackId,course=courseId)=>store.mutate(user,'helpful-feedback',{courseId:course,feedbackId:id,helpful});
  const reject=(fn,status)=>assert.rejects(async()=>fn(),error=>error.status===status);

  const nickname=(await store.member(author,courseId)).nickname;
  const list=(user,course=courseId)=>store.feedbackByNickname(user,course,nickname);
  const ranking=async(user,course=courseId)=>(await store.boardRankings(user,course)).helpfulRanking;
  const rosterRow=async()=> (await store.roster(professor,courseId)).find(row=>row.id===author.id);
  const before=await list(peer);
  assert.deepEqual(await ranking(peer),[]);
  assert.equal((await rosterRow()).helpful_received,0);
  assert.equal((await rosterRow()).feedback_count,1);
  assert.equal(before.length,1);
  assert.equal(before[0].votes,0);
  assert.equal(before[0].voted_by_me,0);
  assert.equal((await list(author))[0].authored_by_me,1);
  assert.deepEqual(Object.keys(before[0]).sort(),['authored_by_me','content','created_at','id','project_id','project_title','version','voted_by_me','votes']);
  await reject(()=>list(peer,'unjoined-course'),403);
  await reject(()=>ranking(peer,'unjoined-course'),403);

  let now=Date.parse('2026-11-22T14:59:59Z');
  t.mock.method(Date,'now',()=>now);
  await reject(()=>vote(author),403);
  await reject(()=>vote(professor),403);
  await vote(peer);
  await vote(peer);
  assert.equal((await store.topHelpful(author,courseId))[0].votes,1);
  now+=1000;
  assert.equal((await store.topHelpful(author,courseId))[0].votes,1);
  await vote(owner);
  assert.equal((await store.topHelpful(author,courseId))[0].votes,2);
  assert.deepEqual(await ranking(peer),[{nickname,count:2}]);
  assert.deepEqual(await ranking(professor),await ranking(peer));
  const listed=(await list(peer))[0];
  assert.equal(listed.votes,2);
  const roster=await store.roster(professor,courseId);
  assert.equal(roster.find(row=>row.id===author.id).helpful_received,2);
  assert.equal(roster.find(row=>row.id===owner.id).helpful_received,0);
  assert.equal(roster.find(row=>row.id===peer.id).helpful_received,0);
  assert.equal(listed.voted_by_me,1);
  assert.equal(listed.authored_by_me,0);
  const summary=(await store.helpfulSummary(author,courseId)).find(row=>row.id===feedbackId);
  assert.deepEqual({...summary},{id:feedbackId,total:2,mine:0,owner_mark:1});
  assert.equal((await store.helpfulSummary(peer,courseId,projectId))[0].mine,1);

  await vote(owner,false);
  assert.equal((await list(peer))[0].votes,1);
  assert.equal((await rosterRow()).helpful_received,1);
  assert.equal((await store.helpfulSummary(author,courseId))[0].owner_mark,0);
  await vote(owner);
  await store.mutate(professor,'moderate',{courseId,projectId,feedbackId,hidden:true,reason:'검증용 숨김'});
  assert.deepEqual(await store.topHelpful(peer,courseId),[]);
  assert.deepEqual(await ranking(peer),[]);
  assert.deepEqual(await store.helpfulSummary(author,courseId),[]);
  assert.deepEqual(await list(peer),[]);
  await reject(()=>vote(owner),404);
  assert.equal((await rosterRow()).helpful_received,0);
  await reject(()=>vote(peer,true,feedbackId,'demo-idea-lab'),403);
  await store.mutate(professor,'moderate',{courseId,projectId,feedbackId,hidden:false,reason:'검증용 복구'});
  for(let i=0;i<5;i++){
   const id='top-helpful-test-'+i;
   await store.run("INSERT INTO feedbacks(id,project_id,version,author_id,nickname,kind,content,created_at) VALUES(?,?,1,?,?,'feedback','검증용 본문',?)",id,projectId,author.id,nickname,now+i);
   await vote(peer,true,id);
  }
  const ranked=await store.topHelpful(peer,courseId);
  assert.equal(ranked.length,5);
  assert.equal(ranked[0].id,feedbackId);
  assert.equal(ranked[0].votes,2);
  const peerNickname=(await store.member(peer,courseId)).nickname;
  await store.run("INSERT INTO feedbacks(id,project_id,version,author_id,nickname,kind,content,created_at) VALUES('peer-feedback-test',?,1,?,?,'feedback','검증용 본문',?)",projectId,peer.id,peerNickname,now);
  await store.run("INSERT INTO feedbacks(id,project_id,version,author_id,nickname,kind,content,created_at) VALUES('cross-project-feedback-test','project-2',1,?,?,'feedback','검증용 본문',?)",author.id,nickname,now);
  await vote(owner,true,'peer-feedback-test');
  await vote(owner,true,'cross-project-feedback-test');
  const report=await store.boardRankings(professor,courseId);
  assert.deepEqual(report.helpfulRanking,[{nickname,count:8},{nickname:peerNickname,count:1}]);
  assert.equal(report.commentReport.find(row=>row.nickname===nickname).count,7);
  assert.equal(report.commentReport.find(row=>row.nickname===peerNickname).count,1);
  await store.mutate(professor,'manage-student',{courseId,studentId:peer.id,disposition:'suspend',reason:'검증'});
  assert.deepEqual(await ranking(professor),[{nickname,count:2}]);
  await store.mutate(owner,'archive',{courseId,projectId,archived:true});
  assert.deepEqual(await ranking(professor),[{nickname,count:1}]);
  assert.deepEqual((await list(professor)).map(row=>row.id),['cross-project-feedback-test']);
  assert.equal((await store.commentReport(professor,courseId)).find(row=>row.nickname===nickname).count,1);
 });
}
