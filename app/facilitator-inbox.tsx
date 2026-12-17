'use client';

import { Fragment, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Inbox } from 'lucide-react';
import type {
  FacilitatorInboxDetail, FacilitatorInboxKind, FacilitatorInboxPage, FacilitatorInboxRow, Project,
} from '../lib/types';
import { useI18n } from './i18n';
import { CorrectionReviewRow, type RosterAction } from './official-roster';

const kindNames: Record<FacilitatorInboxKind, string> = {
  suggestion: '서비스 제안', bug: '버그 신고', report: '콘텐츠 신고', correction: '학번 정정 요청',
};
const statusNames: Record<FacilitatorInboxRow['status'], string> = {
  pending: '검토 대기', resolved: '처리 완료', approved: '승인', rejected: '반려',
};
const rowId = ({kind,id}: FacilitatorInboxRow) => (kind==='bug'||kind==='suggestion'?'support':kind)+'-'+id;
type InboxAnchor = { anchorKind: 'report' | 'support'; anchorId: string };

export function FacilitatorInbox({courseId,busy,act,onProject,onStudent}:{
  courseId:string;busy:boolean;act:RosterAction;onProject:(project:Pick<Project,'id'>)=>void;onStudent:(nickname:string)=>void;
}) {
  const {t,date}=useI18n();
  const section=useRef<HTMLElement>(null);
  const listSequence=useRef(0);
  const detailSequence=useRef(0);
  const anchor=useRef<string|null>(null);
  const [page,setPage]=useState<FacilitatorInboxPage|null>(null);
  const [loading,setLoading]=useState(true);
  const [failure,setFailure]=useState('');
  const [opened,setOpened]=useState<string|null>(null);
  const [detail,setDetail]=useState<FacilitatorInboxDetail|null>(null);
  const [detailError,setDetailError]=useState('');
  const [detailLoading,setDetailLoading]=useState(false);

  function closeDetail() {
    detailSequence.current++;
    setOpened(null);
    setDetail(null);
    setDetailError('');
    setDetailLoading(false);
  }

  async function loadPage(index:number,find?:InboxAnchor) {
    const current=++listSequence.current;
    closeDetail();
    setLoading(true);
    setFailure('');
    try {
      const onError=(message:string)=>{if(current===listSequence.current)setFailure(message);};
      let result:FacilitatorInboxPage|null=await act('facilitator-inbox',{courseId,page:index,...find},false,onError);
      if(current!==listSequence.current||!result)return;
      if(!result.rows.length&&result.page>0&&!find) {
        result=await act('facilitator-inbox',{courseId,page:result.page-1},false,onError);
      }
      if(current===listSequence.current&&result)setPage(result);
    } finally {
      if(current===listSequence.current)setLoading(false);
    }
  }

  const loadInitial=useEffectEvent(()=>{
    const hash=window.location.hash;
    const match=/^#(report|support)-([A-Za-z0-9_-]{1,100})$/.exec(hash);
    anchor.current=match||hash==='#facilitator-inbox'?hash.slice(1):null;
    void loadPage(0,match?{anchorKind:match[1] as InboxAnchor['anchorKind'],anchorId:match[2]}:undefined);
  });
  useEffect(()=>{
    loadInitial();
    return ()=>{listSequence.current++;detailSequence.current++;};
  },[courseId]);
  useEffect(()=>{
    if(!page||!anchor.current)return;
    const element=document.getElementById(anchor.current)??section.current;
    anchor.current=null;
    element?.scrollIntoView({block:'start'});
  },[page]);

  async function showDetail(row:FacilitatorInboxRow) {
    const current=++detailSequence.current;
    setOpened(rowId(row));
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const result=await act('facilitator-inbox-detail',{courseId,kind:row.kind,itemId:row.id},false,
        message=>{if(current===detailSequence.current)setDetailError(message);});
      if(current===detailSequence.current&&result)setDetail(result);
    } finally {
      if(current===detailSequence.current)setDetailLoading(false);
    }
  }

  return <section id="facilitator-inbox" ref={section} className="admin-section facilitator-inbox" aria-labelledby="facilitator-inbox-title">
    <h2 id="facilitator-inbox-title"><Inbox size={20} aria-hidden="true"/>{t('접수·검토')}</h2>
    {loading&&<p role="status">{t('접수 목록을 불러오는 중입니다.')}</p>}
    {failure&&<div>
      <p className="form-error" role="alert">{t(failure)}</p>
      <button type="button" className="button compact" disabled={busy||loading} onClick={()=>void loadPage(page?.page??0)}>{t('다시 시도')}</button>
    </div>}
    {page?.rows.length ? <>
      <table aria-labelledby="facilitator-inbox-title" aria-busy={loading}>
        <thead><tr><th scope="col">{t('접수 종류')}</th><th scope="col">{t('상태')}</th><th scope="col">{t('접수 일시')}</th>
          <th scope="col">{t('닉네임')}</th><th scope="col">{t('상세')}</th></tr></thead>
        <tbody>{page.rows.map(row=>{
          const id=rowId(row);
          const expanded=opened===id;
          const detailId=id+'-detail';
          return <Fragment key={id}>
            <tr id={id}>
              <th scope="row">{t(kindNames[row.kind])}</th>
              <td><span className={'badge'+(row.status==='pending'?' orange':'')}>{t(statusNames[row.status])}</span></td>
              <td><time dateTime={new Date(row.createdAt).toISOString()}>{date(row.createdAt)}</time></td>
              <td>{row.nickname??'—'}</td>
              <td><button type="button" className="button compact" disabled={!expanded&&(busy||loading)} aria-expanded={expanded}
                aria-controls={expanded?detailId:undefined}
                onClick={()=>expanded?closeDetail():void showDetail(row)}>{t(expanded?'접기':'보기')}</button></td>
            </tr>
            {expanded&&<tr className="facilitator-inbox-detail-row"><td colSpan={5}><div id={detailId} className="facilitator-inbox-detail">
              {detailLoading&&<p role="status">{t('접수 상세를 불러오는 중입니다.')}</p>}
              {detailError&&<>
                <p className="form-error" role="alert">{t(detailError)}</p>
                <button type="button" className="button compact" disabled={busy} onClick={()=>void showDetail(row)}>{t('다시 시도')}</button>
              </>}
              {detail&&<InboxDetail detail={detail} courseId={courseId} busy={busy} act={act} onProject={onProject} onStudent={onStudent}
                onReviewed={()=>{void loadPage(page.page);}}/>}
            </div></td></tr>}
          </Fragment>;
        })}</tbody>
      </table>
      {(page.page>0||page.hasMore)&&<nav className="facilitator-inbox-pagination" aria-label={t('접수 목록 페이지 이동')}>
        <button type="button" className="button compact" disabled={busy||loading||page.page===0}
          onClick={()=>void loadPage(page.page-1)}>{t('이전 페이지')}</button>
        <span>{t('{0} 페이지',{0:page.page+1})}</span>
        <button type="button" className="button compact" disabled={busy||loading||!page.hasMore}
          onClick={()=>void loadPage(page.page+1)}>{t('다음 페이지')}</button>
      </nav>}
    </> : page&&!loading&&<p className="muted">{t('아직 접수된 항목이 없습니다.')}</p>}
  </section>;
}

