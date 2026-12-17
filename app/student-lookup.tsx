'use client';

import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Search} from 'lucide-react';
import {useI18n} from './i18n';
import {accountStatusLabels,type RosterAction} from './official-roster';

type LookupResult={
  rows:{studentNumber:string|null;name:string|null;nickname:string|null;status:string|null;
    source:'linked'|'roster-only'|'account-only'}[];
  truncated:boolean;
};
type LookupProps={courseId:string;busy:boolean;act:RosterAction;onStudent:(nickname:string)=>void};

const sourceLabels={linked:'계정 연결됨','roster-only':'공식 명단에만 있음','account-only':'사이트 계정만 있음'};

export function StudentLookup(props:LookupProps){
  const {t}=useI18n();
  const [open,setOpen]=useState(false);
  return <details className="admin-section student-lookup" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{t('학생 검색 · 교수 전용')}</summary>
    {open&&<StudentLookupForm {...props}/>}
  </details>;
}

function StudentLookupForm({courseId,busy,act,onStudent}:LookupProps){
  const {t}=useI18n();
  const inputId=useId();
  const sequence=useRef(0);
  const [query,setQuery]=useState('');
  const [result,setResult]=useState<LookupResult|null>(null);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>()=>{sequence.current++;},[]);

  async function search(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!query.trim()||pending||busy)return;
    const request=++sequence.current;
    setResult(null);
    setError('');
    setPending(true);
    try{
      const found=await act('student-lookup',{courseId,query},false,message=>{
        if(request===sequence.current)setError(message);
      });
      if(found&&request===sequence.current)setResult(found);
    }finally{
      if(request===sequence.current)setPending(false);
    }
  }

  return <>
    <form className="student-lookup-form" role="search" onSubmit={search}>
      <label htmlFor={inputId}>{t('학번, 성명 또는 이메일')}</label>
      <input id={inputId} type="search" autoComplete="off" spellCheck={false} maxLength={254} value={query}
        onChange={event=>{setQuery(event.target.value);setResult(null);setError('');}} disabled={pending}/>
      <button className="button compact" type="submit" disabled={pending||busy||!query.trim()}>
        <Search size={15} aria-hidden="true"/>{t('검색')}
      </button>
    </form>
    {pending&&<p className="muted" role="status">{t('학생을 찾는 중입니다.')}</p>}
    {error&&<p className="form-error" role="alert">{t(error)}</p>}
    {result?.rows.length===0&&<p className="muted" role="status">{t('해당 강의에서 학생을 찾지 못했어요.')}</p>}
    {result&&result.rows.length>0&&<ul className="student-lookup-results">{result.rows.map(row=>{
      const {nickname}=row;
      return <li key={JSON.stringify([row.source,row.studentNumber,nickname])} className="student-lookup-result">
        {row.name&&<strong>{row.name}</strong>}
        {row.studentNumber&&<span className="muted">{t('학번')} {row.studentNumber}</span>}
        <span className="badge">{t(sourceLabels[row.source])}</span>
        {row.status&&<span className="badge">{t(accountStatusLabels[row.status]??'계정 상태 확인 필요')}</span>}
        {nickname&&<button type="button" className="text-link" aria-haspopup="dialog"
          aria-label={t('{0}님의 수강생 정보 보기',{0:nickname})} onClick={()=>onStudent(nickname)}>{nickname}</button>}
      </li>;
    })}</ul>}
    {result?.truncated&&<p className="muted" role="status">{t('검색 결과가 많아요. 학번이나 이메일로 범위를 좁혀 주세요.')}</p>}
  </>;
}
