'use client';
import {useI18n} from './i18n';
import {useEffect,useEffectEvent,useState,useRef,type ReactNode} from 'react';
import {Mail,RefreshCw,Lightbulb,ArrowUpRight} from 'lucide-react';
import {localizeExample} from '../lib/localized-examples.mjs';
import {participationTargets} from '../lib/participation.mjs';
import type {FeedbackExample} from '../lib/types';
import type {Snapshot,Project,StudentActivity,StudentIdentity,CourseActivityKpi} from '../lib/types';
import {accountStatusLabels,type RosterAction} from './official-roster';
import {StudentMailHistory} from './student-mail-history';
type Action=RosterAction;
export function StudentIdentityPanel({ courseId, nickname, busy, act, onDone, onProject, onFeedback }: {
  courseId: string; nickname: string; busy: boolean; act: Action; onDone: () => void;
  onProject: (project: Pick<Project,'id'>) => void; onFeedback: () => void;
}) {
  const { t } = useI18n();
  const sequence = useRef(0);
  const reminderRequestId = useRef<string | null>(null);
  const reminderInFlight = useRef(false);
  const [student, setStudent] = useState<StudentIdentity | null>(null);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<'email' | 'suspend' | 'remove' | 'restore' | null>(null);
  const [reminderPending, setReminderPending] = useState(false);
  const [reminderMessage, setReminderMessage] = useState('');
  const [reminderError, setReminderError] = useState('');

  async function load() {
    const current = ++sequence.current;
    setError('');
    const result = await act('student-identity', { courseId, nickname }, false,
      message => { if (current === sequence.current) setError(message); });
    if (result && current === sequence.current) setStudent(result);
  }
  const loadIdentity = useEffectEvent(() => { void load(); });
  useEffect(() => {
    loadIdentity();
    return () => { sequence.current++; };
  }, [courseId, nickname]);

  async function sendProjectReminder() {
    if (!student?.canSendProjectReminder || busy || reminderMessage || reminderInFlight.current) return;
    const current = sequence.current;
    const requestId = reminderRequestId.current ??= crypto.randomUUID();
    reminderInFlight.current = true;
    setReminderPending(true);
    setReminderError('');
    try {
      const result = await act('project-registration-reminder', { courseId, studentId: student.studentId, requestId }, false,
        message => { if (current === sequence.current) setReminderError(message); });
      if (result && current === sequence.current) {
        setReminderMessage(result.message || '메일 알림 작업대에서 발송 결과를 확인해 주세요.');
      }
    } finally {
      reminderInFlight.current = false;
      if (current === sequence.current) setReminderPending(false);
    }
  }

  if (error) return <div><p className="form-error" role="alert">{t(error)}</p>
    <button type="button" className="button" disabled={busy} onClick={() => void load()}>{t('다시 시도')}</button></div>;
  if (!student) return <p role="status">{t('수강생 정보를 가져오는 중입니다.')}</p>;

  const active = student.status === 'active';
  const { activity } = student;
  return <div className="student-identity">
    <dl className="student-identity-fields">
      {student.name && <div><dt>{t('성명')}</dt><dd>{student.name}</dd></div>}
      <div><dt>{t('학번')}</dt><dd>{student.studentNumber || t('최초 등록 대기')}</dd></div>
      {student.department && <div><dt>{t('학과')}</dt><dd>{student.department}</dd></div>}
      <div><dt>{t('이메일')}</dt><dd>{student.email || '—'}</dd></div>
      <div><dt>{t('계정 상태')}</dt><dd>{t(accountStatusLabels[student.status] ?? '계정 상태 확인 필요')}</dd></div>
    </dl>
    {activity && <section className="student-identity-activity" aria-labelledby="student-identity-activity-title">
      <h3 id="student-identity-activity-title">{t('학생별 활동')}</h3>
      <dl className="roster-stats">
        <div><dt>{t('남긴 피드백')}</dt><dd><button className="comment-count-link" type="button" aria-haspopup="dialog"
          aria-label={t('{0}님의 피드백 {1}개 보기',{0:nickname,1:activity.feedbackCount})}
          onClick={onFeedback}>{activity.feedbackCount}</button></dd></div>
        <div><dt>{t('‘도움됐어요’ 받은 수')}</dt><dd>{activity.helpfulReceived}</dd></div>
      </dl>

      <div className="student-identity-project-lists">
        <section aria-labelledby="student-identity-own-projects">
          <h4 id="student-identity-own-projects">{t('등록한 프로젝트')}</h4>
          {activity.projects.length ? <ul className="author-projects-list">
            {activity.projects.map(project=><li key={project.id}>
              <StudentProjectLink courseId={courseId} project={project} onOpen={onProject}/>
              <span className="badge">v{project.version}</span>
              {project.hidden&&<span className="badge orange">{t('숨김')}</span>}
              {project.archived&&<span className="badge">{t('보관')}</span>}
            </li>)}
          </ul> : <p className="muted">{t('아직 올린 프로젝트가 없어요.')}</p>}
        </section>

        <section aria-labelledby="student-identity-feedback-projects">
          <h4 id="student-identity-feedback-projects">{t('피드백을 남긴 프로젝트')}</h4>
          {activity.feedbackProjects.length ? <ul className="author-projects-list">
            {activity.feedbackProjects.map(project=><li key={project.id}>
              <StudentProjectLink courseId={courseId} project={project} onOpen={onProject}/>
              <span className="badge">{t('피드백 {0}개',{0:project.feedbackCount})}</span>
            </li>)}
          </ul> : <p className="muted">{t('아직 피드백을 남긴 프로젝트가 없어요.')}</p>}
        </section>
      </div>
    </section>}
    <StudentMailHistory courseId={courseId} studentId={student.studentId} act={act}/>
    <div className="button-row">
      {student.canSendProjectReminder && <button className="button compact student-project-reminder" type="button"
        disabled={busy || reminderPending || Boolean(reminderMessage)} onClick={() => void sendProjectReminder()}>
        {t('프로젝트 등록 요청 메일 보내기')}
      </button>}
      <button className="button compact" type="button" disabled={busy || !active || !student.email} onClick={() => setSelection('email')}>
        <Mail size={15} aria-hidden="true"/>{t('메일 보내기')}
      </button>
      {active ? <>
        <button className="button compact" type="button" disabled={busy} onClick={() => setSelection('suspend')}>{t('이용정지')}</button>
        <button className="button compact danger" type="button" disabled={busy} onClick={() => setSelection('remove')}>{t('탈퇴 처리')}</button>
      </> : <button className="button compact" type="button" disabled={busy} onClick={() => setSelection('restore')}>{t('이용 재개')}</button>}
    </div>
    {reminderPending && <p className="small muted student-project-reminder-status" role="status">{t('프로젝트 등록 요청을 처리하는 중입니다.')}</p>}
    {reminderMessage && <p className="small student-project-reminder-status" role="status">{t(reminderMessage)}</p>}
    {reminderError && <p className="form-error student-project-reminder-status" role="alert">{t(reminderError)}</p>}
    {selection && <RosterAction key={selection} selection={{ kind: selection, student: { nickname, email: student.email } }}
      busy={busy} onClose={() => setSelection(null)} onSubmit={async values => {
        const result = await act(selection === 'email' ? 'teacher-mail' : 'manage-student',
          { courseId, studentId: student.studentId, disposition: selection, ...values });
        if (result) onDone();
      }}/>}
  </div>;
}

