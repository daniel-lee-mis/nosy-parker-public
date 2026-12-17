'use client';
import {useI18n,LanguageSwitcher,type Language} from './i18n';

import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { ArrowUpRight, ArrowLeft, BookOpen, Check, ChevronDown, CircleHelp, Dice5, ExternalLink, Eye, Flag, Heart, Lightbulb, Link2, LoaderCircle, LogOut, Mail, MessageCircle, Plus, RefreshCw, Search, Settings, ShieldCheck, Sparkles, Sprout, Target, Users, Wrench, X } from 'lucide-react';
import Link from 'next/link';
import {StudentNumberForm,StudentNumberCorrectionForm,CourseForm} from './enrollment';
import {StudentIdentityPanel,CourseActivitySummary,StudentActivityReport,ParticipationReport,CommentReport,FeedbackExamples,SupportForm} from './moderation';
import {FacilitatorInbox} from './facilitator-inbox';
import {StudentLookup} from './student-lookup';
import {ProjectAuthor} from './project-author';
import {FacilitatorMail} from './facilitator-mail';
import { OfficialIssues, ReminderPreviewPanel, RosterWorkbookActions } from './official-roster';
import {localizeExample} from '../lib/localized-examples.mjs';
import {EXAMPLE_BANK,randomExample,isUneditedStarter} from '../lib/feedback-examples.mjs';
import {isLinkableFeedback,openDraft,restoreProjectDraft} from '../lib/draft-session.mjs';
import {courseDetailParts} from '../lib/course-schedule.mjs';
import {courseHue} from '../lib/course-theme.mjs';
import type { AuthorFeedbackEntry, Detail, Feedback, Project, Role, Snapshot, StudentActivity, Version } from '../lib/types';

type Action = (action: string, data?: Record<string, any>, refresh?: boolean, onError?: (message: string) => void) => Promise<any>;
type ModalState = { kind: string; [key: string]: any } | null;
const scrollToFeedback = (id:string) => document.getElementById(id)?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
const roleIcon = (id?: string | null) => id === 'user' ? <Users size={17} /> : id === 'detective' ? <Search size={17} /> : id === 'coach' ? <Wrench size={17} /> : <Link2 size={17} />;
const storage = {
  get: (key: string) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
  set: (key: string, value: any) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private browsing / full disk */ } },
  remove: (key: string) => { try { localStorage.removeItem(key); } catch {} },
  clearDrafts: () => { try { Object.keys(localStorage).filter(k => k.startsWith('cham:draft:')).forEach(k => localStorage.removeItem(k)); } catch {} }
};

function Mark() { const {t,language,date:shortDate}=useI18n(); return <span className="brand-mark" aria-hidden="true"><span /><span /></span>; }
function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) { const {t,language,date:shortDate}=useI18n(); return <div className="empty">{icon || <MessageCircle />}<h3>{title}</h3>{children && <div>{children}</div>}</div>; }
function Badge({ children, color = '' }: { children: ReactNode; color?: string }) { const {t,language,date:shortDate}=useI18n(); return <span className={`badge ${color}`}>{children}</span>; }

