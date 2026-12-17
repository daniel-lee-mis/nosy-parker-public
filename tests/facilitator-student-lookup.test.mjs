import assert from 'node:assert/strict';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {lookupFacilitatorStudents} from '../lib/facilitator-student-lookup.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {createStore} from '../lib/store.mjs';

const courseId='demo-design-lab';
const otherCourse='demo-idea-lab';
const official=(studentNumber,name)=>({studentNumber,name,department:'테스트학과'});

for(const backend of ['SQLite','PostgreSQL']){
  test(`${backend} student lookup joins only the current course and preserves roster/account states`,async t=>{
    const db=backend==='PostgreSQL'?new PGlite():null;
    const store=db?await createRemoteStore(postgresDriver(db),{seed:true}):createStore(':memory:');
    t.after(()=>db?db.close():store.close());
    const signIn=async id=>store.session((await store.login(id)).token);
    const teacher=await signIn('professor');
    const linked=await signIn('student-0');
    const inactive=await signIn('student-1');
    const accountOnly=await signIn('student-2');
    const profileIds=['000101','000102','000103'];
    for(const [index,student] of [linked,inactive,accountOnly].entries()){
      await store.saveStudentNumber(student,{studentNumber:profileIds[index]});
    }
    await store.mutate(teacher,'manage-student',{courseId,studentId:inactive.id,disposition:'suspend',reason:'테스트 정지'});
    const external={id:'other-course-student',email:'other-course@example.test',role:'student'};
    await store.run('INSERT INTO profiles(id,email,role,student_number) VALUES(?,?,?,?)',external.id,external.email,external.role,'000104');
    await store.run('INSERT INTO memberships(user_id,course_id,nickname) VALUES(?,?,?)',external.id,otherCourse,'다른 강의 학생');
    await store.replaceOfficialRoster(teacher,courseId,[official('000101','동일 성명'),official('000102','동일 성명'),
      official('000104','명단 단독 성명'),official('000105','시오%'),official('000106','호'),official('000107','호석'),
      ...Array.from({length:22},(_,index)=>official(String(210+index).padStart(6,'0'),`복수 검색${index}`)),
    ]);

    const search=(query,course=courseId,user=teacher)=>lookupFacilitatorStudents(store,user,{courseId:course,query});
    const linkedNick=(await store.member(linked,courseId)).nickname;
    assert.deepEqual(await search(' 000101 '),{rows:[{studentNumber:'000101',name:'동일 성명',
      nickname:linkedNick,status:'active',source:'linked'}],truncated:false});
    assert.deepEqual(await search(linked.email.toUpperCase()),await search('000101'));
    assert.deepEqual(await search('0001'),{rows:[],truncated:false});
    assert.deepEqual(await search(linked.email.slice(0,-1)),{rows:[],truncated:false});
    const byName=await search('동일');
    assert.deepEqual(byName.rows.map(row=>[row.studentNumber,row.status]),[['000101','active'],['000102','suspended']]);
    const raw=await search(accountOnly.email);
    assert.deepEqual(raw.rows,[{studentNumber:'000103',name:null,nickname:(await store.member(accountOnly,courseId)).nickname,
      status:'active',source:'account-only'}]);
    assert.deepEqual(await search(external.email),{rows:[],truncated:false});
    assert.deepEqual((await search('000104')).rows,[{studentNumber:'000104',name:'명단 단독 성명',nickname:null,status:null,source:'roster-only'}]);
    assert.equal((await search(external.email,otherCourse)).rows[0].nickname,'다른 강의 학생');
    assert.equal((await search('오%')).rows[0].name,'시오%');
    assert.deepEqual((await search('호')).rows.map(row=>row.name),['호']);
    const capped=await search('복수 검색');
    assert.equal(capped.rows.length,20);
    assert.equal(capped.truncated,true);
    assert.doesNotMatch(JSON.stringify(capped),/email|department|accountId|other-course-student/);

    await assert.rejects(()=>search('000101',courseId,null),error=>error.status===401);
    await assert.rejects(()=>search('000101',courseId,linked),error=>error.status===403);
    const otherTeacher={id:'other-facilitator',role:'admin'};
    await store.run('INSERT INTO profiles(id,email,role) VALUES(?,?,?)',otherTeacher.id,'other-facilitator@example.test',otherTeacher.role);
    await store.run('INSERT INTO memberships(user_id,course_id,nickname) VALUES(?,?,?)',otherTeacher.id,courseId,'다른 담당 교수');
    await assert.rejects(()=>search('000101',courseId,otherTeacher),error=>error.status===403);
    await assert.rejects(()=>search('   '),error=>error.status===400);
  });
}