function StudentProjectLink({courseId,project,onOpen}:{
  courseId:string;project:Pick<Project,'id'|'title'>;onOpen:(project:Pick<Project,'id'>)=>void;
}) {
  const params=new URLSearchParams({course:courseId,project:project.id});
  return <a className="text-link" href={'/?'+params.toString()} onClick={event=>{
    if(event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.defaultPrevented)return;
    event.preventDefault();
    onOpen(project);
  }}>{project.title}<ArrowUpRight size={15} aria-hidden="true"/></a>;
}

function RosterAction({selection,busy,onClose,onSubmit}:{selection:any;busy:boolean;onClose:()=>void;onSubmit:(v:any)=>void}){ const {t,language,date:shortDate}=useI18n();
 const [subject,setSubject]=useState(''),[content,setContent]=useState(''),requestId=useRef(crypto.randomUUID());const email=selection.kind==='email';
 return <form className="project-form private-action" onSubmit={e=>{e.preventDefault();onSubmit(email?{subject,content,requestId:requestId.current}:{reason:content});}}><h3>{email?t("학생에게 메일 보내기"):selection.kind==='remove'?t("강의 탈퇴 처리 확인"):selection.kind==='restore'?t("강의 이용 재개"):t("강의 이용정지 확인")}</h3><p>{t("대상:")} {selection.student.nickname} · {selection.student.email}</p>{email?<><label>{t("메일 제목")}<input value={subject} onChange={e=>setSubject(e.target.value)} maxLength={120} required/></label><label>{t("메일 본문")}<textarea value={content} onChange={e=>setContent(e.target.value)} maxLength={5000} minLength={2} required rows={5}/></label><p className="form-helper">{t("담당 교수의 운영 안내로 발송됩니다. 학생의 피드백 알림 설정과 별개입니다.")}</p></>:<><p className="inline-note">{t("이 강의의 접근 권한만 변경합니다. 기존 프로젝트·댓글은 보존하며, 퍼실리테이터 메뉴에서 이용을 재개할 수 있습니다. 탈퇴·정지 후에는 초대코드를 다시 입력해도 참여할 수 없습니다.")}</p><label>{t("처리 사유")}<textarea value={content} onChange={e=>setContent(e.target.value)} maxLength={500} minLength={2} required rows={3}/></label></>}<div className="button-row"><button className="button primary" disabled={busy||content.trim().length<2||(email&&!subject.trim())}>{email?t("내용 확인 · 메일 발송"):selection.kind==='restore'?t("이용 재개 확정"):t("사유 확인 · 처리 확정")}</button><button type="button" className="button" onClick={onClose}>{t("취소")}</button></div></form>;
}
export function CourseActivitySummary({activity}:{activity:CourseActivityKpi|null}){
 const {t,language}=useI18n();
 const format=new Intl.NumberFormat(language,{maximumFractionDigits:2});
 const columns=[['average','AVG','평균'],['stdDev','SD','표준편차'],['min','MIN','최솟값'],['max','MAX','최댓값'],['median','MEDIAN','중앙값']] as const;
 return <section className="admin-section course-activity-summary" aria-labelledby="course-activity-summary">
  <h2 id="course-activity-summary">{t('강의 활동 현황')}</h2>
  {activity ? <>
   <dl className="roster-stats">
    <div><dt>{t('공식 명단 전체')}</dt><dd>{format.format(activity.rosterCount)}</dd></div>
    <div><dt>{t('계정 일치')}</dt><dd>{format.format(activity.linkedCount)}</dd></div>
    <div><dt>{t('계정 미연결')}</dt><dd>{format.format(activity.rosterCount-activity.linkedCount)}</dd></div>
   </dl>
   <p className="muted">{t('공식 명단 전체를 기준으로 집계합니다. 계정 미연결 학생의 확인된 사이트 활동은 0건으로 계산하며, 표준편차는 모집단 기준입니다.')}</p>
   <table aria-labelledby="course-activity-summary">
    <thead><tr><th scope="col">{t('활동 지표')}</th>{columns.map(([key,abbr,label])=><th key={key} scope="col" aria-label={t(label)}>
     <abbr title={t(label)}>{abbr}</abbr>
    </th>)}</tr></thead>
    <tbody>{([['projects','등록 프로젝트 수'],['feedback','남긴 피드백 수']] as const).map(([key,label])=><tr key={key}>
     <th scope="row">{t(label)}</th>
     {columns.map(([field])=><td key={field}>{format.format(activity.stats[key][field])}</td>)}
    </tr>)}</tbody>
   </table>
  </> : <p className="muted">{t('공식 명단이 등록되면 강의 전체 활동 통계를 볼 수 있습니다.')}</p>}
 </section>;
}

