'use client';
import {useI18n,LanguageSwitcher} from './i18n';
import {useEffect,useEffectEvent,useId,useRef,useState,type FormEvent} from 'react';
import {Check,Mail,Plus,ShieldCheck} from 'lucide-react';
import type {RosterAction} from './official-roster';
import type {CourseMeeting,StudentNumberCorrection} from '../lib/types';
import {isCourseTimeRange,TERMS,WEEKDAYS} from '../lib/course-schedule.mjs';
import './course-form.css';

export function StudentNumberForm({initial='',busy,onSave,onboarding=false,mailEnabled=true,mailMode='preview'}:{initial?:string;busy:boolean;onSave:(number:string,mailEnabled?:boolean)=>void;onboarding?:boolean;mailEnabled?:boolean;mailMode?:string}){ const {t,language,date:shortDate}=useI18n();
  const [number,setNumber]=useState(initial),[mail,setMail]=useState(mailEnabled);
  const submit=(e:FormEvent)=>{e.preventDefault();onSave(number,onboarding?mail:undefined);};
  return <form className="identity-form" onSubmit={submit}><label>{t("학번")}<input name="student-number" inputMode="numeric" autoComplete="off" value={number} onChange={e=>setNumber(e.target.value)} pattern="[0-9]{6,20}" minLength={6} maxLength={20} required placeholder={t("예: 990000123")} aria-describedby="student-number-help"/></label><p id="student-number-help" className="form-helper">{t("숫자 6~20자리로 입력하세요. 앞자리 0은 보존됩니다. 학번은 본인과 이 강의의 담당 교수만 볼 수 있어요. 현재는 명단 대조를 통한 본인 인증 기능은 제공하지 않습니다.")}</p>{onboarding&&<><label className="checkbox-row"><input type="checkbox" checked={mail} onChange={e=>setMail(e.target.checked)}/><span><Mail size={15}/>{t("새 피드백 본문과 답변 링크를 메일로 받기")}</span></label><p className="form-helper">{t("기본으로 켜져 있으며 언제든 설정에서 끌 수 있어요.")} {mailMode==='smtp'?t("새 피드백은 약 1분 단위로 묶어 로그인한 이메일로 알립니다."):t("현재 메일 발송 연결을 준비 중이며, 피드백은 사이트에서 확인할 수 있어요.")}</p></>}<button className="button primary" disabled={busy||!/^\d{6,20}$/.test(number)}><Check size={17}/>{onboarding?t("등록하고 작업실 시작하기"):t("학번 저장")}</button></form>;
}