export default function Workspace({serviceVersion}:{serviceVersion:string}) { const {t,language,date:shortDate,hasPreference,setLanguage}=useI18n();
  const languageAccount=useRef<string|null>(null);
  const [data, setData] = useState<Snapshot | null>(null), [loading, setLoading] = useState(true), [loadError, setLoadError] = useState('');
  const [view, setView] = useState('board'), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const [returnTo,setReturnTo]=useState('/');
  const [unreviewedOnly,setUnreviewedOnly]=useState(false);
  const [modal, setModal] = useState<ModalState>(null), [sort, setSort] = useState('new'), [query, setQuery] = useState(''), [sosOnly, setSosOnly] = useState(false), [mission, setMission] = useState<{user:string;project:string;role:string}|null>(null);
  const current = useRef<Snapshot | null>(null), requestSequence = useRef(0), drawSequence = useRef(0);
  const load = useCallback(async (mode: 'navigate' | 'refresh' = 'navigate') => {
    const sequence = ++requestSequence.current;
    setLoading(true); setLoadError('');
    if(new URL(window.location.href).searchParams.has('auth_error'))setError('Google 로그인을 완료하지 못했어요. 다시 로그인해 주세요.');
    const url = new URL(window.location.href), params = new URLSearchParams();
    setReturnTo(`${url.pathname}${url.search}${url.hash}`);
    for (const key of ['course','project','version','history']) if (url.searchParams.has(key)) params.set(key, url.searchParams.get(key)!);
    if (!params.has('project') && (url.searchParams.get('view') || 'board')==='board') {
      params.set('commentReport','1');
      params.set('courseActivity','1');
    }
    if (url.searchParams.get('view')==='activity') params.set('activityReactions','1');
    if (url.searchParams.get('view')==='admin') params.set('studentActivity','1');
    try {
      const response = await fetch(`/api/workspace?${params}`, { cache: 'no-store' }), result = await response.json();
      if (!response.ok) throw new Error(result.error || '화면을 불러오지 못했어요.');
      if (sequence !== requestSequence.current) return false;
      current.current = result; setData(result); setView(url.searchParams.has('project') ? 'project' : url.searchParams.get('view') || 'board');
      if (mode === 'navigate' && url.hash) setTimeout(() => {
        if (requestSequence.current !== sequence || window.location.href !== url.href) return;
        const target = document.getElementById(url.hash.slice(1));
        if (target?.matches('#project-feedback,.feedback-thread,.reply')) {
          target.tabIndex=-1;
          target.focus({preventScroll:true});
        }
        if (target) scrollToFeedback(target.id);
      }, 150);
      return true;
    } catch (e) {
      if (sequence === requestSequence.current) {
        const message = (e as Error).message;
        if (mode === 'refresh' && current.current) setError(message);
        else setLoadError(message);
      }
      return false;
    }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  }, []);
  useEffect(() => {
    const handleLocation = () => { ++drawSequence.current; setModal(null); void load(); };
    handleLocation();
    window.addEventListener('popstate', handleLocation);
    return () => { window.removeEventListener('popstate', handleLocation); ++drawSequence.current; };
  }, [load]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(timer); }, [notice]);

  const navigate = async (next = 'board', projectId?: string, version?: number, courseId?: string, hash?: string, historical=false) => {
    const url = new URL(window.location.href); url.search = ''; url.hash = '';
    const course = courseId || current.current?.course?.id;
    if (course) url.searchParams.set('course', course);
    if (projectId) { url.searchParams.set('project', projectId); if (version) url.searchParams.set('version', String(version)); if(historical)url.searchParams.set('history','1'); }
    else if (next !== 'board') url.searchParams.set('view', next);
    if (hash) url.hash = hash;
    window.history.pushState({}, '', url); setError(''); ++drawSequence.current; setModal(null);
    if (await load() && !hash && window.location.href === url.href) window.scrollTo({ top: 0 });
  };
  const act: Action = async (action, body = {}, refresh = true, onError = setError) => {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': current.current?.me?.csrf || '' }, body: JSON.stringify({ courseId: current.current?.course?.id, ...body, action }) }), result = await response.json();
      if (!response.ok) throw new Error(result.error || '요청을 완료하지 못했어요.');
      if(!['list-students','support-identity','draw-project','official-issues','student-identity','project-author','student-lookup','student-mail-history','student-mail-body','reminder-preview','activity-export','my-student-number-correction','facilitator-inbox','facilitator-inbox-detail','facilitator-mail','project-registration-reminder'].includes(action))setNotice(result.message || '저장했어요.');
      if (refresh) await load('refresh');
      return result;
    } catch (e) { onError((e as Error).message); return null; } finally { setBusy(false); }
  };
  const login = async (key: string) => { const destination=current.current?.me?'/':`${window.location.pathname}${window.location.search}${window.location.hash}`;storage.clearDrafts(); if (await act('login', { key }, false)) { window.history.replaceState({}, '', destination); setModal(null); await load(); } };
  const signOut = async () => { if (await act('logout', {}, false)) { storage.clearDrafts(); window.history.replaceState({}, '', '/'); setModal(null); await load(); } };
  const showProject = (p: Pick<Project,'id'>, version?: number,historical=false) => navigate('project',p.id,version,undefined,undefined,historical);
  const showDiscussion = (p: Pick<Project,'id'>) => navigate('project',p.id,undefined,undefined,'project-feedback');
  const refreshWorkspace = () => { setError(''); void load('refresh'); };
  const draw = async (sos=false) => {
    if (!data?.me || busy) return;
    const sequence=++drawSequence.current;
    setModal({kind:'draw',spinning:true,sos});
    const result=await act('draw-project',{sos},false);
    if(sequence!==drawSequence.current) return;
    if(!result){setModal(null);return;}
    if(!result.project){setModal({kind:'draw',empty:true,sos});return;}
    const role=data.roles[Math.floor(Math.random()*data.roles.length)];
    setModal({kind:'draw',project:result.project,role,sos});
  };
  const closeModal = () => { ++drawSequence.current; setModal(null); };
  const me = data?.me, professor = me?.role === 'admin', detail = data?.detail;
  useEffect(()=>{if(!me){languageAccount.current=null;return;}if(languageAccount.current===me.localKey)return;languageAccount.current=me.localKey;const preferred=(me.language==='en'||me.language==='zh'?me.language:'ko') as Language;if(hasPreference){if(preferred!==language)void act('set-language',{language},false);}else if(preferred!==language)setLanguage(preferred);},[me?.localKey,me?.language,language,hasPreference,setLanguage]);
  const openEditor = () => setModal({ kind: 'project-form', project: detail?.mine ? detail : null });
  const openNewProject=()=>setModal({kind:'project-form',project:null});
  const projectAction=()=>navigate('mine');

  const needle=query.trim().toLowerCase();
  const visibleProjects=(data?.projects || [])
    .filter(p=>(!sosOnly || p.sos) && (!unreviewedOnly || (!p.mine&&!p.reviewed)) && `${p.title} ${p.question}`.toLowerCase().includes(needle))
    .sort((a,b)=>(sort==='likes' ? b.likes-a.likes : sort==='comments' ? b.feedbackCount-a.feedbackCount : 0) || b.updatedAt-a.updatedAt);

  if (!data && loading) return <div className="initial-loading"><Mark /><p>{t("아이디어 작업실을 열고 있어요.")}</p><LoaderCircle className="spin" /></div>;
  if (loadError) return <main className="error-page"><CircleHelp size={36}/><h1>{t("화면을 열지 못했어요")}</h1><p role="alert">{t(loadError)}</p><button className="button primary" onClick={() => navigate()}>{t("작업실로 돌아가기")}</button><button className="button" onClick={()=>void load()}>{t("다시 불러오기")}</button></main>;
  if (!data) return null;
  const selectedCourseDetails = data.course ? courseDetailParts(data.course,t) : [];

  return <div className="workspace-shell" data-course-theme={data.course?'active':undefined} style={data.course?{'--course-hue':courseHue(data.course)} as CSSProperties:undefined}>
    <a className="skip-link" href="#main">{t("본문으로 건너뛰기")}</a>
    <div className="local-strip"><span className="status-dot"/>{data.localMode?<>{t("로컬 체험 작업실")} <span className="strip-detail">{t("이 PC에 저장돼요 · 메일은 미리보기로만 확인해요")}</span></>:<>{t("강의 참여자를 위한 아이디어 작업실")} <span className="strip-detail">{t("학생 사이에는 익명으로 표시됩니다")}</span></>}</div>
    <header className="header"><div className="header-inner">
      <div className="header-brand">
        <button className="brand" onClick={() => navigate()} aria-label={t("프로참견러 작업실 홈")}><Mark /><span>{t("프로참견러")}<span className="brand-dot">.</span></span></button>
        <Link className="update-history-link" href="/updates">
          <span>v{serviceVersion}</span> {t('업데이트 현황')}
        </Link>
      </div>
      {me && <><nav className="desktop-nav" aria-label={t("주 메뉴")}><button className={view==='board'?'active':''} onClick={() => navigate()}>{t("프로젝트 둘러보기")}</button>{!professor&&<button className={view==='mine'?'active':''} onClick={projectAction}>{t("내 프로젝트")}</button>}<button className={view==='activity'?'active':''} onClick={() => navigate('activity')}>{t("내 활동")}</button>{!professor&&<button className={view==='support'?'active':''} onClick={()=>navigate('support')}>{t("제안/버그 신고")}</button>}{professor && <button className={view==='admin'?'active':''} onClick={() => navigate('admin')}>{t("퍼실리테이터")}</button>}</nav>
        <div className="account"><button className="account-button" onClick={() => setModal({ kind: 'account' })}><span className={`avatar ${professor?'professor':''}`}>{professor?<ShieldCheck size={19}/>:<span>••</span>}</span><span>{professor?t('담당 교수'):me.nickname}</span><ChevronDown size={15}/></button></div></>}
      <LanguageSwitcher onChange={language=>{if(me)act('set-language',{language},false);}}/>
    </div></header>
    {loading && <div className="load-line" role="progressbar" aria-label={t("화면 갱신 중")}/>}
    {notice && <div className="toast" role="status"><Check size={18}/>{t(notice)}</div>}
    {error && <div className="error-banner" role="alert"><CircleHelp size={18}/><span>{t(error)}</span><button aria-label={t("오류 알림 닫기")} onClick={() => setError('')}><X size={18}/></button></div>}

    {!me ? <main id="main" className="login-layout">
      <section className="login-story"><Badge color="blue"><Sprout size={14}/>  {t("아이디어가 자라는 작업실")}</Badge><h1>{t("혼자 시작한 생각에,")}<br/>{t("다른 시선 하나.")}</h1><p>{t("학우의 프로젝트에 참견하고,")}<br/>{t("내 프로젝트의 다음 버전을 만나세요.")}</p><div className="login-notes"><span><Eye size={18}/>  {t("학생 사이에는 익명")}</span><span><MessageCircle size={18}/>  {t("받은 의견은 바로 열람")}</span><span><Heart size={18}/>  {t("점수 대신, 좋은 대화")}</span></div><div className="idea-illustration" aria-hidden="true"><div className="idea-paper paper-back"/><div className="idea-paper"><Lightbulb size={46}/><span>{t("내 생각 + 네 관점")}</span><div className="paper-line"/><div className="paper-line short"/><span className="paper-seal"><Sprout size={25}/></span></div><span className="floating-star"><Sparkles size={32}/></span></div></section>
      <section className="login-card"><div className="section-icon"><Dice5 size={26}/></div><h2>{t("작업실에 들어가 볼까요?")}</h2>{data.localMode?<><p className="muted">{t("계정을 골라 학생과 교수의 화면을 체험하세요.")}</p><div className="login-accounts">{data.accounts.filter(a => ['student-0','student-1','student-6','professor'].includes(a.key)).map(a => <button key={a.key} disabled={busy} className="login-account" onClick={() => login(a.key)}><span className={`avatar ${a.role==='admin'?'professor':''}`}>{a.role==='admin'?<ShieldCheck size={20}/>:<Users size={20}/>}</span><span><strong>{a.role==='admin'?t('담당 교수'):a.label}</strong><small>{a.key==='student-6'?t("프로젝트 등록부터 시작"):a.role==='admin'?t("신고 · 메일 미리보기"):t("학생의 프로젝트와 피드백 체험")}</small></span><ArrowUpRight size={18}/></button>)}</div>
      </>:<><p className="muted">{t("내 Google 계정으로 로그인하고 강의에 참여하세요.")}</p><a className="button primary full google-login" href={`/auth/login?next=${encodeURIComponent(returnTo)}`}><ShieldCheck size={19}/>{t("Google 계정으로 로그인")}</a><p className="form-helper">{t("확인된 이메일로만 로그인하며, 교수 권한은 담당 교수 계정에만 부여됩니다.")}</p></>}
      <p className="privacy-note"><ShieldCheck size={16}/><span>{t("학생에게는 닉네임만 표시됩니다. 담당 교수는 운영을 위해 작성 계정을 확인할 수 있습니다. 참여점수·성적에 사용하지 않습니다.")}</span></p><p><a href="/privacy" className="muted">{t("개인정보 안내")}</a></p><p className="local-footnote">{data.localMode?t("현재는 로컬 체험 로그인입니다. 모든 예시 프로젝트와 학생 계정은 가상 데이터입니다."):t("로그인 정보와 학번은 계정 확인과 강의 운영에 사용합니다. 다른 학생에게는 강의별 익명 닉네임으로 표시됩니다.")}</p></section>
    </main> : data.needsOnboarding ? <main id="main" className="onboarding-page"><section className="settings-card"><ShieldCheck size={28}/><div><h1>{t("처음 한 번, 학번을 등록해 주세요.")}</h1><p>{t("학생 사이에서는 계속 익명 닉네임으로 활동해요. 학번은 본인과 담당 교수만 확인하며, 참여점수 기능은 제공하지 않습니다.")}</p><StudentNumberForm onboarding mailMode={data.mailMode} busy={busy} mailEnabled={me.mailEnabled} onSave={(studentNumber,mailEnabled)=>act('save-student-number',{studentNumber,mailEnabled})}/></div></section></main> : data.needsCourse ? <main id="main" className="onboarding-page"><section className="settings-card"><BookOpen size={27}/><div><h1>{professor?t("첫 강의를 개설해 주세요."):t("초대코드로 강의에 참여해 주세요.")}</h1>{professor?<CourseForm busy={busy} onCreate={async values=>{const r=await act('create-course',values,false);if(r)await navigate('admin',undefined,undefined,r.courseId);}}/>:<SimpleForm label={t("강의 초대코드")} button={t("강의에 참여하기")} busy={busy} onSubmit={async code=>{const r=await act('join',{code},false);if(r)await navigate('board',undefined,undefined,r.courseId);}}><p>{t("담당 교수에게 받은 초대코드를 입력하세요.")}</p></SimpleForm>}</div></section></main> : <>
      <div className="course-bar">
        <div className="course-left">
          <BookOpen size={17} aria-hidden="true"/>
          <div className="course-heading">
            <label className="course-select">
              <span aria-hidden="true">{data.course?.name}</span>
              <ChevronDown size={15} aria-hidden="true"/>
              <select aria-label={t("참여 강의 선택")} value={data.course?.id} onChange={e => navigate('board', undefined, undefined, e.target.value)}>
                {data.courses?.map(course => {
                  const details = courseDetailParts(course,t).join(' · ');
                  return <option key={course.id} value={course.id}>{details ? `${course.name} · ${details}` : course.name}</option>;
                })}
              </select>
            </label>
            {selectedCourseDetails.length>0 && <div className="course-details">
              {selectedCourseDetails[0]}{selectedCourseDetails.slice(1).map(part=><span key={part} className="course-meeting">{` · ${part}`}</span>)}
            </div>}
          </div>
        </div>
        <div className="course-actions">{!professor&&<button type="button" className="button primary new-project-button" onClick={openNewProject}><Plus size={16} aria-hidden="true"/>{t("새 프로젝트 등록")}</button>}<button aria-label={professor?t("강의 개설"):t("강의 참여")} onClick={() => setModal({kind:professor?'create-course':'join'})}><Plus size={15}/>{professor?t("강의 개설"):t("강의 참여")}</button><button onClick={() => navigate('settings')} aria-label={t("알림 설정")}><Settings size={18}/></button></div>
      </div>
      <main id="main" className="main-container">
      {view === 'board' && <div className="board-layout">
        <div className="board-heading">
          <h1>{t("프로젝트 둘러보기")}</h1>
          <button type="button" className="button compact board-projects-jump" onClick={() => {
            document.getElementById('project-list')?.focus({preventScroll:true});
            scrollToFeedback('project-list');
          }}>{t('프로젝트 목록 보기')}<ChevronDown size={16} aria-hidden="true"/></button>
        </div>
        <section className="draw-options" aria-label={t("랜덤 프로젝트 모드")}>
          <button className="draw-option normal" disabled={busy} onClick={() => draw()}>
            <span className="draw-icon"><Dice5 size={24} aria-hidden="true"/></span>
            <span><strong>{t("프로참견러 모드")}</strong><small>{t("전체 프로젝트에서 무작위로 만나요")}</small></span>
            <ArrowUpRight className="draw-arrow" size={18} aria-hidden="true"/>
          </button>
          <button className="draw-option sos" disabled={busy} onClick={() => draw(true)}>
            <span className="draw-icon"><Search size={23} aria-hidden="true"/></span>
            <span><strong>{t("맑눈광 모드")} <span className="sos-mini">SOS</span></strong><small>{t("SOS 요청 프로젝트만 집중해서 만나요")}</small></span>
            <ArrowUpRight className="draw-arrow" size={18} aria-hidden="true"/>
          </button>
        </section>
        <div className="board-rankings">
          <CommentReport hasRoster={Boolean(data.courseActivity)} rows={data.commentReport ?? []} onOpen={nickname=>setModal({kind:'author-feedback',nickname})}/>
          <CommentReport helpful hasRoster={Boolean(data.courseActivity)} rows={data.helpfulRanking ?? []} onOpen={nickname=>setModal({kind:'author-feedback',nickname})}/>
        </div>
        {data.courseActivity!==undefined&&<CourseActivitySummary activity={data.courseActivity}/>}
          <section className="project-section" id="project-list" tabIndex={-1} aria-labelledby="project-list-title"><div className="section-heading"><div><h2 id="project-list-title">{t("펼쳐진 아이디어")} <span>{visibleProjects.length}</span></h2></div><button className="icon-button" aria-label={t("프로젝트 새로고침")} disabled={loading} onClick={refreshWorkspace}><RefreshCw size={18}/></button></div>
            <div className="list-tools"><div className="sort-tabs" role="group" aria-label={t("프로젝트 정렬")}>{[['new',t("최신순")],['comments',t("댓글 많은 순")],['likes',t("좋아요순")]].map(([id,label]) => <button key={id} className={sort===id?'selected':''} aria-pressed={sort===id} onClick={() => setSort(id)}>{label}</button>)}</div><label className="sos-filter"><input type="checkbox" checked={sosOnly} onChange={e=>setSosOnly(e.target.checked)}/>{t("SOS 요청만 보기")}</label><label className="sos-filter"><input type="checkbox" checked={unreviewedOnly} onChange={e=>setUnreviewedOnly(e.target.checked)}/>{t("미검토만 보기")}</label><label className="search-box"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("아이디어 검색")} aria-label={t("프로젝트 검색")}/></label></div>
            <div className="project-grid">{visibleProjects.map(p => <ProjectCard key={p.id} project={p} professor={professor} busy={busy} onReview={()=>act('mark-reviewed',{projectId:p.id,reviewed:!p.reviewed})} onOpen={() => showProject(p)} onDiscussion={() => showDiscussion(p)} onLike={() => act('like',{projectId:p.id, liked:!p.liked})}/> )}</div>
            {!visibleProjects.length && <Empty icon={<Lightbulb/>} title={needle?t("검색 결과가 없어요"):unreviewedOnly?t("조건에 맞는 프로젝트가 없어요."):sosOnly?t("SOS 요청 프로젝트가 없어요"):t("첫 번째 아이디어를 펼쳐주세요")}>{needle?t("다른 단어로 찾아보세요."):sosOnly||unreviewedOnly?null:t("내 프로젝트를 등록하거나 초대코드로 다른 강의에 참여해보세요.")}</Empty>}
          </section>
      </div>}

      {view === 'project' && detail && <ProjectDetail key={detail.id} feedbackAnchor={returnTo.split('#')[1]} data={data} detail={detail} busy={busy || loading} selectedRole={mission&&mission.user===me?.localKey&&mission.project===detail.id?mission.role:''} act={act} onBack={() => navigate()} onRefresh={refreshWorkspace} onVersion={v => showProject(detail,v,true)} onEdit={openEditor} onReport={f=>setModal({kind:'report',projectId:detail.id,feedbackId:f?.id})} onModerate={f=>setModal({kind:'moderate',projectId:detail.id,feedbackId:f?.id,hidden:!(f?f.hidden:detail.hidden)})} />}

      {view === 'mine' && !professor && <section className="my-projects-page"><div className="section-heading"><div><h1>{t("내 프로젝트")}</h1><p>{t("아이디어마다 피드백과 업데이트를 따로 관리해요.")}</p></div><button className="button primary" onClick={openNewProject}><Plus size={18}/>{t("새 프로젝트 등록")}</button></div><div className="project-grid">{data.myProjects?.map(p=><ProjectCard key={p.id} project={p} busy={busy} onOpen={()=>showProject(p)} onDiscussion={()=>showDiscussion(p)} onLike={()=>{}}/>)}</div>{!data.myProjects?.length&&<Empty title={t("첫 프로젝트를 등록해 보세요")}><button className="button primary" onClick={openNewProject}>{t("새 프로젝트 등록")}</button></Empty>}</section>}

      {view === 'activity' && <ActivityDashboard data={data} onExplore={()=>navigate()} onCreate={openNewProject}
       onProject={showDiscussion}
       onFeedback={feedback=>navigate('project',feedback.projectId,feedback.version,undefined,`feedback-${feedback.id}`,true)}
       onVersion={(projectId,version)=>navigate('project',projectId,version,undefined,undefined,true)}/>}

      {view === 'support' && !professor && <SupportForm busy={busy} act={act}/>}
      {view === 'settings' && <section className="settings-page"><div className="page-heading"><h1>{t("내 설정")}</h1><p>{t("대화가 이어지는 방식은 내가 정해요.")}</p></div><section className="settings-card"><Mail size={25}/><div><h2>{t("새 피드백 메일 알림")}</h2><p>{t("내 프로젝트의 새 피드백을 약 1분 단위로 묶어 본문과 답변 링크를 받아요. 답글·수정·좋아요에는 메일을 보내지 않아요.")}</p><label className="checkbox-row"><input type="checkbox" checked={me.mailEnabled} disabled={busy} onChange={e=>act('notification-setting',{enabled:e.target.checked})}/>{t("새 피드백 내용과 링크를 메일로 받기")}</label><p className="setting-email">{t("내 주소:")} {me.email}</p><div className="inline-note">{data.localMode?t("현재는 외부 발송 없이 퍼실리테이터 메뉴의 메일 미리보기에서 확인할 수 있어요."):data.mailMode==='smtp'?t("새 피드백은 약 1분 단위로 모아 로그인한 이메일로 알립니다."):t("메일 발송 연결을 준비 중입니다. 피드백은 사이트에서 바로 확인할 수 있어요.")}</div></div></section><section className="settings-card"><ShieldCheck size={25}/><div><h2>{t("익명성과 내 정보")}</h2><p>{t("학생에게는 강의별 닉네임으로 보입니다. 학번은 본인과 담당 교수만 볼 수 있고, 다른 학생에게 공개되지 않습니다. 참여점수·성적에 사용하지 않습니다.")}</p>{!professor&&!loading&&data.course&&me.studentNumber&&<StudentNumberCorrectionForm key={data.course.id} courseId={data.course.id} courseName={data.course.name} studentNumber={me.studentNumber} busy={busy} act={act}/>}<p className="muted">{t("본문이나 참고 링크에 실제 이름을 적으면 신원이 드러날 수 있어요.")}</p></div></section><section className="settings-card"><BookOpen size={25}/><div><h2>{professor?t("새 강의 개설"):t("다른 강의 참여")}</h2><p>{professor?t("강의를 개설하고 초대코드를 학생들에게 알려주세요."):data.localMode?t("체험 강의의 초대코드는 담당 교수 화면에서 확인하세요."):t("담당 교수에게 받은 초대코드로 새 강의에 참여하세요.")}</p><button className="button" onClick={()=>setModal({kind:professor?'create-course':'join'})}>{professor?t("강의 개설하기"):t("초대코드 입력")}</button></div></section></section>}

      {view==='admin'&&!data.admin&&<Empty title={t("담당 교수 전용 화면이에요")}>{t("오른쪽 위 계정에서 담당 교수 계정으로 로그인해 주세요.")}</Empty>}
      {view === 'admin' && data.admin && <AdminPanel data={data} busy={busy} rosterReady={!loading} act={act}
        onStudentIdentity={nickname=>setModal({kind:'student-identity',nickname,courseId:data.course?.id})}
        onStudentFeedback={nickname=>setModal({kind:"author-feedback",nickname,staff:true})}
        onStudentProjects={nickname=>setModal({kind:"author-projects",nickname})}
        onProject={showProject} onModerate={(p,f,h)=>setModal({kind:'moderate',projectId:p,feedbackId:f,hidden:h})}/>}
      </main>
      <nav className="mobile-nav" aria-label={t("모바일 메뉴")}><button onClick={()=>navigate()} className={view==='board'?'active':''}><Lightbulb size={20}/>{t("둘러보기")}</button><button onClick={professor?()=>navigate('admin'):projectAction}><Sprout size={20}/>{professor?t("퍼실리테이터"):t("내 프로젝트")}</button><button onClick={()=>navigate('activity')} className={view==='activity'?'active':''}><MessageCircle size={20}/>{t("내 활동")}</button>{!professor&&<button onClick={()=>navigate('support')} className={view==='support'?'active':''}><CircleHelp size={20}/>{t("제안/버그")}</button>}<button onClick={()=>navigate('settings')} className={view==='settings'?'active':''}><Settings size={20}/>{t("설정")}</button></nav>
    </>}

    <footer className={me && data.course && !data.needsOnboarding ? 'footer service-footer with-mobile-nav' : 'footer service-footer'}>
      <span>{t("프로참견러")}<span className="brand-dot">.</span></span>
    </footer>

    {modal && <Modal title={modal.kind==='student-identity'?t("{0}님의 수강생 정보",{0:modal.nickname}):modal.kind==='author-projects'?t("{0}님의 프로젝트",{0:modal.nickname}):modal.kind==='author-feedback'?t("{0}님의 피드백",{0:modal.nickname}):modal.kind==='draw'?t("오늘의 뜻밖의 만남"):modal.kind==='project-form'?(modal.project?t("다음 버전 펼치기"):t("내 아이디어 펼치기")):modal.kind==='account'?t("체험 계정 전환"):modal.kind==='create-course'?t("새 강의 개설하기"):modal.kind==='join'?t("새 강의에 참여하기"):modal.kind==='report'?t("교수님께 알리기"):t("콘텐츠 공개 상태 변경")} onClose={closeModal} wide={modal.kind==='project-form'||modal.kind==='author-feedback'||modal.kind==='author-projects'}>
      {modal.kind==='student-identity' && data.admin && !loading && data.course?.id===modal.courseId &&
        <StudentIdentityPanel key={modal.courseId+':'+modal.nickname} courseId={modal.courseId} nickname={modal.nickname}
          busy={busy} act={act} onDone={closeModal} onProject={showProject}
          onFeedback={()=>setModal({kind:'author-feedback',nickname:modal.nickname,staff:true})}/>}
      {modal.kind==='author-projects' && data.admin && <AuthorProjectsList
        projects={data.admin.studentActivity?.find(student=>student.nickname===modal.nickname)?.projects || []} onOpen={showProject}/>}
      {modal.kind==='author-feedback' && data.course && <AuthorFeedbackList
        key={`${data.course.id}:${modal.nickname}`} courseId={data.course.id} nickname={modal.nickname} staff={Boolean(modal.staff)}
        busy={busy} act={act} onOpen={entry=>navigate('project',entry.projectId,entry.version,undefined,`feedback-${entry.id}`,true)}/>}
      {modal.kind==='draw' && <div className="draw-result">{modal.spinning?<><Dice5 size={68} className="dice-spin"/><h3>{t("새로운 관점을 찾는 중…")}</h3></>:modal.empty?<Empty icon={<Search/>} title={modal.sos?t("오늘 더 뽑을 SOS 프로젝트가 없어요"):t("오늘 더 뽑을 프로젝트가 없어요")}><p>{t("검토 완료를 해제하면 다시 후보에 들어가요. 오늘 뽑힌 프로젝트는 한국 시간 자정 이후에 다시 뽑을 수 있어요.")}</p><button className="button" onClick={closeModal}>{t("돌아가기")}</button></Empty>:<><span className="draw-result-dice"><Dice5 size={38}/></span><Badge color={modal.sos?'orange':'blue'}>{modal.sos?t("도움이 필요한 생각"):t("오늘 만날 아이디어")}</Badge><h3>{modal.project.title}</h3><p>{modal.project.question}</p><div className={`role-ticket ${modal.role.color}`}>{roleIcon(modal.role.id)}<div><small>{t("오늘의 역할 미션")}</small><strong>{t(modal.role.name)}</strong><p>{t(modal.role.question)}</p></div><button className="icon-button" aria-label={t("다른 역할 뽑기")} onClick={()=>setModal({...modal,role:data.roles[(data.roles.findIndex(r=>r.id===modal.role.id)+1)%data.roles.length]})}><RefreshCw size={17}/></button></div><div className="button-row"><button className="button" onClick={()=>draw(modal.sos)}><Dice5 size={17}/>{t("다시 뽑기")}</button><button className="button primary" onClick={()=>{setMission({user:me!.localKey,project:modal.project.id,role:modal.role.id});showProject(modal.project);}}>{t("프로젝트 보기")}<ArrowUpRight size={17}/></button></div></>}</div>}
      {modal.kind==='project-form' && <ProjectForm data={data} initial={modal.project} busy={busy} onSave={async values=>{const result=await act('save-project',values,false);if(result)await navigate('project',result.projectId,result.version);return result;}}/>}
      {modal.kind==='account' && <><p className="muted">{data.localMode?t("로컬에서만 제공되는 체험용 전환입니다."):t("Google 계정: {0}",{0:me?.email})}</p>{data.localMode&&<div className="login-accounts">{data.accounts.map(a=><button key={a.key} className="login-account" disabled={busy} onClick={()=>login(a.key)}><span className={`avatar ${a.role==='admin'?'professor':''}`}>{a.role==='admin'?<ShieldCheck size={18}/>:<Users size={18}/>}</span><strong>{a.role==='admin'?t('담당 교수'):a.label}</strong>{a.key===me?.localKey&&<Check size={17}/>}</button>)}</div>}<div className="button-row"><button className="button" onClick={()=>navigate('settings')}><Settings size={17}/>{t("내 설정")}</button><button className="button" disabled={busy} onClick={signOut}><LogOut size={17}/>{t("로그아웃")}</button></div></>}
      {modal.kind==='create-course'&&<CourseForm busy={busy} onCreate={async values=>{const r=await act('create-course',values,false);if(r)await navigate('admin',undefined,undefined,r.courseId);}}/>}
      {modal.kind==='join' && <SimpleForm busy={busy} label={t("초대코드")} placeholder={t("강의 코드를 붙여 넣으세요")} button={t("강의에 참여하기")} onSubmit={async code=>{const r=await act('join',{code},false);if(r)await navigate('board',undefined,undefined,r.courseId);}}><p className="muted">{t("강의마다 다른 익명 닉네임을 사용해요.")} {data.localMode?t("체험 강의에 참여하려면 담당 교수 화면에서 초대코드를 복사하세요."):t("담당 교수에게 받은 초대코드를 입력해 주세요.")}</p></SimpleForm>}
      {(modal.kind==='report'||modal.kind==='moderate') && <SimpleForm multiline busy={busy} label={modal.kind==='report'?t("어떤 점을 확인하면 좋을까요?"):t("운영 사유")} button={modal.kind==='report'?t("신고 전달하기"):modal.hidden?t("숨김 처리하기"):t("다시 공개하기")} onSubmit={async reason=>{const r=await act(modal.kind==='report'?'report':'moderate',{projectId:modal.projectId,feedbackId:modal.feedbackId,hidden:modal.hidden,reason},modal.kind!=='report');if(r){if(modal.kind==='report')await navigate();else closeModal();}}}><p className="muted">{modal.kind==='report'?t("접수 즉시 대상이 블라인드되고 교수님께 검토 메일 알림을 준비합니다. 신고자와 원문은 담당 교수만 확인합니다."):t("사유와 처리 계정이 운영 기록에 남습니다.")}</p></SimpleForm>}
      {error&&<p className="form-error" role="alert">{t(error)}</p>}
    </Modal>}
  </div>;
}

