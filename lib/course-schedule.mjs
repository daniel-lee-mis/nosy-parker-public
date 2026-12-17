export const WEEKDAYS = [
  ['mon','월요일'], ['tue','화요일'], ['wed','수요일'], ['thu','목요일'],
  ['fri','금요일'], ['sat','토요일'], ['sun','일요일']
];
export const TERMS = [
  ['spring','1학기'], ['summer','여름 계절학기'], ['fall','2학기'], ['winter','겨울 계절학기']
];
export const COURSE_SCHEDULE_MIGRATION = '20261213-course-schedule';
export const COURSE_SCHEDULE_COLUMNS = ['academic_year INTEGER','term_code TEXT','meeting_times TEXT'];

const time = /^([01]\d|2[0-3]):[0-5]\d$/;
export function isCourseTimeRange(start, end) {
  return typeof start==='string' && typeof end==='string' && time.test(start) && time.test(end) && start<end;
}

export function courseScheduleInput(body, check, text) {
  const {academicYear,termCode,meetings}=body;
  if (academicYear===undefined && termCode===undefined && meetings===undefined) {
    return {term:text(body.term,'학기',60),academicYear:null,termCode:null,meetingTimes:null};
  }
  check(Number.isInteger(academicYear) && academicYear>=1000 && academicYear<=9999,'학년도를 네 자리 숫자로 입력해 주세요.');
  const termLabel=TERMS.find(([key])=>key===termCode)?.[1];
  check(termLabel,'학기를 선택해 주세요.');
  check(Array.isArray(meetings) && meetings.length>=1 && meetings.length<=WEEKDAYS.length,'수업 요일을 한 개 이상 선택해 주세요.');
  const byDay=new Map();
  for (const entry of meetings) {
    check(entry && WEEKDAYS.some(([key])=>key===entry.day),'수업 요일을 확인해 주세요.');
    const {day,start,end}=entry;
    check(!byDay.has(day),'같은 요일의 시간은 한 번만 입력해 주세요.');
    check(isCourseTimeRange(start,end),'각 요일의 종료 시간은 시작 시간보다 늦어야 해요.');
    byDay.set(day,{day,start,end});
  }
  const ordered=WEEKDAYS.flatMap(([day])=>byDay.has(day)?[byDay.get(day)]:[]);
  return {term:`${academicYear}학년도 ${termLabel}`,academicYear,termCode,meetingTimes:JSON.stringify(ordered)};
}

export function courseSummary(row) {
  const course={id:row.id,name:row.name,term:row.term};
  if (row.meeting_times==null) return course;
  return {...course,academicYear:row.academic_year,termCode:row.term_code,meetings:JSON.parse(row.meeting_times)};
}

/** @param {{name:string,term:string,academicYear?:number,termCode?:string,meetings?:{day:string,start:string,end:string}[]}} course
 * @param {(key:string,params?:Record<number,string|number>)=>string} t */
export function courseDetailParts(course,t) {
  const term=TERMS.find(([key])=>key===course.termCode)?.[1];
  if (!term || !course.academicYear || !course.meetings?.length) return course.term?[course.term]:[];
  const schedule=course.meetings.map(({day,start,end})=>{
    const label=WEEKDAYS.find(([key])=>key===day)?.[1];
    return `${t(label??day)} ${start}–${end}`;
  });
  return [t('{0}학년도 {1}',{0:course.academicYear,1:t(term)}),...schedule];
}
