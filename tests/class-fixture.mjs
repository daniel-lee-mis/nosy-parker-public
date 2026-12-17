import {createStore} from '../lib/store.mjs';
import {randomUUID} from 'node:crypto';
export function classFixture(size=50,path=':memory:'){
 const s=createStore(path,{seed:false}),courseId='capacity-class',users=[];
 s.run("INSERT INTO profiles(id,email,role) VALUES('teacher','teacher@example.test','admin')");
 s.run("INSERT INTO courses(id,name,term,code_hash,owner_id) VALUES(?,'동시 사용 검증','2026-2','unused','teacher')",courseId);
 s.run("INSERT INTO memberships(user_id,course_id,nickname) VALUES('teacher',?,'담당 교수')",courseId);
 for(let i=0;i<size;i++){
  const id=`learner-${i}`,email=`learner${i}@example.test`;
  s.run("INSERT INTO profiles(id,email,role,student_number) VALUES(?,?,'student',?)",id,email,`2026${String(i).padStart(5,'0')}`);
  s.run('INSERT INTO memberships(user_id,course_id,nickname) VALUES(?,?,?)',id,courseId,`친근한 별명 ${i}`);
  s.run('INSERT INTO projects(id,course_id,owner_id,created_at,updated_at) VALUES(?,?,?,?,?)',`p-${i}`,courseId,id,Date.now(),Date.now());
  s.run("INSERT INTO versions(id,project_id,version,title,audience,solution,question,created_at) VALUES(?,?,1,?,'대상','해결안','질문',?)",`v-${i}`,`p-${i}`,`프로젝트 ${i}`,Date.now());
  users.push({id,email,role:'student',csrf:`csrf-${i}`});
 }
 return{s,users,courseId,feedback:(author,target,n=0)=>s.mutate(users[author],'feedback',{courseId,projectId:`p-${target}`,version:1,tag:'기타',content:`PRIVATE-FOR-${target} 검증용 의견 ${n}입니다. 이 프로젝트의 사용자가 겪는 상황을 더 구체적으로 확인하면 좋겠습니다.`,requestId:randomUUID()},'https://projects.example.test')};
}
