import assert from 'node:assert/strict';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createStore} from '../lib/store.mjs';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {listStudentMail,studentMailBody} from '../lib/facilitator-mail.mjs';

for (const backend of ['SQLite','PostgreSQL']) {
  test(`${backend} shows only the selected student's class mail and loads retained bodies separately`, async t => {
    const db = backend==='PostgreSQL' ? new PGlite() : null;
    if (db) await db.exec('CREATE SCHEMA course_workspace; SET search_path TO course_workspace,public');
    const store = db ? await createRemoteStore(postgresDriver(db),{seed:true}) : createStore(':memory:');
    t.after(()=>db ? db.close() : store.close());
    const teacher = {id:'professor',role:'admin'};
    const student = {id:'student-0',role:'student'};
    const courseId = 'demo-design-lab';
    const scope = { courseId, studentId:student.id };
    const retained = {subject:'기록된 제목',text:'가상 본문',to:'student@example.test',extra:'private'};

    const add = (id,type,when,{recipient=student.id,course=courseId,status='provider_accepted',provider=null,payload=retained}={}) =>
      store.run(`INSERT INTO notifications
        (id,type,status,created_at,updated_at,recipient_id,course_id,provider_id,payload,first_attempt_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`,id,type,status,when,when,recipient,course,provider,payload==null?null:JSON.stringify(payload),
        status==='provider_accepted'?when+10:null);

    await add('direct','admin-mail',79);
    await add('preview','admin-mail',81,{status:'preview',payload:null});
    await add('reminder','project-registration-reminder',82,{status:'pending'});
    await add('digest-first','feedback',83,{provider:'student-digest'});
    await add('digest-second','feedback',84,{provider:'student-digest',payload:{...retained,text:'두 번째 가상 본문'}});
    await add('other-student','feedback',100,{recipient:'student-1',provider:'student-digest'});
    await add('faculty-mail','support',101);
    await add('other-course','feedback',102,{course:'demo-idea-lab',provider:'student-digest'});
    for (let i=0;i<22;i++) await add(`older-${String(i).padStart(2,'0')}`,'admin-mail',1);

    const page1 = await listStudentMail(store,teacher,scope);
    assert.equal(page1.rows.length,20);
    assert.deepEqual(page1.rows.slice(0,4).map(row=>row.id),['digest-second','reminder','preview','direct']);
    assert.deepEqual(page1.rows[0],{
      id:'digest-second',type:'feedback',status:'provider_accepted',createdAt:84,firstAttemptAt:93,itemCount:2,
    });
    assert.ok(page1.nextCursor);
    const page2 = await listStudentMail(store,teacher,{...scope,cursor:page1.nextCursor});
    assert.equal(page2.rows.length,6);
    assert.equal(page2.nextCursor,null);
    assert.equal(new Set([...page1.rows,...page2.rows].map(row=>row.id)).size,26);

    assert.deepEqual((await studentMailBody(store,teacher,{...scope,notificationId:'digest-second'})).bodies,[
      {subject:retained.subject,text:retained.text},{subject:retained.subject,text:'두 번째 가상 본문'},
    ]);
    assert.deepEqual((await studentMailBody(store,teacher,{...scope,notificationId:'preview'})).bodies,[]);
    for (const id of ['other-student','faculty-mail','other-course']) {
      await assert.rejects(studentMailBody(store,teacher,{...scope,notificationId:id}),{status:404});
    }
    await assert.rejects(listStudentMail(store,student,scope),{status:403});
    await assert.rejects(listStudentMail(store,null,scope),{status:401});
    await assert.rejects(listStudentMail(store,teacher,{...scope,courseId:'demo-idea-lab'}),{status:404});
    await assert.rejects(listStudentMail(store,teacher,{...scope,cursor:{createdAt:'bad',id:'wrong'}}),{status:400});
    await store.run("UPDATE memberships SET active=0,status='left' WHERE user_id=? AND course_id=?",student.id,courseId);
    assert.equal((await listStudentMail(store,teacher,scope)).rows[0].id,'digest-second');
  });
}