function ReadingCheck({checked,busy,onChange}:{checked:boolean;busy:boolean;onChange:()=>void}){
  const {t}=useI18n();
  return <label className="reading-check"><input type="checkbox" checked={checked} disabled={busy} onChange={onChange}/>{t("검토 완료")}</label>;
}

function ProjectCard({ project:p, professor, busy, onOpen, onDiscussion, onLike, onReview }: {
  project:Project; professor?:boolean; busy:boolean; onOpen:()=>void; onDiscussion:()=>void; onLike:()=>void; onReview?:()=>void;
}) {
  const {t}=useI18n();
  return <article className={`project-card ${p.mine?'own-card':''}`}>
    <div className="card-top">
      {!p.mine && onReview && <ReadingCheck checked={p.reviewed} busy={busy} onChange={onReview}/>}
      <Badge>v{p.version}</Badge>
      {p.sos&&<Badge color="orange">{t("SOS · 새 관점 환영")}</Badge>}
      {p.mine&&<Badge color="blue">{t("내 프로젝트")}</Badge>}
    </div>
    <button className="card-main" onClick={onOpen}>
      <h3>{p.hidden?t(p.title):p.title}</h3><p className="card-description">{p.audience}</p>
      <div className="card-question"><MessageCircle size={15}/><span>{p.question}</span></div>
    </button>
    <div className="card-bottom">
      <button className={`like-button ${p.liked?'liked':''}`} disabled={busy||p.mine||professor}
        aria-label={t("{0} 좋아요 {1}개",{0:p.title,1:p.likes})} aria-pressed={p.liked} onClick={onLike}>
        <Heart size={17} fill={p.liked?'currentColor':'none'}/>{p.likes}
      </button>
      <button className="feedback-count" onClick={onDiscussion} title={t('현재 버전 피드백 {0}개',{0:p.feedbackCount})}
        aria-label={t("{0} 피드백 {1}개 보기",{0:p.hidden?t(p.title):p.title+' v'+p.version,1:p.feedbackCount})}>
        <MessageCircle size={16}/><span>{p.version>1&&'v'+p.version+' '}{t("피드백")} {p.feedbackCount}</span>{p.feedbackCount===0&&<span className="waiting-dot"/>}
      </button>
      <button className="card-open" aria-label={t("{0} 자세히 보기",{0:p.title})} onClick={onOpen}><ArrowUpRight size={20}/></button>
    </div>
  </article>;
}

