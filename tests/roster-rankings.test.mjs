import {demoInvite} from './demo-invite.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {readSheet} from 'read-excel-file/universal';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {createRosterWorkbook} from '../lib/roster-export.mjs';
import {createStore} from '../lib/store.mjs';

const courseId='demo-design-lab', projectId='project-0', existing='welcome-feedback';
const row=n=>({studentNumber:String(n).padStart(6,'0'),name:'가상 학생 '+n,department:'연습학과'});

for(const backend of ['SQLite','PostgreSQL']){
  test(backend+' ranks roster members only and counts Helpful from eligible voters on eligible feedback',async t=>{
    const db=backend==='PostgreSQL'?new PGlite():null;
    const store=db?await createRemoteStore(postgresDriver(db),{seed:true}):createStore(':memory:');
    t.after(()=>db?db.close():store.close());
    const signIn=async key=>store.session((await store.login(key)).token);
    const teacher=await signIn('professor');
    const students=[];
    for(const i of [0,1,2]){
      const user=await signIn('student-'+i);
      await store.saveStudentNumber(user,{studentNumber:row(i+1).studentNumber});
      students.push({...user,nickname:(await store.member(user,courseId)).nickname});
    }
    const [owner,writer,peer]=students;
    const {feedbackId:other}=await store.mutate(peer,'feedback',{
      courseId,projectId,version:1,requestId:randomUUID(),tag:'기타',
      content:'학생이 수업 후 바로 모임에 참여할 수 있도록 빈 시간과 이동 시간을 함께 보여주면 어떨까요?',
    });
    const vote=(user,feedbackId)=>store.mutate(user,'helpful-feedback',{courseId,feedbackId,helpful:true});
    await vote(owner,existing);
    await vote(peer,existing);
    await vote(owner,other);
    const board=()=>store.boardRankings(owner,courseId);
    const ranking=(student,count)=>({nickname:student.nickname,count});
    const unrestricted=[ranking(writer,2),ranking(peer,1)];
    const restricted=[ranking(writer,1)];
    const setRoster=(...numbers)=>store.replaceOfficialRoster(teacher,courseId,numbers.map(row));
    const changePeer=disposition=>store.mutate(teacher,'manage-student',{
      courseId,studentId:peer.id,disposition,reason:'가상 수강 상태 변경',
    });

    // A roster in a different course must neither activate nor satisfy this course's filter.
    await store.join(peer,await demoInvite(store, 'demo-idea-lab'));
    await store.replaceOfficialRoster(teacher,'demo-idea-lab',[row(3)]);
    assert.deepEqual((await board()).helpfulRanking,unrestricted);
    assert.equal((await board()).commentReport.length,7);
    await setRoster(1,2,9);
    const expected={commentReport:[ranking(writer,1),ranking(owner,0)],helpfulRanking:restricted};
    assert.deepEqual(await board(),expected);
    assert.deepEqual(await store.boardRankings(teacher,courseId),expected);
    assert.deepEqual((await store.topHelpful(owner,courseId)).map(f=>[f.id,f.votes]),[[existing,1]]);

    // Exclusion from ranking must not delete the post or block reading the discussion.
    const detail=await store.helpfulSummary(owner,courseId,projectId);
    assert.equal(detail.find(f=>f.id===existing).total,1);
    assert.equal(detail.find(f=>f.id===other)?.total??0,0);
    const excludedVote=(await store.helpfulSummary(peer,courseId,projectId)).find(f=>f.id===existing);
    assert.equal(excludedVote.mine,1);
    assert.equal(excludedVote.total,1);
    assert.equal((await store.feedbackByNickname(peer,courseId,writer.nickname))[0].voted_by_me,1);
    await store.mutate(peer,'helpful-feedback',{courseId,feedbackId:existing,helpful:false});
    assert.equal((await store.feedbackByNickname(peer,courseId,writer.nickname))[0].voted_by_me,0);
    assert.deepEqual(await board(),expected);
    await vote(peer,existing);
    assert.equal((await store.helpfulSummary(writer,courseId)).find(f=>f.id===existing).total,1);
    assert.equal((await store.helpfulSummary(peer,courseId)).find(f=>f.id===other)?.total??0,0);
    for(const [student,id,count] of [[writer,existing,1],[peer,other,0]]){
      for(const [viewer,staff] of [[owner,false],[teacher,true]]){
        const list=await store.feedbackByNickname(viewer,courseId,student.nickname,staff);
        assert.deepEqual(list.map(f=>[f.id,f.votes]),[[id,count]]);
      }
      const identity=await store.studentIdentity(teacher,courseId,student.nickname);
      assert.equal(identity.activity.helpfulReceived,count);
      assert.equal((await store.roster(teacher,courseId)).find(f=>f.id===student.id).helpful_received,count);
    }
    const activity=await store.officialActivity(teacher,courseId);
    assert.equal(activity.rows.find(f=>f.nickname===writer.nickname).helpfulReceived,1);
    assert.ok(!activity.rows.some(f=>f.nickname===peer.nickname));
    const exported=await store.officialActivityExport(teacher,courseId);
    const file=await createRosterWorkbook(exported);
    const official=await readSheet(file,'수강생명단'),unmatched=await readSheet(file,'확인 필요');
    assert.equal(official.find(r=>r[0]===row(2).studentNumber).at(-1),1);
    assert.equal(unmatched.find(r=>r[0]===row(3).studentNumber).at(-1),0);

    // Re-evaluate the same stored posts and votes after each membership change.
    await setRoster(2,3);
    const noOwner=(await store.helpfulSummary(writer,courseId)).find(f=>f.id===existing);
    assert.equal(noOwner.owner_mark,0);
    assert.equal(noOwner.total,1);
    assert.deepEqual((await board()).helpfulRanking,restricted);
    await setRoster(1,2,3);
    assert.deepEqual((await board()).helpfulRanking,unrestricted);
    await changePeer('suspend');
    assert.deepEqual(await board(),expected);
    await changePeer('restore');
    assert.deepEqual((await board()).helpfulRanking,unrestricted);
    await setRoster(9);
    assert.deepEqual(await board(),{commentReport:[],helpfulRanking:[]});
    assert.equal((await store.one('SELECT COUNT(*) AS n FROM feedback_helpful')).n,3);
    assert.equal((await store.one('SELECT COUNT(*) AS n FROM feedbacks WHERE project_id=? AND deleted=0',projectId)).n,2);
  });
}
