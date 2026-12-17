import {demoInvite} from './demo-invite.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {createStore} from '../lib/store.mjs';

const courseId='demo-design-lab';
const otherCourse='demo-idea-lab';
const origin='https://facilitator.example.test';
const signIn=async(store,id)=>store.session((await store.login(id)).token);
const rejects=(fn,status)=>assert.rejects(async()=>fn(),error=>error.status===status);

for(const backend of ['SQLite','PostgreSQL']){
  test(`${backend} inbox pages course submissions and defers private details`,async t=>{
    const db=backend==='PostgreSQL'?new PGlite():null;
    const store=db?await createRemoteStore(postgresDriver(db),{seed:true}):createStore(':memory:');
    t.after(()=>db?db.close():store.close());
    const teacher=await signIn(store,'professor');
    const student=await signIn(store,'student-1');
    await store.saveStudentNumber(student,{studentNumber:'000001'});
    await store.join(student,await demoInvite(store, 'demo-idea-lab'));
    const nickname=(await store.member(student,courseId)).nickname;
    const support=(category,content,course=courseId)=>store.mutate(student,'support',{courseId:course,category,content,requestId:randomUUID()},origin);
    const suggestionText='익명 설문에 관한 상세 제안입니다.';
    const bugText='페이지 이동 직후 나타나는 오류의 상세 설명입니다.';
    const reportReason='담당 교수만 볼 수 있는 신고 사유입니다.';
    const correctionReason='첫 등록 때 마지막 자리 입력을 잘못했습니다.';
    const suggestion=await support('suggestion',suggestionText);
    const bug=await support('bug',bugText);
    const other=await support('bug','다른 강의에 제출된 접수입니다.',otherCourse);
    const report=await store.mutate(student,'report',{courseId,projectId:'project-0',reason:reportReason},origin);
    await store.replaceOfficialRoster(teacher,courseId,[{studentNumber:'000002',name:'테스트',department:'테스트학과'}]);
    await store.requestStudentNumberCorrection(student,{courseId,requestedNumber:'000002',reason:correctionReason},origin);
    const [correction]=await store.listStudentNumberCorrections(teacher,courseId);
    await store.mutate(teacher,'resolve-support',{courseId,supportId:bug.supportId,status:'resolved'});

    await store.run('UPDATE support_messages SET created_at=? WHERE id=?',10,suggestion.supportId);
    await store.run('UPDATE support_messages SET created_at=? WHERE id=?',9999,bug.supportId);
    await store.run('UPDATE reports SET created_at=? WHERE id=?',20,report.reportId);
    await store.run('UPDATE student_number_corrections SET requested_at=? WHERE id=?',30,correction.id);
    const initial=await store.facilitatorInbox(teacher,courseId);
    assert.deepEqual(initial,{
      rows:[
        {id:correction.id,kind:'correction',nickname,status:'pending',createdAt:30},
        {id:report.reportId,kind:'report',nickname,status:'pending',createdAt:20},
        {id:suggestion.supportId,kind:'suggestion',nickname,status:'pending',createdAt:10},
        {id:bug.supportId,kind:'bug',nickname,status:'resolved',createdAt:9999},
      ],page:0,hasMore:false,
    });
    const identify=(kind,itemId,course=courseId)=>store.facilitatorInboxDetail(teacher,{courseId:course,kind,itemId});
    assert.deepEqual(await identify('suggestion',suggestion.supportId),{kind:'suggestion',support:{id:suggestion.supportId,nickname,content:suggestionText,status:'open'}});
    assert.deepEqual(await identify('bug',bug.supportId),{kind:'bug',support:{id:bug.supportId,nickname,content:bugText,status:'resolved'}});
    const reportDetail=await identify('report',report.reportId);
    assert.equal(reportDetail.kind,'report');
    assert.deepEqual(Object.keys(reportDetail.report).sort(),['id','project_id','reason','reporter_email','resolution','snapshot','status']);
    assert.equal(reportDetail.report.reporter_email,student.email);
    assert.equal(reportDetail.report.reason,reportReason);
    assert.equal(reportDetail.report.snapshot.kind,'project');
    const correctionDetail=await identify('correction',correction.id);
    assert.deepEqual(correctionDetail,{kind:'correction',correction:{...correction,requestedAt:30}});
    await rejects(()=>identify('bug',other.supportId),404);
    await rejects(()=>identify('bug',suggestion.supportId),404);
    await rejects(()=>identify('report',report.reportId,otherCourse),404);
    await rejects(()=>identify('correction',correction.id,otherCourse),404);
    await rejects(()=>store.facilitatorInbox(null,courseId),401);
    await rejects(()=>store.facilitatorInbox(student,courseId),403);
    await rejects(()=>store.facilitatorInbox(teacher,courseId,-1),400);
    for(const row of initial.rows){
      await rejects(()=>store.facilitatorInboxDetail(student,{courseId,kind:row.kind,itemId:row.id}),403);
    }

    const lean=(await store.snapshot(teacher,courseId,null,null,false,false)).admin;
    assert.deepEqual([lean.reports,lean.notifications,lean.supportMessages],[[],[],[]]);
    const full=(await store.snapshot(teacher,courseId)).admin;
    assert.ok(full.reports.some(row=>row.id===report.reportId));
    assert.ok(full.notifications.some(row=>row.id===report.notificationId));
    assert.ok(full.supportMessages.some(row=>row.id===suggestion.supportId));

    const fillers=Array.from({length:64},(_,index)=>`sample-${String(index).padStart(2,'0')}`);
    for(const id of fillers){
      await store.run('INSERT INTO support_messages(id,course_id,author_id,category,content,created_at) VALUES(?,?,?,?,?,?)',
        id,courseId,student.id,'suggestion','비공개 목록 페이지 테스트',1000);
    }
    const page0=await store.facilitatorInbox(teacher,courseId);
    const page1=await store.facilitatorInbox(teacher,courseId,1);
    assert.equal(page0.hasMore,true);
    assert.equal(page1.hasMore,false);
    assert.deepEqual(page0.rows.map(row=>row.id),fillers.slice(4).reverse());
    assert.deepEqual(page1.rows.map(row=>row.id),[...fillers.slice(0,4).reverse(),...initial.rows.map(row=>row.id)]);
    for(const [anchorId,anchorKind] of [[report.reportId,'report'],[suggestion.supportId,'support'],[bug.supportId,'support']]){
      assert.deepEqual(await store.facilitatorInbox(teacher,courseId,0,{anchorId,anchorKind}),page1);
    }
    assert.deepEqual(await store.facilitatorInbox(teacher,courseId,0,{anchorId:other.supportId,anchorKind:'support'}),page0);
    assert.deepEqual(await store.facilitatorInbox(teacher,courseId,1,{anchorId:report.reportId,anchorKind:'support'}),page1);
    assert.deepEqual(await store.facilitatorInbox(teacher,courseId,2,{anchorId:'absent',anchorKind:'report'}),{rows:[],page:2,hasMore:false});

    await store.mutate(teacher,'resolve-report',{courseId,reportId:report.reportId,disposition:'keep'});
    await store.reviewStudentNumberCorrection(teacher,{courseId,correctionId:correction.id,decision:'approve'});
    const processed=(await store.facilitatorInbox(teacher,courseId,1)).rows;
    assert.equal(processed.find(row=>row.id===report.reportId).status,'resolved');
    assert.equal(processed.find(row=>row.id===correction.id).status,'approved');
    assert.equal((await identify('report',report.reportId)).report.resolution,'keep');
  });
}