function ActivityDashboard({data,onExplore,onCreate,onProject,onFeedback,onVersion}:{
 data:Snapshot;onExplore:()=>void;onCreate:()=>void;onProject:(project:Project)=>void;
 onFeedback:(feedback:Pick<Feedback,'id'|'projectId'|'version'>)=>void;onVersion:(projectId:string,version:number)=>void;
}){
 const {t,date}=useI18n();
 const projects=data.myProjects||[];
 const written=data.activities||[];
 const received=projects.reduce((total,project)=>total+project.receivedFeedbackCount,0);
 const helpful=written.reduce((total,entry)=>total+(entry.helpfulCount||0),0);
 return <section className="activity-page personal-dashboard">
  <div className="page-heading"><h1>{t("내 활동")}</h1></div>
  <dl className="personal-metrics">
   <div><dt><MessageCircle size={17} aria-hidden="true"/>{t("내 프로젝트가 받은 피드백")}</dt><dd>{received}</dd></div>
   <div><dt><Sprout size={17} aria-hidden="true"/>{t("내가 남긴 피드백")}</dt><dd>{written.length}</dd></div>
   <div><dt><Heart size={17} aria-hidden="true"/>{t("내 피드백이 받은 도움됐어요")}</dt><dd>{helpful}</dd></div>
  </dl>
  <div className="activity-layout">
   <div>
    <section className="admin-section personal-project-feedback" aria-labelledby="personal-received-title">
     <h2 id="personal-received-title">{t("프로젝트별 받은 피드백")}</h2>
     <p className="muted">{t("모든 버전의 피드백을 합산합니다. 답글·메모와 숨김·삭제된 글은 제외합니다.")}</p>
      {projects.length ? <ul>{projects.map(project=>{
       const title=project.hidden?t(project.title):project.title;
       const work=[
        {label:t('미답변 {0}개',{0:project.unansweredFeedbackCount}),target:project.nextUnansweredFeedback},
        {label:t('검토 대기 {0}개',{0:project.pendingReviewCount}),target:project.nextPendingReviewFeedback},
       ];
       return <li key={project.id}>
        <button type="button" className="text-link" onClick={()=>onProject(project)}>{title}<ArrowUpRight size={15}/></button>
        <div className="personal-project-total"><Badge>v{project.version}</Badge><span>{t("피드백 {0}개",{0:project.receivedFeedbackCount})}</span></div>
        <div className="personal-project-work flex-row">{work.map(({label,target})=>target
         ?<button key={label} type="button" className="badge blue" aria-label={`${title} · ${label}`} onClick={()=>onFeedback(target)}>{label}<ArrowUpRight size={13} aria-hidden="true"/></button>
         :<Badge key={label}>{label}</Badge>)}</div>
       </li>;
      })}</ul> : <div className="button-row"><p className="muted">{t("아직 올린 프로젝트가 없어요.")}</p>{data.me?.role==='student'&&<button type="button" className="button" onClick={onCreate}>{t("새 프로젝트 등록")}</button>}</div>}
    </section>
    <section className="personal-written" aria-labelledby="personal-written-title">
     <h2 id="personal-written-title">{t("내가 남긴 피드백")}</h2>
     {!written.length && <Empty title={t("아직 남긴 피드백이 없어요")}><button type="button" className="button primary" onClick={onExplore}>{t("프로젝트 둘러보기")}</button></Empty>}
     {written.map(f=><article className="activity-item" key={f.id}>
      <div className="flex-row"><Badge>v{f.version}</Badge><span className="muted small">{date(f.createdAt)}</span></div>
      <h3><button type="button" className="text-link" onClick={()=>onFeedback(f)}>{f.projectTitle}<ArrowUpRight size={18}/></button></h3>
      <p>{f.content}</p>
      <div className="activity-states">
       <HelpfulReceived feedback={f} showZero/>
       {f.hasReply?<Badge color="blue"><MessageCircle size={13}/>{t("주인장 답변 도착")}</Badge>:<Badge>{t("답변 기다리는 중")}</Badge>}
       <Badge color={f.review==='accept'?'green':''}>{t(data.reviews[f.review])}</Badge>
       {f.linkedVersions.map(v=><button type="button" key={v} className="badge green" onClick={()=>onVersion(f.projectId,v)}>v{v}{t("에 반영됨")} <ArrowUpRight size={13}/></button>)}
      </div>
      {f.reason&&<blockquote>{f.reason}</blockquote>}
     </article>)}
    </section>
   </div>
   <aside><Journey data={data}/></aside>
  </div>
 </section>;
}

function Journey({data}:{data:Snapshot}) { const {t,language,date:shortDate}=useI18n(); const j=data.journey!; return <section className="journey-panel"><div className="panel-label"><Target size={18}/>  {t("참견 한 바퀴")}</div><p className="muted small">{t("점수 없는, 나만의 작은 여정")}</p><ol className="journey-list"><li className={j.visited>=3?'done':''}><span className="journey-check">{j.visited>=3?<Check size={15}/>:<Dice5 size={16}/>}</span><div><strong>{t("다른 생각 만나기")}</strong><small>{t("서로 다른 프로젝트에 피드백")}</small><div className="progress-dots" aria-label={t("3개 중 {0}개 완료",{0:j.visited})}>{[0,1,2].map(i=><span key={i} className={i<j.visited?'filled':''}/>)}</div></div><span className="journey-number">{j.visited}/3</span></li><li className={j.answered?'done':''}><span className="journey-check">{j.answered?<Check size={15}/>:<MessageCircle size={16}/>}</span><div><strong>{t("대화 이어가기")}</strong><small>{j.answered?t("주인장 답변을 남겼어요"):j.received?t("답변을 기다리는 의견 {0}개",{0:j.received-j.answered}):t("피드백을 기다리는 중")}</small></div></li><li className={j.grew?'done':''}><span className="journey-check">{j.grew?<Check size={15}/>:<Sprout size={16}/>}</span><div><strong>{t("생각 발전시키기")}</strong><small>{j.grew?t("다음 생각을 기록했어요"):t("업데이트 또는 검토 이유 남기기")}</small></div></li></ol>{j.visited>=3&&j.answered>0&&j.grew&&<div className="journey-complete"><Sparkles size={17}/>{t("참견 한 바퀴, 완주했어요!")}</div>}</section>; }

