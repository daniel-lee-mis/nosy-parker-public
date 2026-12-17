import assert from 'node:assert/strict';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createStore} from '../lib/store.mjs';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {projectAuthor} from '../lib/project-author.mjs';

const courseId='demo-design-lab', projectId='project-0', feedbackId='welcome-feedback';
const selected={courseId,projectId,feedbackId};
for(const engine of ['SQLite','PostgreSQL']){
  test(engine+' project author lookup is limited to a single post in the teacher’s course',async t=>{
    const db=engine==='PostgreSQL'?new PGlite():null;
    let calls=0;
    const client={query:(...args)=>{calls++;return db.query(...args);},exec:(...args)=>db.exec(...args)};
    const store=db?await createRemoteStore(postgresDriver(client),{seed:true}):createStore(':memory:');
    t.after(()=>db?db.close():store.close());
    const signIn=async id=>store.session((await store.login(id)).token);
    const teacher=await signIn('professor'),writer=await signIn('student-1');
    await store.saveStudentNumber(writer,{studentNumber:'000002'});
    const read=()=>store.snapshot(teacher,courseId,projectId,null,false,false);
    const lookup=overrides=>projectAuthor(store,teacher,{...selected,...overrides});
    calls=0;
    const first=await read(),baseline=calls;
    assert.equal(first.detail.feedbacks.length,1);
    assert.doesNotMatch(JSON.stringify(first.detail),/authorEmail|ownerEmail|StudentNumber|adminContent|@example\.test|000002"/);
    assert.deepEqual(await lookup({feedbackId:undefined}),{email:'student1@example.test',studentNumber:null});
    assert.deepEqual(await lookup(),{email:writer.email,studentNumber:'000002'});
    await assert.rejects(projectAuthor(store,writer,selected),{status:403});
    await assert.rejects(lookup({projectId:'project-1'}),{status:404});
    await assert.rejects(lookup({courseId:'demo-idea-lab'}),{status:404});
    await assert.rejects(lookup({feedbackId:null}),{status:404});
    if(db){
      await db.exec(`INSERT INTO feedbacks(id,project_id,version,author_id,nickname,kind,content,created_at)
        SELECT 'demo'||i::text,'project-0',1,'student-1','dual','feedback','demo',1000+i FROM generate_series(1,50) AS i`);
      calls=0;
      const more=await read();
      assert.equal(more.detail.feedbacks.length,51);
      assert.equal(calls,baseline);
      t.diagnostic('Project snapshot SQL calls for 1 / 51 posts = '+baseline+' / '+calls);
    }
    await store.mutate(teacher,'moderate',{...selected,hidden:true,reason:'검토 중'});
    const hidden=(await read()).detail.feedbacks.find(f=>f.id===feedbackId);
    assert.equal(hidden.hidden,true);
    assert.equal(hidden.adminContent,undefined);
    assert.equal((await lookup()).original,first.detail.feedbacks[0].content);
    await store.run('UPDATE feedbacks SET deleted=1 WHERE id=?',feedbackId);
    await assert.rejects(lookup(),{status:404});
  });
}
