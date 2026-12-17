'use client';

import {useRef, useState} from 'react';
import type {RosterAction} from './official-roster';
import {useI18n} from './i18n';

type Identity = {email:string; studentNumber:string|null; original?:string};

export function ProjectAuthor({projectId, feedbackId, label, act}: {
  projectId:string; feedbackId?:string; label:string; act:RosterAction;
}) {
  const {t}=useI18n();
  const sequence=useRef(0);
  const [identity,setIdentity]=useState<Identity|null>(null);
  const [error,setError]=useState('');
  const [open,setOpen]=useState(false);
  async function toggle(show:boolean) {
    const request=++sequence.current;
    setOpen(show);
    setIdentity(null);
    setError('');
    if(!show)return;
    const result=await act('project-author',{projectId,feedbackId},false,message=>{
      if(request===sequence.current)setError(message);
    });
    if(request===sequence.current&&result)setIdentity(result);
  }
  return <details className="admin-original" onToggle={e=>void toggle(e.currentTarget.open)}>
    <summary>{t(label)}</summary>
    {open && (identity ? <>
      <p>{identity.email}</p>
      <p>{t("학번:")} {identity.studentNumber||t("최초 등록 대기")}</p>
      {identity.original&&<p>{identity.original}</p>}
    </> : error ? <div role="alert">
      <p>{t(error)}</p>
      <button type="button" className="text-link" onClick={()=>void toggle(true)}>{t("다시 시도")}</button>
    </div> : <p role="status">{t('작성 계정을 확인하고 있어요.')}</p>)}
  </details>;
}