function ProjectDetail({data,detail:p,busy,selectedRole,act,onBack,onVersion,onRefresh,onEdit,onReport,onModerate,feedbackAnchor}:{data:Snapshot;detail:Detail;busy:boolean;selectedRole:string;act:Action;onBack:()=>void;onVersion:(n:number)=>void;onRefresh:()=>void;onEdit:()=>void;onReport:(f?:Feedback)=>void;onModerate:(f?:Feedback)=>void;feedbackAnchor?:string}) { const {t,language,date:shortDate}=useI18n();
  const [allVersions,setAllVersions]=useState(true); const v=p.versions.find(v=>v.version===p.selectedVersion)!; const professor=data.me!.role==='admin', blocked=p.hidden||p.archived;
  const [feedbackSort,setFeedbackSort]=useState<'new'|'old'|'helpful'>('new');
  const [helpfulOnly,setHelpfulOnly]=useState(false);
  const [unansweredOnly,setUnansweredOnly]=useState(false);
  const [revealedFeedbackId,setRevealedFeedbackId]=useState<string|null>(null);
  const discussionPanel=useRef<HTMLElement>(null);
  const composerPanel=useRef<HTMLDivElement>(null);
  const feedbackById=new Map(p.feedbacks.map(feedback=>[feedback.id,feedback]));
  const repliesByParent=new Map<string,Feedback[]>();
  for(const feedback of p.feedbacks){
    if(feedback.kind!=='reply'||!feedback.parentId)continue;
    const replies=repliesByParent.get(feedback.parentId);
    if(replies)replies.push(feedback);
    else repliesByParent.set(feedback.parentId,[feedback]);
  }
  const filtered=helpfulOnly||unansweredOnly;
  const roots=p.feedbacks.filter(feedback=>{
    if(feedback.kind==='reply'||(!allVersions&&feedback.version!==v.version))return false;
    if(!filtered)return true;
    if(feedback.kind!=='feedback'||feedback.hidden||feedback.deleted)return false;
    if(helpfulOnly&&(feedback.helpfulCount??0)<=0)return false;
    return !unansweredOnly||!repliesByParent.get(feedback.id)?.some(reply=>!reply.hidden&&!reply.deleted&&(!p.mine||reply.isOwner));
  }).sort((left,right)=>{
    if(feedbackSort==='old')return left.createdAt-right.createdAt;
    if(feedbackSort==='helpful'){
      const byHelpful=(right.helpfulCount??0)-(left.helpfulCount??0);
      if(byHelpful)return byHelpful;
    }
    return right.createdAt-left.createdAt;
  });
  const filteredIds=new Set(roots.map(feedback=>feedback.id));
  const linkedId=feedbackAnchor?.startsWith('feedback-')?feedbackAnchor.slice('feedback-'.length):null;
  const revealedRoots=new Map<string,Feedback>();
  for(const id of [linkedId,revealedFeedbackId]){
    if(!id)continue;
    const feedback=feedbackById.get(id);
    if(!feedback)continue;
    const root=feedback.parentId?feedbackById.get(feedback.parentId):feedback;
    if(root&&!filteredIds.has(root.id))revealedRoots.set(root.id,root);
  }
  const displayedRoots=[...revealedRoots.values(),...roots];

  const actInDiscussion:Action=async(action,values,refresh,onError)=>{
    if(action!=='feedback')return act(action,values,refresh,onError);
    if(typeof values?.parentId==='string')setRevealedFeedbackId(values.parentId);
    const result=await act(action,values,refresh,onError);
    if(discussionPanel.current?.isConnected&&typeof result?.feedbackId==='string'){
      setRevealedFeedbackId(result.feedbackId);
    }
    return result;
  };
  const writeFeedback=!p.mine&&!professor&&!blocked&&<button type="button" className="button primary compact write-feedback-jump"
    aria-controls="project-feedback-composer" onClick={()=>{
      const input=composerPanel.current?.querySelector('textarea');
      if(!input)return;
      input.focus({preventScroll:true});
      scrollToFeedback(input.id);
    }}><MessageCircle size={16} aria-hidden="true"/>{t('피드백 쓰기')}</button>;
  return <section className="detail-page"><button className="back-button" onClick={onBack}><ArrowLeft size={17}/>{t("프로젝트 둘러보기")}</button><div className="detail-layout"><div>
    <article className="project-document"><div className="document-meta"><div className="flex-row"><Badge color="blue">v{v.version}</Badge>{p.sos&&<Badge color="orange">{t("SOS · 새 관점 환영")}</Badge>}{p.mine&&<Badge color="green">{t("내 프로젝트")}</Badge>}{p.archived&&<Badge>{t("보관 중")}</Badge>}{p.hidden&&<Badge color="orange">{t("블라인드 · 교수 검토")}</Badge>}</div><span className="muted small">{shortDate(v.createdAt)}</span>{!p.mine && !blocked && <ReadingCheck checked={p.reviewed} busy={busy} onChange={()=>act('mark-reviewed',{projectId:p.id,reviewed:!p.reviewed})}/>}</div><h1>{p.hidden?t(v.title):v.title}</h1>
    <div className="project-version-toolbar">
      <div className="version-tabs" role="group" aria-label={t("프로젝트 버전")}>
        {p.versions.map(item=><button key={item.id} type="button" aria-pressed={v.version===item.version}
          className={v.version===item.version?'selected':''} onClick={()=>onVersion(item.version)}>
          v{item.version}{item.version===p.version&&<span>{t("최신")}</span>}
        </button>)}
      </div>
      {(!p.hidden||professor)&&<div className="project-version-links" role="group" aria-label={t('프로젝트 링크')}>
        {projectVersionLinkFields.map(([field,label,shortLabel])=>v[field]
          ?<a key={field} className="project-version-link is-registered" href={v[field]} target="_blank" rel="noopener noreferrer"
            aria-label={t('{0} 새 탭에서 열기',{0:t(label)})}>
            {t(shortLabel)}<ExternalLink size={13} aria-hidden="true"/>
          </a>
          :<span key={field} className="project-version-link is-empty">
            {t(shortLabel)} <span className="project-version-link-status">{t('링크 없음')}</span>
          </span>)}
      </div>}
    </div>
    {v.version<p.version&&<div className="inline-note">{t("이전 버전을 보고 있어요.")} <button className="text-link" onClick={()=>onVersion(p.version)}>{t("최신 v")}{p.version}  {t("보기")}</button></div>}
    {v.changelog&&<div className="patch-note"><Sparkles size={21}/><div><strong>{t("이번 버전의 패치노트")}</strong><p>{v.changelog}</p>{v.feedbackIds.map(id=><a key={id} href={`#feedback-${id}`} onClick={event=>{
      if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      event.preventDefault();
      setAllVersions(true);
      setRevealedFeedbackId(id);
      window.history.replaceState(window.history.state,'',`#feedback-${id}`);
      requestAnimationFrame(()=>{
        const target=document.getElementById('feedback-'+id);
        if(!target||!discussionPanel.current?.contains(target))return;
        target.tabIndex=-1;
        target.focus({preventScroll:true});
        scrollToFeedback(target.id);
      });
    }} className="badge green">{t("연결된 피드백 보기")}<ArrowUpRight size={13}/></a>)}</div></div>}
    <div className="document-section"><h2><Users size={20}/>{t("누구의 어떤 문제인가요?")}</h2><p>{v.audience}</p></div><div className="document-section"><h2><Lightbulb size={20}/>{t("어떻게 해결하려 하나요?")}</h2><p>{v.solution}</p></div>
    <div className="feedback-request"><span><MessageCircle size={19}/>{t("지금 가장 궁금한 점")}</span><p>{v.question}</p>{writeFeedback}</div>
    <div className="document-actions"><button className={`button like-outline ${p.liked?'liked':''}`} aria-pressed={p.liked} disabled={busy||p.mine||professor||blocked} onClick={()=>act('like',{projectId:p.id,liked:!p.liked})}><Heart size={18} fill={p.liked?'currentColor':'none'}/>{t("좋아요")} {p.likes}</button>{!p.mine&&!professor&&<button className="quiet-button" onClick={()=>onReport()}><Flag size={15}/>{t("신고")}</button>}{professor&&<button className="quiet-button" onClick={()=>onModerate()}><Eye size={16}/>{p.hidden?t("다시 공개"):t("프로젝트 숨김")}</button>}</div></article>
    <section ref={discussionPanel} className="feedback-section" id="project-feedback" tabIndex={-1} aria-labelledby="project-feedback-title">
      <div className="section-heading"><div><h2 id="project-feedback-title">{t("생각을 보태는 대화")} <span>{roots.filter(f=>!f.deleted&&!f.hidden).length}</span></h2><p>{t('강의 참여자가 대화를 읽을 수 있고, 프로젝트 주인장과 원래 피드백 작성자가 답글을 쓸 수 있어요.')}</p></div>
        <button type="button" className="icon-button" aria-label={t("새 피드백 불러오기")} disabled={busy} onClick={onRefresh}><RefreshCw size={18}/></button>
      </div>
      <div className="discussion-tools">
        <label className="discussion-sort">{t('피드백 정렬')}
          <select value={feedbackSort} onChange={e=>setFeedbackSort(e.target.value as typeof feedbackSort)}>
            <option value="new">{t('최신순')}</option>
            <option value="old">{t('오래된 순')}</option>
            <option value="helpful">{t('도움됐어요 많은 순')}</option>
          </select>
        </label>
        <div className="discussion-filters">
          <label className="checkbox-row small"><input type="checkbox" checked={allVersions} onChange={e=>setAllVersions(e.target.checked)}/>{t("이전 버전의 피드백도 함께 보기")}</label>
          <label className="checkbox-row small"><input type="checkbox" checked={helpfulOnly} onChange={e=>setHelpfulOnly(e.target.checked)}/>{t('도움됐어요 받은 글만')}</label>
          <label className="checkbox-row small"><input type="checkbox" checked={unansweredOnly} onChange={e=>setUnansweredOnly(e.target.checked)}/>{t(p.mine?'내가 답하지 않은 글만':'답글 없는 글만')}</label>
        </div>
      </div>
      {!roots.length&&(filtered?<p className="muted">{t('조건에 맞는 피드백이 없어요.')}</p>:!revealedRoots.size&&
        <Empty title={t("이 버전의 첫 번째 관점을 기다려요")}><p>{t("궁금한 점이나 작은 제안부터 남겨주세요.")}</p>{writeFeedback}</Empty>)}
      <div className="feedback-list">{displayedRoots.map(f=>{
        const revealed=revealedRoots.has(f.id);
        const replies=repliesByParent.get(f.id)??[];
        const displayedReplies=unansweredOnly&&!revealed
          ?replies.filter(reply=>(!reply.hidden&&!reply.deleted)||reply.id===linkedId||reply.id===revealedFeedbackId)
          :replies;
        return <Fragment key={f.id}>
          {revealed&&<p className="muted small discussion-revealed-note">{t('링크 또는 작성 결과에서 연 글')}</p>}
          <FeedbackThread feedback={f} replies={displayedReplies} data={data} project={p} busy={busy}
            act={actInDiscussion} onReport={onReport} onModerate={onModerate}/>
        </Fragment>;
      })}</div>
    {!professor&&!blocked&&<div id="project-feedback-composer" ref={composerPanel} className="composer-panel">
      <h3>{p.mine?t("주인장 메모 남기기"):t("새로운 관점 보태기")}</h3>
      <p className="form-helper composer-target-version">{t('작성 대상 · v{0}',{0:v.version})}</p>
      <FeedbackComposer key={`${p.id}:${v.version}`} data={data} project={p} version={v.version} busy={busy} act={actInDiscussion} role={selectedRole}/>
    </div>}
    {blocked&&<div className="inline-note">{t("보관·숨김 상태에서는 새 피드백과 답글을 남길 수 없어요.")}</div>}
    </section>
  </div><aside className="detail-aside">{p.mine?<section className="my-project-panel"><div className="panel-label"><Sprout size={18}/>  {t("내 아이디어 키우기")}</div><h3>{t("답변이 다음 버전의 시작이에요.")}</h3><p>{t("의견을 반영하거나, 보류·유지하는 이유를 알려주세요.")}</p><button className="button primary full" disabled={blocked||busy} onClick={onEdit}><Plus size={17}/>{t("새 버전 업데이트")}</button><button className="quiet-button full" disabled={busy||p.hidden} onClick={()=>act('archive',{projectId:p.id,archived:!p.archived})}>{p.archived?t("다시 공개하기"):t("프로젝트 보관하기")}</button></section>:professor?<section className="my-project-panel"><div className="panel-label"><Eye size={18}/>  {t("프로젝트 작성 계정")}</div><ProjectAuthor projectId={p.id} label="주인 계정 · 교수 전용" act={act}/></section>:<section className="role-panel"><div className="panel-label"><MessageCircle size={18}/>{t("관점 보태기")}</div><p>{t("어느 부분을 보았는지, 왜 그렇게 생각하는지, 어떤 제안이나 질문이 있는지 알려주세요.")}</p></section>}{!professor&&<Journey data={data}/>}<div className="small-note"><Heart size={18}/><p>{t("모든 의견에 동의할 필요는 없어요. 판단의 이유를 나누는 것도 좋은 피드백입니다.")}</p></div></aside></div></section>;
}