export function StudentActivityReport({rows,busy,rosterCount,tools,onStudent,onFeedback,onProjects,onProject,onVisibility}:{rows:StudentActivity[];busy:boolean;rosterCount:number;tools?:ReactNode;onStudent:(nickname:string)=>void;onFeedback:(nickname:string)=>void;onProjects:(nickname:string)=>void;onProject:(project:Pick<Project,'id'>)=>void;onVisibility:(project:StudentActivity['projects'][number])=>void}){
 const {t,language}=useI18n();
 const [query,setQuery]=useState('');
 const needle=query.trim().toLowerCase();
 const visible=rows.filter(row=>row.nickname.toLowerCase().includes(needle))
  .sort((a,b)=>a.nickname.localeCompare(b.nickname,language,{numeric:true}));
 return <section className="admin-section student-activity" aria-labelledby="student-activity-title">
  <div className="section-heading">
   <h2 id="student-activity-title">{t("학생별 활동")} <span className="badge">{rosterCount>0?rows.length+'/'+rosterCount:rows.length}</span></h2>
   <label className="search-box"><span className="sr-only">{t("닉네임 검색")}</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("닉네임 검색")}/></label>
  </div>
  {tools}
  <p className="muted">{t(rosterCount>0?'공식 명단에서 계정이 확인된 학생을 집계합니다.':'공식 명단을 등록하기 전에는 사이트 수강생 기준으로 집계합니다.')}</p>
  <p className="muted">{t("닉네임순으로 표시합니다. 피드백 수를 누르면 작성 목록이 열리고, 프로젝트 제목을 누르면 상세 화면으로 이동합니다.")}</p>
  {visible.length ? <div className="student-activity-scroll" tabIndex={0} role="region" aria-labelledby="student-activity-title">
   <table aria-labelledby="student-activity-title">
    <thead><tr><th scope="col">{t("닉네임")}</th><th scope="col">{t("남긴 피드백")}</th><th scope="col">{t("‘도움됐어요’ 받은 수")}</th><th scope="col">{t("등록한 프로젝트")}</th></tr></thead>
    <tbody>{visible.map(row=><tr key={row.nickname}>
     <th scope="row"><button type="button" className="text-link student-roster-link" disabled={busy} aria-haspopup="dialog" aria-label={t("{0}님의 수강생 정보 보기",{0:row.nickname})} onClick={()=>onStudent(row.nickname)}>{row.nickname}</button>{row.status!=='active'&&<small className="muted">{row.status==='suspended'?t("이용정지"):t("탈퇴 처리")}</small>}</th>
     <td><button type="button" className="comment-count-link" aria-haspopup="dialog" aria-label={t("{0}님의 피드백 {1}개 보기",{0:row.nickname,1:row.feedbackCount})} onClick={()=>onFeedback(row.nickname)}>{row.feedbackCount}</button></td>
     <td>{row.helpfulReceived ?? '—'}</td>
     <td><button type="button" className="comment-count-link" aria-haspopup="dialog" aria-label={t("{0}님의 프로젝트 {1}개 보기",{0:row.nickname,1:row.projects.length})} onClick={()=>onProjects(row.nickname)}>{t("프로젝트 {0}개",{0:row.projects.length})}</button>
     {row.projects.length > 0 && <ul>{row.projects.map(project=><li className="student-project-line" key={project.id}>
      <button type="button" className="text-link" onClick={()=>onProject(project)}>{project.title}<ArrowUpRight size={14}/></button>
      <span className="muted small">v{project.version}{project.archived?` · ${t("보관")}`:''}</span>
      <button type="button" className="quiet-button" disabled={busy} aria-label={t(project.hidden?"{0} 다시 공개":"{0} 숨김 처리",{0:project.title})} onClick={()=>onVisibility(project)}>{project.hidden?t("다시 공개"):t("숨김")}</button>
     </li>)}</ul>}</td>
    </tr>)}</tbody>
   </table>
  </div> : <p className="muted">{needle?t("검색 결과가 없어요"):t("집계할 수강생이 없어요.")}</p>}
 </section>;
}