export function StudentNumberCorrectionForm({courseId,courseName,studentNumber,busy,act}:{
  courseId:string;courseName:string;studentNumber:string;busy:boolean;act:RosterAction;
}) {
  const {t,date}=useI18n();
  const formId=useId();
  const sequence=useRef(0);
  const saving=useRef(false);
  const [request,setRequest]=useState<StudentNumberCorrection|null>(null);
  const [loading,setLoading]=useState(true);
  const [loadError,setLoadError]=useState('');
  const [submitError,setSubmitError]=useState('');
  const [editing,setEditing]=useState(false);
  const [submitting,setSubmitting]=useState(false);
  const [number,setNumber]=useState('');
  const [reason,setReason]=useState('');

  async function load() {
    const current=++sequence.current;
    setLoadError('');
    setLoading(true);
    try {
      const result=await act('my-student-number-correction',{courseId},false,
        message=>{if(current===sequence.current)setLoadError(message);});
      if(result&&current===sequence.current)setRequest(result.request);
    } finally {
      if(current===sequence.current)setLoading(false);
    }
  }
  const loadRequest=useEffectEvent(()=>{void load();});
  useEffect(()=>{
    loadRequest();
    return ()=>{sequence.current++;};
  },[courseId]);

  const pending=request?.status==='pending';
  const trimmedReason=reason.trim();
  const valid=/^\d{6,20}$/.test(number)&&number!==studentNumber&&trimmedReason.length>0&&trimmedReason.length<=500;
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!valid||pending||busy||saving.current)return;
    saving.current=true;
    setSubmitting(true);
    setSubmitError('');
    const current=sequence.current;
    try {
      const result=await act('request-student-number-correction',{courseId,requestedNumber:number,reason:trimmedReason},false,
        message=>{if(current===sequence.current)setSubmitError(message);});
      if(!result||current!==sequence.current)return;
      setEditing(false);
      setNumber('');
      setReason('');
      if(result.request)setRequest(result.request);
      else {
        setSubmitting(false);
        await load();
      }
    } finally {
      saving.current=false;
      if(current===sequence.current)setSubmitting(false);
    }
  }

  return <div className="identity-form student-number-correction">
    <label>{t('현재 등록된 학번')}<input name="registered-student-number" value={studentNumber} readOnly/></label>
    <p className="form-helper">{t('{0} 담당 교수에게 정정을 요청합니다. 승인되면 계정에 등록된 학번이 바뀝니다.',{0:courseName})}</p>
    {loading&&<p role="status">{t('학번 정정 요청을 확인하는 중입니다.')}</p>}
    {loadError&&<div><p className="form-error" role="alert">{t(loadError)}</p>
      <button type="button" className="button compact" disabled={busy} onClick={()=>void load()}>{t('다시 시도')}</button></div>}
    {request&&<div className="inline-note student-number-correction-status">
      <p role="status">
        {t(request.status==='pending'?'학번 정정 검토 중':request.status==='approved'?'학번 정정 승인':'학번 정정 반려')}
        {' · '}{t('신청 학번 {0}',{0:request.requestedNumber})}{' · '}{date(request.requestedAt)}
      </p>
      <dl className="student-number-correction-summary">
        <dt>{t('정정 사유')}</dt>
        <dd className="student-number-correction-reason">{request.reason||t('기록된 정정 사유가 없습니다.')}</dd>
      </dl>
    </div>}
    {!editing&&!pending&&!loading&&!loadError&&<button type="button" className="button compact" disabled={busy}
      onClick={()=>{setSubmitError('');setEditing(true);}}>{t('학번 정정 요청')}</button>}
    {editing&&!pending&&<form className="identity-form student-number-correction-form" onSubmit={submit}>
      <label>{t('정정할 학번')}
        <input name="requested-student-number" inputMode="numeric" autoComplete="off" value={number} onChange={event=>setNumber(event.target.value)}
          pattern="[0-9]{6,20}" minLength={6} maxLength={20} required disabled={submitting}
          aria-describedby={formId+'-help'+(submitError?' '+formId+'-error':'')}/>
      </label>
      <p id={formId+'-help'} className="form-helper">{t('새 학번을 숫자 6~20자리로 입력하세요. 앞자리 0은 보존됩니다.')}</p>
      {number===studentNumber&&<p className="form-helper">{t('현재 등록된 학번과 다른 학번을 입력해 주세요.')}</p>}
      <label className="student-number-correction-reason-field">{t('정정 사유')}
        <textarea name="student-number-correction-reason" value={reason} onChange={event=>setReason(event.target.value)}
          rows={3} maxLength={500} required disabled={submitting} aria-invalid={reason.length>0&&!trimmedReason}
          aria-describedby={formId+'-reason-help'+(submitError?' '+formId+'-error':'')}/>
      </label>
      <p id={formId+'-reason-help'} className="form-helper">{t('학번 정정이 필요한 이유를 500자 이내로 적어 주세요.')}</p>
      {submitError&&<p id={formId+'-error'} className="form-error" role="alert">{t(submitError)}</p>}
      <div className="button-row">
        <button className="button primary" type="submit" disabled={!valid||busy||submitting}>{t('정정 요청 보내기')}</button>
        <button className="button" type="button" disabled={submitting} onClick={()=>{setEditing(false);setNumber('');setReason('');}}>{t('취소')}</button>
      </div>
    </form>}
  </div>;
}

type NewCourse = {
  name:string;
  academicYear:number;
  termCode:string;
  meetings:CourseMeeting[];
  rosterRows?:{studentNumber:string;name:string;department:string}[];
};
type MeetingDraft = CourseMeeting & {customTime?:boolean};

