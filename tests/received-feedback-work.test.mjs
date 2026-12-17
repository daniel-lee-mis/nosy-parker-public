import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {studentSnapshot} from '../lib/cloud-snapshot.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {createStore} from '../lib/store.mjs';

const courseId='demo-design-lab';
const projectId='project-0';
const location=(id,version=1)=>({id,projectId,version});
const workFields=({receivedFeedbackCount,unansweredFeedbackCount,pendingReviewCount,nextUnansweredFeedback,nextPendingReviewFeedback})=>
  ({receivedFeedbackCount,unansweredFeedbackCount,pendingReviewCount,nextUnansweredFeedback,nextPendingReviewFeedback});

for(const backend of ['SQLite','PostgreSQL']){
  test(`${backend} owner feedback work links to the newest actionable thread across versions`,async t=>{
    const db=backend==='PostgreSQL'?new PGlite():null;
    if(db)await db.exec('CREATE SCHEMA course_workspace; SET search_path TO course_workspace,public');
    const store=db?await createRemoteStore(postgresDriver(db),{seed:true}):createStore(':memory:');
    t.after(()=>db?db.close():store.close());
    if(db)await db.exec('ALTER TABLE profiles ADD COLUMN mail_default BIGINT NOT NULL DEFAULT 1');
    const signIn=async id=>store.session((await store.login(id)).token);
    const owner=await signIn('student-0'),writer=await signIn('student-1'),teacher=await signIn('professor');
    await store.saveStudentNumber(owner,{studentNumber:'000001'});
    await store.saveStudentNumber(writer,{studentNumber:'000002'});
    const writerNick=(await store.member(writer,courseId)).nickname;
    const ownerNick=(await store.member(owner,courseId)).nickname;
    await store.run("UPDATE feedbacks SET deleted=1 WHERE id='welcome-feedback'");
    const add=({id,createdAt,version=1,kind='feedback',author=writer,parentId=null,review='pending',hidden=0,deleted=0})=>store.run(`INSERT INTO feedbacks
        (id,project_id,version,author_id,nickname,kind,parent_id,review,hidden,deleted,content,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,id,projectId,version,author.id,author.id===owner.id?ownerNick:writerNick,
      kind,parentId,review,hidden,deleted,'검증용 피드백',createdAt);
    await add({id:'linked',createdAt:100});
    await add({id:'owner-replied',createdAt:200});
    await add({id:'writer-replied',createdAt:300});
    await add({id:'hidden-reply-root',createdAt:400,review:'defer'});
    await add({id:'deleted-reply-root',createdAt:450,review:'keep'});
    await add({id:'hidden-root',createdAt:900,hidden:1});
    await add({id:'deleted-root',createdAt:1000,deleted:1});
    await add({id:'owner-memo',createdAt:1100,author:owner,kind:'memo'});
    await add({id:'owner-reply',createdAt:1200,author:owner,kind:'reply',parentId:'owner-replied'});
    await add({id:'writer-reply',createdAt:1200,kind:'reply',parentId:'writer-replied'});
    await add({id:'owner-reply-hidden',createdAt:1200,author:owner,kind:'reply',parentId:'hidden-reply-root',hidden:1});
    await add({id:'owner-reply-deleted',createdAt:1200,author:owner,kind:'reply',parentId:'deleted-reply-root',deleted:1});
    await store.mutate(owner,'save-project',{courseId,projectId,baseVersion:1,title:'다음 버전',audience:'대상',
      solution:'해결 방식',question:'궁금한 점',changelog:'피드백을 반영했어요.',feedbackIds:['linked'],requestId:randomUUID()});
    await add({id:'latest',createdAt:500,version:2});

    const dashboard=async user=>{
      const local=await store.snapshot(user,courseId);
      if(db){
        let queries=0;
        const cloud=await studentSnapshot({query:(...args)=>{queries++;return db.query(...args);}},user,courseId,null,null);
        assert.equal(queries,1);
        assert.deepEqual(cloud.myProjects,local.myProjects);
      }
      return local;
    };
    const work=async()=>workFields((await dashboard(owner)).myProjects.find(p=>p.id===projectId));
    assert.deepEqual(await work(),{
      receivedFeedbackCount:6,unansweredFeedbackCount:5,pendingReviewCount:3,
      nextUnansweredFeedback:location('latest',2),nextPendingReviewFeedback:location('latest',2),
    });
    const publicCard=(await dashboard(writer)).projects.find(project=>project.id===projectId);
    for(const key of Object.keys(await work()))assert.equal(Object.hasOwn(publicCard,key),false);

    await store.mutate(owner,'feedback',{courseId,projectId,version:2,parentId:'latest',content:'감사합니다.',requestId:randomUUID()});
    await store.mutate(owner,'review',{courseId,feedbackId:'latest',review:'accept',reason:'다음 버전에 반영하겠습니다.'});
    assert.deepEqual(await work(),{
      receivedFeedbackCount:6,unansweredFeedbackCount:4,pendingReviewCount:2,
      nextUnansweredFeedback:location('deleted-reply-root'),nextPendingReviewFeedback:location('writer-replied'),
    });

    const readOnly={receivedFeedbackCount:6,unansweredFeedbackCount:0,pendingReviewCount:0,
      nextUnansweredFeedback:null,nextPendingReviewFeedback:null};
    await store.mutate(owner,'archive',{courseId,projectId,archived:true});
    assert.deepEqual(await work(),readOnly);
    await store.mutate(teacher,'moderate',{courseId,projectId,hidden:true,reason:'블라인드 검증'});
    assert.deepEqual(await work(),{...readOnly,receivedFeedbackCount:0});
  });
}