function FeedbackComposer({data,project,version,parent,busy,act,role=''}:{data:Snapshot;project:Detail;version:number;parent?:Feedback;busy:boolean;act:Action;role?:string}) {
  const {t,language}=useI18n();
  const key=`cham:draft:feedback:${data.me!.localKey}:${data.course!.id}:${project.id}:${version}:${parent?.id||'root'}`;
  const [content,setContent]=useState(''),[tag,setTag]=useState('기타'),[draftRole,setDraftRole]=useState(role);
  const [draft,setDraft]=useState<ReturnType<typeof openDraft>|null>(null);
  const [saving,setSaving]=useState(false);
  const ready=draft?.key===key;
  const [attempted,setAttempted]=useState(false);
  const [serverError,setServerError]=useState('');
  const [postedFeedbackId,setPostedFeedbackId]=useState<string|null>(null);
  const formRef=useRef<HTMLFormElement>(null);
  const [example,setExample]=useState(EXAMPLE_BANK['기타'][0]);

  useEffect(()=>{
    const session=openDraft(storage,key),saved=session.fields;
    const restoredTag=saved?.tag && Object.hasOwn(EXAMPLE_BANK,saved.tag) ? saved.tag : '기타';
    setContent(typeof saved.content==='string'?saved.content:'');
    setTag(restoredTag);
    setDraftRole(role || (saved.content && data.roles.some(r=>r.id===saved.role)?saved.role:''));
    setExample(randomExample(restoredTag));
    setAttempted(false);
    setServerError('');
    setPostedFeedbackId(null);
    setDraft(session);
  },[key,role]);
  useEffect(()=>{if(ready)draft.save({content,tag,role:draftRole});},[content,tag,draftRole,draft,ready]);

  const focusPostedFeedback=useCallback((id:string)=>{
    const section=formRef.current?.closest('#project-feedback');
    const target=document.getElementById('feedback-'+id);
    if(!target||!section?.contains(target))return;
    target.tabIndex=-1;
    target.focus({preventScroll:true});
    scrollToFeedback(target.id);
  },[]);
  const postedFeedbackPresent=postedFeedbackId!==null&&project.feedbacks.some(feedback=>feedback.id===postedFeedbackId);
  useEffect(()=>{
    if(!postedFeedbackId||!postedFeedbackPresent)return;
    const frame=requestAnimationFrame(()=>focusPostedFeedback(postedFeedbackId));
    return ()=>cancelAnimationFrame(frame);
  },[focusPostedFeedback,postedFeedbackId,postedFeedbackPresent]);

  function chooseTag(value:string) {
    const next=randomExample(value);
    setTag(value);
    setExample(next);
    setServerError('');
    setContent(old=>!old.trim()||isUneditedStarter(old)?localizeExample(next,language).starter:old);
  }
  function applyExample() {
    setServerError('');
    if(!tag)setTag(example.tag);
    const starter=localizeExample(example,language).starter;
    setContent(old=>!old.trim()||isUneditedStarter(old)?starter:old+'\n\n'+starter);
  }

  const root=!parent&&!project.mine;
  const count=content.replace(/\s/gu,'').length;
  const inputId='content-'+(parent?.id||'root');
  const errorId='feedback-error-'+(parent?.id||'root');
  function validationMessage(){
    if(root && isUneditedStarter(content)) return t("문장 틀의 대괄호 부분을 지금 읽은 프로젝트에 맞게 바꿔 주세요.");
    if(root && count<25) return t("피드백은 공백 제외 25자 이상 적어 주세요.");
    if(!content.trim()) return t("내용을 입력해 주세요.");
    if(content.length>1000) return t("1,000자 이내로 입력해 주세요.");
    return '';
  }

  const issue=validationMessage();
  const visibleError=(attempted&&issue)||t(serverError);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||saving||!ready)return;
    setServerError('');
    if(issue){
      setAttempted(true);
      formRef.current?.querySelector('textarea')?.focus();
      return;
    }
    const form=event.currentTarget;
    const fields={content,tag,role:draftRole};
    const requestId=draft.begin(fields);
    setSaving(true);
    try {
      const result=await act('feedback',{requestId,projectId:project.id,version,parentId:parent?.id,...fields},true,
        message=>{if(form.isConnected)setServerError(message);});
      if(!result)return;
      draft.complete(requestId,{content:'',tag:'기타',role});
      if(!form.isConnected)return;
      setAttempted(false);
      setContent('');
      setTag('기타');
      setDraftRole(role);
      setExample(randomExample('기타'));
      setPostedFeedbackId(typeof result.feedbackId==='string'?result.feedbackId:null);
    } finally {setSaving(false);}
  }

  return <form key={key} ref={formRef} className="feedback-form" aria-busy={saving} onSubmit={submit}>
    {root&&<>
      <div className="tag-options" role="radiogroup" aria-label={t("피드백 종류")}>
        {data.tags.map((tagName,i)=><button type="button" disabled={saving||!ready} role="radio" aria-checked={tag===tagName}
          tabIndex={tag===tagName||(!tag&&i===0)?0:-1} onKeyDown={event=>{
            if(!["ArrowRight","ArrowLeft","Home","End"].includes(event.key))return;
            event.preventDefault();
            const next=event.key==="Home"?0:event.key==="End"?data.tags.length-1:(i+(event.key==="ArrowRight"?1:-1)+data.tags.length)%data.tags.length;
            chooseTag(data.tags[next]);
            event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
          }} className={tag===tagName?'selected':''} key={tagName} onClick={()=>chooseTag(tagName)}>
          {i===0?<Lightbulb size={15}/>:i===1?<Search size={15}/>:<MessageCircle size={15}/>}{t(tagName)}
        </button>)}
      </div>
      <div className="writing-guide"><strong>{t("어느 부분을 보셨나요?")}</strong><span>{t("왜 그렇게 생각하나요? 어떤 제안이나 질문을 하고 싶나요?")}</span></div>
    </>}
    <label className="sr-only" htmlFor={inputId}>{parent?t("답글 내용"):project.mine?t("주인장 메모"):t("피드백 내용")}</label>
    <textarea id={inputId} name="feedback-content" aria-invalid={Boolean(visibleError)} aria-describedby={visibleError?errorId:undefined}
      value={content} readOnly={saving||!ready} maxLength={1000} rows={parent?3:5} onChange={event=>{setContent(event.target.value);setServerError('');}}
      placeholder={parent?t("질문에 답하거나 생각을 이어가 주세요."):project.mine?t("현재 고민이나 추가 설명을 남겨주세요."):t("예: 대상을 조금 더 좁히면 우선 만들 기능을 정하기 쉬울 것 같아요. 어떤 사용자부터 만나볼 계획인가요?")}/>
    <div id={errorId} role="alert">{visibleError&&<p className="form-error">{visibleError}</p>}</div>
    <div className="composer-bottom">
      <span className="muted small">{root?t("공백 제외 {0} / 최소 25자",{0:count}):t("{0} / 1,000자",{0:content.length})}</span>
      <button type="submit" className="button primary" disabled={busy||saving||!ready}>
        {busy?<LoaderCircle size={16} className="spin"/>:<MessageCircle size={16}/>}{parent?t("답글 남기기"):project.mine?t("메모 남기기"):t("피드백 남기기")}
      </button>
    </div>
    {postedFeedbackId&&postedFeedbackPresent&&<a className="text-link posted-feedback-link" href={'#feedback-'+postedFeedbackId} onClick={event=>{
      if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      event.preventDefault();
      focusPostedFeedback(postedFeedbackId);
    }}>{t('작성한 글 보기')}<ArrowUpRight size={15} aria-hidden="true"/></a>}
    {postedFeedbackId&&!postedFeedbackPresent&&<p className="form-helper" role="status">{t('글을 저장했어요. 새 피드백을 불러오면 확인할 수 있어요.')}</p>}
    {root&&<>
      <fieldset disabled={saving||!ready} style={{display:'contents'}}>
        <FeedbackExamples example={example} onRefresh={()=>setExample(randomExample(tag||'아이디어 제안',example.id))} onUse={applyExample}/>
      </fieldset>
      <p className="form-helper">{t("사람이 아니라 아이디어를 검토해 주세요. 이유와 제안을 함께 적으면 더 도움이 돼요.")}</p>
      <p className="form-helper"><Mail size={13}/>  {t("주인장이 알림을 켠 경우 새 피드백을 약 1분 단위로 묶어 메일로 알립니다.")}</p>
    </>}
  </form>;
}

function AuthorProjectsList({projects,onOpen}:{projects:StudentActivity['projects'];onOpen:(p:Pick<Project,'id'>)=>void}){
 const {t}=useI18n();
 if(!projects.length)return <p className="muted">{t("아직 올린 프로젝트가 없어요.")}</p>;
 return <ul className="author-projects-list">{projects.map(project=><li key={project.id}>
  <button type="button" className="text-link" onClick={()=>onOpen(project)}>{project.title}<ArrowUpRight size={15}/></button>
  <Badge>v{project.version}</Badge>
  {project.hidden&&<Badge color="orange">{t("숨김")}</Badge>}
  {project.archived&&<Badge>{t("보관")}</Badge>}
 </li>)}</ul>;
}

function AuthorFeedbackList({courseId,nickname,staff,busy,act,onOpen}:{courseId:string;nickname:string;staff:boolean;busy:boolean;act:Action;onOpen:(item:AuthorFeedbackEntry)=>void}){
 const {t,date}=useI18n();
 const [rows,setRows]=useState<AuthorFeedbackEntry[]|null>(null);
 const [error,setError]=useState('');
 const [pending,setPending]=useState(false);
 const load=useCallback(async(signal?:AbortSignal)=>{
  setError('');
  try{
   const params=new URLSearchParams({course:courseId,feedbackByNickname:nickname});
   if(staff)params.set('staff','1');
   const response=await fetch(`/api/workspace?${params}`,{cache:'no-store',signal});
   const result=await response.json();
   if(!response.ok)throw new Error(result.error || '피드백을 불러오지 못했어요.');
   setRows(result.rows);
  }catch(error){
   if(!signal?.aborted)setError((error as Error).message);
  }
 },[courseId,nickname,staff]);
 useEffect(()=>{
  const controller=new AbortController();
  void load(controller.signal);
  return ()=>controller.abort();
 },[load]);
 async function react(item:AuthorFeedbackEntry){
  setPending(true);setError('');
  try{
   const result=await act('helpful-feedback',{feedbackId:item.id,helpful:!item.helpfulByMe});
   if(result)await load();
   else setError('도움됐어요를 저장하지 못했어요. 다시 시도해 주세요.');
  }finally{setPending(false);}
 }
 return <div className="author-feedback-list">
  {error&&<div role="alert"><p className="form-error">{t(error)}</p><button className="button" onClick={()=>void load()}>{t("다시 시도")}</button></div>}
  {!rows&&!error&&<p role="status">{t("피드백을 불러오는 중…")}</p>}
  {rows?.length===0&&<p className="muted">{t("이 닉네임이 작성한 공개 피드백이 없어요.")}</p>}
  {rows?.map(item=><article className="activity-item" key={item.id}>
    <div className="section-heading"><h3><button type="button" className="text-link" onClick={()=>onOpen(item)}>{item.projectTitle}<ArrowUpRight size={15}/></button></h3>
    <span className="muted small">v{item.version} · {date(item.createdAt)}</span></div>
    <p>{item.content}</p>
    <div className="comment-actions">
      {item.canReact?<button type="button" className="helpful-button" aria-pressed={item.helpfulByMe} disabled={busy||pending} onClick={()=>void react(item)}>
        <Heart size={15} fill={item.helpfulByMe?'currentColor':'none'} aria-hidden="true"/>{t("도움됐어요 {0}개",{0:item.helpfulCount})}
      </button>:<Badge color="blue"><Heart size={14}/>{t("도움됐어요 {0}개",{0:item.helpfulCount})}</Badge>}
    </div>
  </article>)}
 </div>;
}