export function ParticipationReport({rows,busy,rosterCount,preview,onStudent,onFeedback,onProjects}:{rows:StudentActivity[];busy:boolean;rosterCount:number;preview?:ReactNode;onStudent:(nickname:string)=>void;onFeedback:(nickname:string)=>void;onProjects:(nickname:string)=>void}){
 const {t,language}=useI18n();
 const {activeCount,average,targets}=participationTargets(rows,rosterCount);
 const format=new Intl.NumberFormat(language==='zh'?'zh-CN':language==='en'?'en-US':'ko-KR',{maximumFractionDigits:2});
 return <section className="admin-section participation-report" aria-labelledby="participation-title">
  <h2 id="participation-title">{t("참여격려대상")} <span className="badge">{rosterCount>0?targets.length+'/'+rosterCount:targets.length+t('명')}</span></h2>
  <p className="muted">{t(rosterCount>0
    ?'공식 명단과 일치한 활성 계정 중 프로젝트 미등록 또는 남긴 공개 피드백 수가 강의 평균 미만인 학생입니다. 평균은 공식 명단 전체 기준이며, 계정 미연결 학생의 확인된 사이트 활동은 0건으로 계산합니다.'
    :'현재 수강생 중 프로젝트 미등록 또는 남긴 공개 피드백 수가 강의 평균 미만인 학생입니다. 평균에는 0건도 포함합니다.')}</p>
  {average!==null && <p>{t(rosterCount>0?'공식 명단 {0}명 · 1인당 평균 피드백 {1}개':'현재 수강생 {0}명 · 1인당 평균 피드백 {1}개',
    {0:rosterCount>0?rosterCount:activeCount,1:format.format(average)})}</p>}
  {preview}
  {targets.length ? <div className="student-activity-scroll" tabIndex={0} role="region" aria-labelledby="participation-title">
   <table aria-labelledby="participation-title">
    <thead><tr><th scope="col">{t("닉네임")}</th><th scope="col">{t("올린 프로젝트")}</th><th scope="col">{t("남긴 피드백")}</th><th scope="col">{t("해당 사유")}</th></tr></thead>
    <tbody>{targets.map(student=><tr key={student.nickname}>
     <th scope="row"><button type="button" className="text-link student-roster-link" disabled={busy} aria-haspopup="dialog" aria-label={t("{0}님의 수강생 정보 보기",{0:student.nickname})} onClick={()=>onStudent(student.nickname)}>{student.nickname}</button></th>
     <td><button type="button" className="comment-count-link" aria-haspopup="dialog" aria-label={t("{0}님의 프로젝트 {1}개 보기",{0:student.nickname,1:student.projects.length})} onClick={()=>onProjects(student.nickname)}>{student.projects.length}</button></td>
     <td><button type="button" className="comment-count-link" aria-haspopup="dialog" aria-label={t("{0}님의 피드백 {1}개 보기",{0:student.nickname,1:student.feedbackCount})} onClick={()=>onFeedback(student.nickname)}>{student.feedbackCount}</button></td>
     <td><div className="participation-reasons">
      {student.missingProject&&<span className="badge">{t("프로젝트 미등록")}</span>}
      {student.belowAverage&&<span className="badge">{t("피드백 평균 미만")}</span>}
     </div></td>
    </tr>)}</tbody>
   </table>
  </div> : <p className="muted">{t("현재 참여격려대상이 없습니다.")}</p>}
 </section>;
}