export function CourseForm({busy,onCreate}:{busy:boolean;onCreate:(values:NewCourse)=>void|Promise<void>}) {
  const {t}=useI18n();
  const [name,setName]=useState('');
  const [academicYear,setAcademicYear]=useState(()=>new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Seoul'}).format(new Date()));
  const [termCode,setTermCode]=useState('');
  const [schedule,setSchedule]=useState<Partial<Record<string,MeetingDraft>>>({});
  const [scheduleError,setScheduleError]=useState('');
  const [file,setFile]=useState<File|null>(null);
  const [fileError,setFileError]=useState('');
  const [reading,setReading]=useState(false);
  const fileId=useId();
  const scheduleId=useId();
  const termId=useId();
  const fileInput=useRef<HTMLInputElement>(null);
  const disabled=busy||reading;
  const selectedDays=WEEKDAYS.map(([day])=>schedule[day]).filter(meeting=>meeting!==undefined);

  function selectDay(day:string,selected:boolean) {
    setSchedule(current=>{
      if(!selected)return {...current,[day]:undefined};
      const firstDay=WEEKDAYS.find(([key])=>current[key])?.[0];
      const first=firstDay?current[firstDay]:undefined;
      return {...current,[day]:{day,start:first?.start??'',end:first?.end??''}};
    });
    setScheduleError('');
  }
  function changeTime(meeting:CourseMeeting,field:'start'|'end',value:string) {
    setSchedule(current=>{
      const next={...current};
      const firstDay=WEEKDAYS.find(([key])=>current[key])?.[0];
      const firstChanged=meeting.day===firstDay;
      for(const [day] of WEEKDAYS){
        const draft=current[day];
        if(draft&&(day===meeting.day||(firstChanged&&!draft.customTime))){
          next[day]={...draft,[field]:value,customTime:!firstChanged};
        }
      }
      return next;
    });
    setScheduleError('');
  }

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(disabled)return;
    const meetings=selectedDays.map(({day,start,end})=>({day,start,end}));
    if(!meetings.length){setScheduleError('수업 요일을 한 개 이상 선택해 주세요.');return;}
    if(meetings.some(({start,end})=>!isCourseTimeRange(start,end))){
      setScheduleError('각 요일의 종료 시간은 시작 시간보다 늦어야 해요.');return;
    }
    let rosterRows;
    if(file) {
      setReading(true);
      setFileError('');
      try {
        const {readOfficialRosterWorkbook}=await import('../lib/roster-workbook.mjs');
        rosterRows=await readOfficialRosterWorkbook(file);
      } catch(error) {
        setFileError(error instanceof Error?error.message:'엑셀 파일을 다시 선택해 주세요.');
        return;
      } finally {
        setReading(false);
      }
    }
    await onCreate({name,academicYear:Number(academicYear),termCode,meetings,rosterRows});
  }

  return <form className="project-form course-form" onSubmit={submit}>
    <p className="muted">{t("새 강의를 개설하면 담당 교수로 등록되고, 학생들이 사용할 초대코드가 자동으로 만들어집니다.")}</p>
    <label>{t("강의명")}<input name="course-name" value={name} onChange={e=>setName(e.target.value)} maxLength={100} disabled={disabled} required placeholder={t("예: 아이디어 설계 실습")}/></label>
    <div className="course-term-fields">
      <label>{t("학년도")}<input name="course-year" inputMode="numeric" pattern="[1-9][0-9]{3}" value={academicYear} onChange={e=>setAcademicYear(e.target.value)} maxLength={4} disabled={disabled} required/></label>
      <div>
        <label htmlFor={termId}>{t("학기")}</label>
        <select id={termId} name="course-term" value={termCode} onChange={e=>setTermCode(e.target.value)} disabled={disabled} required>
          <option value="" disabled>{t("학기를 선택해 주세요.")}</option>
          {TERMS.map(([code,label])=><option value={code} key={code}>{t(label)}</option>)}
        </select>
      </div>
    </div>
    <fieldset className="course-weekdays" disabled={disabled} aria-describedby={`${scheduleId}-help${scheduleError?` ${scheduleId}-error`:''}`}>
      <legend>{t("수업 요일")}</legend>
      <p className="form-helper" id={`${scheduleId}-help`}>{t("요일을 여러 개 선택할 수 있어요.")}</p>
      <div className="course-weekday-options">{WEEKDAYS.map(([day,label])=><label key={day}>
        <input type="checkbox" name="course-days" value={day} checked={Boolean(schedule[day])} onChange={e=>selectDay(day,e.target.checked)}/>
        {t(label)}
      </label>)}</div>
    </fieldset>
    {selectedDays.length>0&&<div className="course-times">
      <p className="form-helper">{t("첫 요일의 시간이 다른 요일에도 채워져요. 요일별로 시간을 바꿀 수 있어요.")}</p>
      {WEEKDAYS.map(([day,label])=>{
        const meeting=schedule[day];
        return meeting&&<fieldset key={day} disabled={disabled}>
          <legend>{t(label)}</legend>
          <div className="course-time-fields">
            <label>{t("시작 시간")}<input name={`course-${day}-start`} type="time" required value={meeting.start} onChange={e=>changeTime(meeting,'start',e.target.value)}/></label>
            <label>{t("종료 시간")}<input name={`course-${day}-end`} type="time" required value={meeting.end} onChange={e=>changeTime(meeting,'end',e.target.value)}/></label>
          </div>
        </fieldset>;
      })}
    </div>}
    {scheduleError&&<p id={`${scheduleId}-error`} className="form-error" role="alert">{t(scheduleError)}</p>}
    <label htmlFor={fileId}>{t("공식 수강생 명단 (.xlsx, 선택)")}<input ref={fileInput} id={fileId} name="course-roster" type="file" accept=".xlsx"
      disabled={disabled} aria-invalid={Boolean(fileError)} aria-describedby={`${fileId}-help${fileError?` ${fileId}-error`:''}`}
      onChange={event=>{setFile(event.target.files?.[0]??null);setFileError('');}}/></label>
    <p id={`${fileId}-help`} className="form-helper">{t("첫 번째 시트에 학번·성명·학과 열이 있는 1MB 이하 파일을 선택하세요.")}</p>
    {file&&<button type="button" className="button compact" disabled={disabled} onClick={()=>{if(fileInput.current)fileInput.current.value='';setFile(null);setFileError('');}}>{t("선택한 명단 비우기")}</button>}
    {fileError&&<p id={`${fileId}-error`} className="form-error" role="alert">{t(fileError)}</p>}
    {reading&&<p role="status">{t("명단을 읽는 중입니다.")}</p>}
    <p className="form-helper"><ShieldCheck size={15}/>{t("강의 관리·신고 원문·학번 확인은 이 강의를 개설한 담당 교수에게만 허용됩니다.")}</p>
    <button className="button primary full" disabled={disabled}><Plus size={17}/>{t("강의 개설하기")}</button>
  </form>;
}