function HelpfulReceived({feedback,showZero=false}:{feedback:Feedback;showZero?:boolean}){
 const {t}=useI18n();
 if(!feedback.mine || (!showZero && !feedback.helpfulCount)) return null;
 return <>
  <Badge color="blue"><Heart size={13}/>{t("도움됐어요 {0}개",{0:feedback.helpfulCount||0})}</Badge>
  {feedback.helpfulByOwner && <Badge color="green">{t("주인장에게 도움됨")}</Badge>}
 </>;
}

function FeedbackThread({feedback:f,replies,data,project:p,busy,act,onReport,onModerate}:{feedback:Feedback;replies:Feedback[];data:Snapshot;project:Detail;busy:boolean;act:Action;onReport:(f:Feedback)=>void;onModerate:(f:Feedback)=>void}) { const {t,language,date:shortDate}=useI18n();
  const [replying,setReplying]=useState(false),[editing,setEditing]=useState(false),[edit,setEdit]=useState(f.content);const r=data.roles.find(r=>r.id===f.role),professor=data.me!.role==='admin';
  return <article id={`feedback-${f.id}`} className={`feedback-thread ${f.kind==='memo'?'owner-memo':''}`}><div className="feedback-header"><div className="flex-row"><span className={`comment-avatar ${f.isOwner?'owner':''}`}>{f.isOwner?<Sprout size={18}/>:<MessageCircle size={17}/>}</span><strong>{f.isOwner?t('프로젝트 주인장'):f.nickname}</strong><Badge>v{f.version}</Badge>{f.kind==='memo'&&<Badge color="blue">{t("주인장 메모")}</Badge>}</div><time>{shortDate(f.createdAt)}{f.editedAt?t(" · 수정됨"):''}</time></div>
    {f.tag&&<div className="feedback-tags"><Badge>{t(f.tag)}</Badge>{r&&<Badge color={r.color}>{roleIcon(r.id)}{t(r.name)}</Badge>}</div>}
    {editing?<form onSubmit={async e=>{e.preventDefault();if(await act('edit-feedback',{feedbackId:f.id,content:edit}))setEditing(false);}}><label className="sr-only" htmlFor={`edit-${f.id}`}>{t("수정할 내용")}</label><textarea id={`edit-${f.id}`} value={edit} onChange={e=>setEdit(e.target.value)} maxLength={1000} rows={4}/><div className="button-row"><button type="button" className="button" onClick={()=>setEditing(false)}>{t("취소")}</button><button className="button primary" disabled={busy}>{t("수정 저장")}</button></div></form>:<p className={`feedback-content ${f.deleted||f.hidden?'muted':''}`}>{f.hidden||f.deleted?t(f.content):f.content}</p>}
    {professor&&!f.deleted&&<ProjectAuthor key={String(f.hidden)} projectId={p.id} feedbackId={f.id} label="작성 계정 확인 · 교수 전용" act={act}/>}
    {!f.deleted&&!f.hidden&&<>{(f.reason||f.linkedVersions.length>0)&&<div className="review-result"><div className="flex-row"><Sprout size={15}/><strong>{t(data.reviews[f.review])}</strong>{f.linkedVersions.map(v=><Badge key={v} color="green">v{v}{t("에 반영됨")}</Badge>)}</div>{f.reason&&<p>{f.reason}</p>}</div>}
    <div className="comment-actions">
    {!professor&&!f.mine&&f.kind==='feedback'&&!p.hidden&&!p.archived?
     <button type="button" className="helpful-button" aria-pressed={Boolean(f.helpfulByMe)} disabled={busy} onClick={()=>act('helpful-feedback',{feedbackId:f.id,helpful:!f.helpfulByMe})}>
      <Heart size={15} fill={f.helpfulByMe?'currentColor':'none'} aria-hidden="true"/>
      {f.helpfulCount===undefined?t("도움됐어요"):t("도움됐어요 {0}개",{0:f.helpfulCount})}
     </button>:!f.mine&&f.kind==='feedback'&&(f.helpfulCount??0)>0&&
     <Badge color="blue"><Heart size={13} aria-hidden="true"/>{t("도움됐어요 {0}개",{0:f.helpfulCount})}</Badge>}
    <HelpfulReceived feedback={f}/>
    {f.canReply&&<button onClick={()=>setReplying(!replying)}><MessageCircle size={14}/>{replying?t("답글 접기"):t("답글 남기기")}</button>}{f.mine&&!p.archived&&!p.hidden&&<><button onClick={()=>{setEdit(f.content);setEditing(!editing);}}>{t("수정")}</button><button disabled={busy} onClick={()=>{if(window.confirm(t("이 글을 삭제할까요? 이미 발송된 메일은 회수되지 않습니다.")))act('delete-feedback',{feedbackId:f.id});}}>{t("삭제")}</button></>}{!f.mine&&!professor&&<button onClick={()=>onReport(f)}><Flag size={13}/>{t("신고")}</button>}</div>
    {p.mine&&f.kind==='feedback'&&!p.hidden&&!p.archived&&<ReviewForm key={`${f.review}:${f.reason}`} feedback={f} reviews={data.reviews} busy={busy} act={act}/>}</>}
    {professor&&<button className="quiet-button" disabled={busy} onClick={()=>onModerate(f)}><Eye size={14}/>{f.hidden?t("피드백 다시 공개"):t("피드백 숨김")}</button>}
    {replies.length>0&&<div className="replies">{replies.map(c=><Reply key={c.id} feedback={c} project={p} busy={busy} act={act} professor={professor} onReport={onReport} onModerate={onModerate}/>)}</div>}
    {replying&&f.canReply&&<div className="reply-form"><FeedbackComposer data={data} project={p} version={f.version} parent={f} busy={busy} act={act}/></div>}
  </article>;
}

function Reply({feedback:f,project:p,busy,act,professor,onReport,onModerate}:{feedback:Feedback;project:Detail;busy:boolean;act:Action;professor:boolean;onReport:(f:Feedback)=>void;onModerate:(f:Feedback)=>void}) { const {t,language,date:shortDate}=useI18n();const [editing,setEditing]=useState(false),[content,setContent]=useState(f.content);return <div className="reply" id={`feedback-${f.id}`}><div className="flex-row"><strong>{f.isOwner&&<Sprout size={14}/ >}{f.isOwner?t('프로젝트 주인장'):f.nickname}</strong><time>{shortDate(f.createdAt)}{f.editedAt?t(" · 수정됨"):''}</time></div>{editing?<form onSubmit={async e=>{e.preventDefault();if(await act('edit-feedback',{feedbackId:f.id,content}))setEditing(false);}}><label className="sr-only" htmlFor={`edit-${f.id}`}>{t("답글 수정")}</label><textarea id={`edit-${f.id}`} value={content} onChange={e=>setContent(e.target.value)} maxLength={1000}/><div className="button-row"><button type="button" className="button" onClick={()=>setEditing(false)}>{t("취소")}</button><button className="button primary" disabled={busy}>{t("수정 저장")}</button></div></form>:<p className={f.deleted||f.hidden?'muted':''}>{f.hidden||f.deleted?t(f.content):f.content}</p>}{!f.deleted&&!f.hidden&&<div className="comment-actions">{f.mine&&!p.archived&&!p.hidden&&<><button onClick={()=>setEditing(true)}>{t("수정")}</button><button disabled={busy} onClick={()=>{if(window.confirm(t("이 답글을 삭제할까요?")))act('delete-feedback',{feedbackId:f.id});}}>{t("삭제")}</button></>}{!f.mine&&!professor&&<button onClick={()=>onReport(f)}>{t("신고")}</button>}</div>}{professor&&!f.deleted&&<ProjectAuthor key={String(f.hidden)} projectId={p.id} feedbackId={f.id} label="작성 계정 · 교수 전용" act={act}/>} {professor&&<button className="quiet-button" onClick={()=>onModerate(f)}>{f.hidden?t("다시 공개"):t("숨김")}</button>}</div>;}

function ReviewForm({feedback:f,reviews,busy,act}:{feedback:Feedback;reviews:Record<string,string>;busy:boolean;act:Action}) { const {t,language,date:shortDate}=useI18n(); const [status,setStatus]=useState(f.review),[reason,setReason]=useState(f.reason);return <details className="review-form"><summary><Sprout size={16}/>{t("이 의견 검토하기")} <span>{t(reviews[f.review])}</span></summary><form onSubmit={e=>{e.preventDefault();act('review',{feedbackId:f.id,review:status,reason});}}><label>{t("검토 결과")}<select value={status} onChange={e=>setStatus(e.target.value)}>{Object.entries(reviews).map(([id,name])=><option key={id} value={id}>{t(name)}</option>)}</select></label>{status!=='pending'&&<label>{t("어떻게 판단했나요?")}<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={1000} rows={3} required placeholder={t("반영 방향이나, 지금은 보류·유지하는 이유를 알려주세요.")}/></label>}<p className="form-helper">{t("‘반영할게요’는 계획이에요. 새 버전에 이 의견을 연결하면 반영 완료로 표시돼요.")}</p><button className="button compact" disabled={busy||(status!=='pending'&&!reason.trim())}>{t("검토 결과 저장")}</button></form></details>; }

const projectVersionLinkFields=[['mvpUrl','MVP 링크','MVP'],['githubUrl','GitHub 링크','GitHub'],['reference','기타 링크','기타']] as const;

