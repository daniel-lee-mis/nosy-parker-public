import {AppError} from './store.mjs';
import {COURSE_STUDENTS_CTE} from './student-activity.mjs';

const resultLimit=20;

export async function lookupFacilitatorStudents(store,user,{courseId,query}){
  if(!user)throw new AppError('먼저 로그인해 주세요.',401);
  if(typeof courseId!=='string'||!courseId.trim())throw new AppError('강의를 선택해 주세요.');
  await store.admin(user,courseId);

  const search=typeof query==='string'?query.trim().toLowerCase():'';
  if(!search||search.length>254)throw new AppError('학번, 성명 또는 이메일을 입력해 주세요.');
  const byName=!search.includes('@')&&!/^\d+$/.test(search);
  const filter=byName?"LOWER(name) LIKE ? ESCAPE '!'":search.includes('@')?'LOWER(email)=?':'student_number=?';
  const escaped=search.replace(/[!%_]/g,'!$&');
  const term=byName?(search.length>1?`%${escaped}%`:escaped):search;
  const order=byName?'CASE WHEN LOWER(name)=? THEN 0 ELSE 1 END, ':'';
  const rows=await store.all(`WITH ${COURSE_STUDENTS_CTE}, accounts AS (
      SELECT s.id,s.student_number,s.nickname,s.status,p.email
      FROM course_students s JOIN profiles p ON p.id=s.id
    ), official AS (
      SELECT student_number,name FROM course_official_roster WHERE course_id=?
    ), students AS (
      SELECT r.student_number,r.name,a.nickname,a.status,a.email,
        CASE WHEN a.id IS NULL THEN 'roster-only' ELSE 'linked' END AS source
      FROM official r LEFT JOIN accounts a ON a.student_number=r.student_number
      UNION ALL
      SELECT a.student_number,NULL,a.nickname,a.status,a.email,'account-only'
      FROM accounts a WHERE NOT EXISTS(SELECT 1 FROM official r WHERE r.student_number=a.student_number)
    )
    SELECT student_number,name,nickname,status,source FROM students WHERE ${filter}
    ORDER BY ${order} name,student_number,nickname LIMIT ?`,
  courseId,courseId,term,...(byName?[search]:[]),resultLimit+1);

  return {rows:rows.slice(0,resultLimit).map(row=>({
    studentNumber:row.student_number,name:row.name,nickname:row.nickname,status:row.status,source:row.source,
  })),truncated:rows.length>resultLimit};
}
