import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {createStore} from '../lib/store.mjs';


for(const backend of ['sqlite','postgres']){
  test(backend+' both draw modes exclude reviewed projects and preserve same-day history after unchecking',async t=>{
    const db=backend==='postgres'?new PGlite():null;
    const s=db?await createRemoteStore(postgresDriver(db),{seed:true}):createStore(':memory:');
    t.after(()=>db?db.close():s.close());
    const courseId='demo-design-lab';
    async function account(key,number){
      const u=await s.session((await s.login(key)).token);
      await s.saveStudentNumber(u,{studentNumber:number});return u;
    }
    const a=await account('student-0','202600001'),b=await account('student-1','202600002');
    const draw=(u,sos=false)=>s.mutate(u,'draw-project',{courseId,sos});
    const mark=(u,id,reviewed)=>s.mutate(u,'mark-reviewed',{courseId,projectId:id,reviewed});
    await s.run('UPDATE projects SET sos=0');
    await s.run("UPDATE projects SET sos=1 WHERE id='project-2'");
    const mock=t.mock.method(Date,'now',()=>Date.parse('2026-11-26T14:59:59Z'));
    const first=(await draw(a,true)).project;
    assert.equal(first.id,'project-2');
    await mark(a,first.id,true);
    assert.equal((await draw(a,true)).project,null);
    const ids=new Set([first.id]);
    for(let i=0;i<4;i++){const p=(await draw(a)).project;assert.ok(p);ids.add(p.id);}
    assert.equal(ids.size,5);assert.equal((await draw(a)).project,null);
    assert.equal((await draw(b,true)).project.id,first.id);
    assert.equal((await s.snapshot(b,courseId,first.id)).detail.reviewed,false);
    mock.mock.mockImplementation(()=>Date.parse('2026-11-26T15:00:00Z'));
    assert.equal((await draw(a,true)).project,null);
    for(let i=0;i<4;i++){
      const next=(await draw(a)).project;
      assert.ok(next);
      assert.notEqual(next.id,first.id);
    }
    assert.equal((await draw(a)).project,null);

    const snap=await s.snapshot(a,courseId,first.id);
    assert.equal(snap.projects.find(p=>p.id===first.id).reviewed,true);
    assert.equal(snap.detail.reviewed,true);
    await mark(a,first.id,false);
    assert.equal((await s.snapshot(a,courseId,first.id)).detail.reviewed,false);
    assert.equal((await draw(a,true)).project.id,first.id);

    await mark(a,first.id,true);
    await mark(a,first.id,false);
    assert.equal((await draw(a,true)).project,null);
    assert.equal((await draw(a)).project,null);

    mock.mock.mockImplementation(()=>Date.parse('2026-11-27T15:00:00Z'));
    assert.equal((await draw(a,true)).project.id,first.id);
  });
}