export function CommentReport({rows,onOpen,helpful=false,hasRoster}:{rows:{nickname:string;count:number}[];onOpen:(nickname:string)=>void;helpful?:boolean;hasRoster:boolean}){
 const {t}=useI18n();
 const titleId=helpful?'helpful-ranking-title':'comment-report-all';
 return <section className="admin-section comment-report comment-report-all" aria-labelledby={titleId}>
  <h2 id={titleId}>{t(helpful?'도움됐어요 받은 순위':'댓글 현황')}</h2>
  <p className="muted small">{hasRoster
    ? t(helpful?'작성자와 반응을 남긴 사람 모두 공식 명단과 일치하는 활성 계정일 때만 집계해요.':'공식 명단과 일치하는 활성 계정의 공개 피드백만 세어요. 답글과 주인장 메모는 제외해요.')
    : t(helpful?'강의의 활성 계정이 공개 피드백에 남긴 반응을 집계해요.':'강의의 활성 계정이 남긴 공개 피드백만 세어요. 답글과 주인장 메모는 제외해요.')}</p>
  {rows.length ? <div className="comment-report-scroll" tabIndex={0} role="region" aria-labelledby={titleId}>
   <table aria-labelledby={titleId}>
    <thead><tr><th scope="col">{t("닉네임")}</th><th scope="col">{t(helpful?'‘도움됐어요’ 받은 수':'남긴 피드백 수')}</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.nickname}>
     <th scope="row">{row.nickname}</th>
     <td><button type="button" className="comment-count-link" aria-haspopup="dialog"
       aria-label={helpful?t('{0}님이 받은 도움됐어요 {1}개 · 작성 피드백 보기',{0:row.nickname,1:row.count}):t('{0}님의 피드백 {1}개 보기',{0:row.nickname,1:row.count})}
       onClick={()=>onOpen(row.nickname)}>{row.count}</button></td>
    </tr>)}</tbody>
   </table>
  </div> : <p className="muted">{t(helpful?'아직 도움됐어요 반응이 없어요.':'집계할 수강생이 없어요.')}</p>}
 </section>;
}