function InboxDetail({detail,courseId,busy,act,onProject,onStudent,onReviewed}:{
  detail:FacilitatorInboxDetail;courseId:string;busy:boolean;act:RosterAction;onProject:(project:Pick<Project,'id'>)=>void;
  onStudent:(nickname:string)=>void;onReviewed:()=>void;
}) {
  const {t}=useI18n();
  const running=useRef(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const disabled=busy||pending;

  async function mutate(action:string,body:Record<string,unknown>) {
    if(disabled||running.current)return;
    running.current=true;
    setPending(true);
    setError('');
    try {
      const result=await act(action,{courseId,...body},true,setError);
      if(result)onReviewed();
    } finally {
      running.current=false;
      setPending(false);
    }
  }

  if(detail.kind==='correction')return <CorrectionReviewRow correction={detail.correction} courseId={courseId} busy={busy} act={act}
    onStudent={onStudent} onReviewed={onReviewed}/>;
  if(detail.kind==='report'){
    const {report}=detail;
    return <>
      <h3>{report.snapshot?.title||t('신고된 콘텐츠')}</h3>
      <p className="inbox-message"><strong>{t('신고 사유')}</strong><br/>{report.reason}</p>
      <details className="report-original"><summary>{t('접수 시점 원문 확인 · 교수 전용')}</summary>
        <p className="inbox-message">{report.snapshot?.content||t('이전 버전 신고입니다. 대상 프로젝트에서 확인해 주세요.')}</p>
      </details>
      <details><summary>{t('신고자 확인 · 교수 전용')}</summary><p className="inbox-message">{report.reporter_email||'—'}</p></details>
      <div className="button-row">
        {report.project_id&&<button type="button" className="button compact" onClick={()=>onProject({id:report.project_id!})}>{t('대상 프로젝트 보기')}</button>}
        {report.status==='open'&&<>
          <button type="button" className="button compact primary" disabled={disabled}
            onClick={()=>void mutate('resolve-report',{reportId:report.id,disposition:'restore'})}>{t('복구 후 처리 완료')}</button>
          <button type="button" className="button compact" disabled={disabled}
            onClick={()=>void mutate('resolve-report',{reportId:report.id,disposition:'keep'})}>{t('블라인드 유지 후 완료')}</button>
        </>}
      </div>
      {report.status!=='open'&&report.resolution&&<p className="muted">{t(report.resolution==='restore'?'복구 완료':'블라인드 유지 · 완료')}</p>}
      {error&&<p className="form-error" role="alert">{t(error)}</p>}
    </>;
  }
  const {support}=detail;
  return <>
    <p className="inbox-message">{support.content}</p>
    <SupportIdentity courseId={courseId} supportId={support.id} busy={disabled} act={act}/>
    <div className="button-row">
      <button type="button" className="button compact" disabled={disabled}
        onClick={()=>void mutate('resolve-support',{supportId:support.id,status:support.status==='open'?'resolved':'open'})}>
        {t(support.status==='open'?'처리 완료':'다시 열기')}
      </button>
    </div>
    {error&&<p className="form-error" role="alert">{t(error)}</p>}
  </>;
}

function SupportIdentity({courseId,supportId,busy,act}:{
  courseId:string;supportId:string;busy:boolean;act:RosterAction;
}) {
  const {t}=useI18n();
  const [identity,setIdentity]=useState<{email:string;student_number:string|null}|null>(null);
  const [error,setError]=useState('');
  async function toggle() {
    if(identity){setIdentity(null);return;}
    setError('');
    const result=await act('support-identity',{courseId,supportId},false,setError);
    if(result)setIdentity(result);
  }
  return <div>
    <button type="button" className="quiet-button" disabled={busy} aria-expanded={Boolean(identity)} onClick={()=>void toggle()}>
      {t(identity?'작성 계정 접기':'작성 계정 확인 · 교수 전용')}
    </button>
    {identity&&<p className="inbox-message">{identity.email} {' '}{t('· 학번')} {identity.student_number||t('미등록')}</p>}
    {error&&<p className="form-error" role="alert">{t(error)}</p>}
  </div>;
}