function ProjectForm({data,initial,busy,onSave}:{data:Snapshot;initial:Detail|null;busy:boolean;onSave:(values:any)=>Promise<any>}) { const {t,language,date:shortDate}=useI18n();
  const base=initial?.versions.find(v=>v.version===initial.version),key=`cham:draft:project:${data.me!.localKey}:${data.course!.id}:${initial?.id||'new'}:${base?.version||0}`;
  const defaults={title:base?.title||'',audience:base?.audience||'',solution:base?.solution||'',question:base?.question||'',
    reference:base?.reference||'',mvpUrl:base?.mvpUrl||'',githubUrl:base?.githubUrl||'',changelog:'',sos:initial?.sos||false,feedbackIds:[] as string[]};
  const [fields,setFields]=useState(defaults),[removedLinks,setRemovedLinks]=useState(0);
  const [draft,setDraft]=useState<ReturnType<typeof openDraft>|null>(null);
  const [saving,setSaving]=useState(false);
  const ready=draft?.key===key;
  const feedbackLinks=useRef<HTMLFieldSetElement>(null);
  const linkable=initial?.feedbacks.filter(isLinkableFeedback)??[];
  useEffect(()=>{
    const session=openDraft(storage,key);
    const restored=restoreProjectDraft(defaults,session.fields,linkable);
    setFields(restored.fields);
    setRemovedLinks(restored.removed);
    setDraft(session);
  },[key]);
  useEffect(()=>{if(ready)draft.save(fields);},[fields,draft,ready]);
  const field=(name:string,value:any)=>setFields(f=>({...f,[name]:value}));
  const isPlanned=(f:Feedback)=>f.review==='accept'&&f.linkedVersions.length===0;
  const planned=linkable.filter(isPlanned);
  const groups=[
    {label:"반영하겠다고 표시한 의견", feedbacks:planned},
    {label:"그 외 피드백", feedbacks:linkable.filter(f=>!isPlanned(f))},
  ];
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!ready||busy||saving)return;
    const requestId=draft.begin(fields);
    setSaving(true);
    try {
      const result=await onSave({...fields,projectId:initial?.id,baseVersion:base?.version,requestId});
      if(result)draft.complete(requestId);
    } finally {setSaving(false);}
  }
  return <form className="project-form" aria-busy={saving} onSubmit={submit}>
  <fieldset disabled={saving||!ready} style={{display:'contents'}}>
  <p className="muted">{initial?t("어떤 생각이 달라졌나요? 변경한 내용과 이유를 남겨주세요."):t("완성된 기획서가 아니어도 괜찮아요. 지금 고민을 펼쳐주세요.")}</p>
  {removedLinks>0&&<p role="status" className="inline-note">{t("임시 저장한 피드백 중 더 이상 공개되지 않는 {0}건은 연결에서 제외했어요.",{0:removedLinks})}</p>}
  {base&&<div className="version-basis muted">
    <span>{t("기준 버전 v{0} · 작성 중 v{1}",{0:base.version,1:base.version+1})}</span>
    {planned.length>0&&<button type="button" className="text-link" onClick={()=>feedbackLinks.current?.focus()}>{t("반영 예정 의견 {0}개 보기",{0:planned.length})}</button>}
  </div>}
  <label>{t("프로젝트 제목")}<input name="project-title" value={fields.title} maxLength={100} required onChange={e=>field('title',e.target.value)} placeholder={t("어떤 아이디어인가요?")}/></label>{[['audience',t("누구의 어떤 문제인가요?"),t("사용 대상과 해결하려는 불편을 적어주세요.")],['solution',t("어떻게 해결하려 하나요?"),t("핵심 기능이나 서비스 흐름을 적어주세요.")],['question',t("지금 어떤 의견이 필요한가요?"),t("가장 고민되는 부분을 질문해보세요.")]].map(([id,label,placeholder])=><label key={id}>{label}<textarea name={id} rows={3} value={(fields as any)[id]} maxLength={2000} required onChange={e=>field(id,e.target.value)} placeholder={placeholder}/></label>)}
  <fieldset className="project-reference-fields">
    <legend>{t("프로젝트 링크")} <span className="optional">{t("선택")}</span></legend>
    {projectVersionLinkFields.map(([name,label])=><label key={name}>{t(label)}
      <input name={name} type="url" maxLength={2000} value={fields[name]} onChange={e=>field(name,e.target.value)} placeholder="https://"/>
    </label>)}
  </fieldset>
  <label className="checkbox-row sos-checkbox"><input type="checkbox" checked={fields.sos} onChange={e=>field('sos',e.target.checked)}/><span><strong>{t("SOS! 새로운 관점이 필요해요.")}</strong><small>{t("맑눈광 모드에서 이 프로젝트를 만날 수 있어요.")}</small></span></label>
  {initial&&<>
    <label>{t("이번 버전의 패치노트")}<textarea name="changelog" value={fields.changelog} onChange={e=>field('changelog',e.target.value)} rows={3} maxLength={2000} required placeholder={t("무엇을 왜 바꿨나요?")}/></label>
    <fieldset className="link-feedbacks" ref={feedbackLinks} tabIndex={-1}>
      <legend>{t("어떤 의견이 도움이 됐나요?")} <span className="optional">{t("선택")}</span></legend>
      {linkable.length>0&&<p className="muted small">{t("‘반영할게요’는 계획이에요. 새 버전에 이 의견을 연결하면 반영 완료로 표시돼요.")}</p>}
      {groups.filter(group=>group.feedbacks.length>0).map(group=><div className="version-feedback-group" key={group.label}>
        <h3>{t(group.label)}</h3>
        {group.feedbacks.map(f=><label className="checkbox-row" key={f.id}>
          <input type="checkbox" checked={fields.feedbackIds.includes(f.id)} onChange={e=>field('feedbackIds',e.target.checked?[...fields.feedbackIds,f.id]:fields.feedbackIds.filter(id=>id!==f.id))}/>
          <span>
            <small>{f.isOwner?t('프로젝트 주인장'):f.nickname} · v{f.version}</small>
            <span className="version-feedback-status">
              <Badge color={isPlanned(f)?'blue':''}>{t(data.reviews[f.review]??data.reviews.pending)}</Badge>
              {[...f.linkedVersions].sort((a,b)=>b-a).map(v=><Badge key={v} color="green">v{v}{t("에 반영됨")}</Badge>)}
            </span>
            <span>{f.content.slice(0,120)}</span>
          </span>
        </label>)}
      </div>)}
      {linkable.length===0&&<p className="muted small">{t("아직 연결할 피드백이 없어요. 스스로 개선한 내용도 공개할 수 있어요.")}</p>}
    </fieldset>
  </>}
  <p className="form-helper">{t("이름·학번·개인정보가 본문이나 참고 링크에 드러나지 않도록 확인해 주세요. 임시 작성 내용은 현재 기기에 저장됩니다.")}</p><button className="button primary full" type="submit" disabled={busy||saving||!ready}>{busy?<LoaderCircle size={17} className="spin"/>:<Sprout size={18}/ >}{initial?t("v{0} 업데이트 공개",{0:initial.version+1}):t("내 프로젝트 공개")}</button>
  </fieldset></form>;
}

function AdminPanel({data,busy,rosterReady,act,onStudentIdentity,onStudentFeedback,onStudentProjects,onProject,onModerate}:{data:Snapshot;busy:boolean;rosterReady:boolean;act:Action;onStudentIdentity:(nickname:string)=>void;onStudentFeedback:(nickname:string)=>void;onStudentProjects:(nickname:string)=>void;onProject:(p:Pick<Project,'id'>)=>void;onModerate:(projectId:string,feedbackId:string|undefined,hidden:boolean)=>void}) { const {t,language}=useI18n();const a=data.admin!;
const [rosterRevision,setRosterRevision]=useState(0);
const courseId=data.course?.id;
const activity=a.officialActivity ?? {hasRoster:false,rosterCount:0,issues:{noAccount:0,inactive:0,unmatched:0}};
const privacyKey=[courseId,rosterRevision].join(':');
const titleOrder=new Intl.Collator(language==='zh'?'zh-CN':language==='en'?'en-US':'ko-KR',{numeric:true});
const projects=[...a.projects].sort((left,right)=>titleOrder.compare(left.title,right.title)||left.id.localeCompare(right.id));
return <section className="admin-page"><div className="page-heading"><Badge color="blue"><ShieldCheck size={15}/>  {t("퍼실리테이터")}</Badge><h1>{t("대화가 잘 이어지도록.")}</h1><p>{t("신고와 공개 상태, 메일 알림을 관리하세요.")}</p></div><div className="admin-summary"><div><small>{t("강의 초대코드")}</small><strong>{a.code}</strong></div><div><small>{t("관리자 · 발신 주소")}</small><strong>{a.emailFrom}</strong></div><div><small>{t("메일 모드")}</small><strong>{a.transport==='preview'?t("미리보기 · 외부 발송 없음"):a.transport}</strong></div></div>
  {data.courseActivity!==undefined&&<CourseActivitySummary activity={data.courseActivity}/>}
  {rosterReady&&courseId&&<StudentLookup key={'lookup:'+privacyKey} courseId={courseId} busy={busy} act={act} onStudent={onStudentIdentity}/>}
  {a.studentActivity && <StudentActivityReport key={'activity:'+courseId} rows={a.studentActivity} busy={busy || !rosterReady}
    rosterCount={activity.rosterCount} onStudent={onStudentIdentity} onFeedback={onStudentFeedback} onProjects={onStudentProjects}
    onProject={onProject} onVisibility={project=>onModerate(project.id,undefined,!project.hidden)}
    tools={rosterReady && courseId && <RosterWorkbookActions courseId={courseId} hasRoster={activity.hasRoster} busy={busy}
      act={act} onReplace={()=>setRosterRevision(revision=>revision+1)}/>}/>}
  {a.studentActivity && <ParticipationReport rows={a.studentActivity} busy={busy || !rosterReady} rosterCount={activity.rosterCount}
    onStudent={onStudentIdentity} onFeedback={onStudentFeedback} onProjects={onStudentProjects}
    preview={rosterReady && courseId && activity.hasRoster && <ReminderPreviewPanel key={privacyKey} courseId={courseId} busy={busy} act={act}/>}/>}
  {rosterReady && courseId && <OfficialIssues key={privacyKey} courseId={courseId} activity={activity} busy={busy} act={act} onStudent={onStudentIdentity}/>}
  <section className="admin-section project-visibility" aria-labelledby="project-visibility-title">
    <h2 id="project-visibility-title"><Eye size={20}/>{t("프로젝트 공개 관리")}</h2>
    {projects.length>0&&<div key={courseId} className="student-activity-scroll" tabIndex={0} role="region" aria-labelledby="project-visibility-title">
      {projects.map(p=><div className="admin-project-row" key={p.id}>
        <div className="visibility-project-label">
          <button className="text-link" onClick={()=>onProject(p)}>{p.title}<ArrowUpRight size={15}/></button>
          <span className="muted small">{p.ownerNickname||'—'} · {t("피드백 {0}개",{0:p.feedbackCount})}</span>
        </div>
        <div className="flex-row">
          {p.hidden&&<Badge color="orange">{t("숨김")}</Badge>}{p.archived&&<Badge>{t("보관")}</Badge>}
          <button className="quiet-button" onClick={()=>onModerate(p.id,undefined,!p.hidden)}>{p.hidden?t("다시 공개"):t("숨김")}</button>
        </div>
      </div>)}
    </div>}
  </section>
  {courseId&&<FacilitatorInbox key={'inbox:'+courseId} courseId={courseId} busy={busy}
    act={act} onProject={onProject} onStudent={onStudentIdentity}/>}
  {courseId&&<FacilitatorMail key={'mail:'+courseId} courseId={courseId} busy={busy}
    act={act} mailQuota={a.mailQuota} transport={a.transport}/>}
 </section>;
}
function Modal({title,onClose,wide,children}:{title:string;onClose:()=>void;wide?:boolean;children:ReactNode}) { const {t}=useI18n();const dialog=useRef<HTMLDialogElement>(null);useEffect(()=>{const previous=document.activeElement as HTMLElement|null;dialog.current?.showModal();const old=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=old;previous?.focus();};},[]);return <dialog ref={dialog} className={`modal ${wide?'wide':''}`} aria-labelledby="modal-title" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal-inner"><div className="modal-heading"><h2 id="modal-title">{title}</h2><button type="button" className="icon-button" aria-label={t("닫기")} onClick={onClose}><X size={21} aria-hidden="true"/></button></div>{children}</div></dialog>;}
function SimpleForm({label,placeholder,button,busy,onSubmit,multiline,children}:{label:string;placeholder?:string;button:string;busy:boolean;onSubmit:(value:string)=>void;multiline?:boolean;children?:ReactNode}) { const {t,language,date:shortDate}=useI18n();const [value,setValue]=useState('');return <form className="simple-form" onSubmit={e=>{e.preventDefault();onSubmit(value);}}>{children}<label>{label}{multiline?<textarea value={value} onChange={e=>setValue(e.target.value)} required maxLength={1000} rows={4}/>:<input value={value} onChange={e=>setValue(e.target.value)} required maxLength={80} placeholder={placeholder}/>}</label><button className="button primary full" disabled={busy||!value.trim()}>{busy?<LoaderCircle className="spin" size={17}/>:null}{button}</button></form>;}