export function FeedbackExamples({example,onRefresh,onUse}:{example:FeedbackExample;onRefresh:()=>void;onUse:()=>void}){ const {t,language,date:shortDate}=useI18n();example=localizeExample(example,language);return <section className="feedback-examples" aria-label={t("피드백 작성 예시")}><div className="section-heading"><strong><Lightbulb size={16}/>{t(example.tag)}  {t("작성 힌트")}</strong><button type="button" className="quiet-button" onClick={onRefresh}><RefreshCw size={14}/>{t("다른 예시")}</button></div><p className="form-helper">{example.tip}  {t("· 유형별 100개 중 무작위로 보여드려요.")}</p><article><strong>{t("예를 들어,")} {example.context}</strong><p>{example.content}</p></article><button type="button" className="button compact" onClick={onUse}>{t("이 관점의 문장 틀 붙이기")}</button><p className="form-helper">{t("위 글은 다른 프로젝트의 참고 예시예요. 입력창의 [대괄호]를 지금 읽은 프로젝트에 맞게 고쳐주세요. 작성한 본문은 자동으로 덮어쓰지 않습니다.")}</p></section>;}
export function SupportForm({busy,act}:{busy:boolean;act:Action}){ const {t,language,date:shortDate}=useI18n();
 const [category,setCategory]=useState('suggestion'),[content,setContent]=useState(''),[sent,setSent]=useState(false),requestId=useRef(crypto.randomUUID());
 return <section className="settings-page"><div className="page-heading"><h1>{t("제안 / 버그 신고")}</h1><p>{t("서비스를 함께 다듬어 주세요. 다른 학생에게는 공개되지 않아요.")}</p></div><form className="project-form settings-card support-form" onSubmit={async e=>{e.preventDefault();const r=await act('support',{category,content,requestId:requestId.current});if(r){setSent(true);setContent('');requestId.current=crypto.randomUUID();}}}><label>{t("접수 종류")}<select value={category} onChange={e=>setCategory(e.target.value)}><option value="suggestion">{t("서비스 제안")}</option><option value="bug">{t("버그 신고")}</option></select></label><label>{category==='bug'?t("어디에서 어떤 문제가 생겼나요?"):t("어떤 점이 바뀌면 좋을까요?")}<textarea name="support-content" value={content} onChange={e=>{setContent(e.target.value);setSent(false);}} minLength={10} maxLength={3000} required rows={7} placeholder={category==='bug'?t("예: 모바일에서 v1 탭을 누르면 내용이 바뀌지 않아요. 크롬에서 3번 확인했습니다. 예상한 동작은…"):t("예: 내가 쓴 피드백에 주인장이 답하면 내 활동에서 바로 눈에 띄게 표시되면 좋겠어요. 이유는…")}/></label><p className="form-helper">{t("담당 교수만 내용과 작성 계정을 확인합니다. 비밀번호·인증코드·불필요한 개인정보는 적지 마세요.")}</p>{sent&&<p role="status">{t("접수했습니다. 퍼실리테이터 메뉴와 교수님 메일로 전달합니다.")}</p>}<button className="button primary" disabled={busy||content.trim().length<10}>{t("담당 교수에게 접수하기")}</button></form></section>;
}
