import { DatabaseSync } from 'node:sqlite';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { migrate,migrateCourseSchedule,createEvolution,REPORT_EMAIL } from './evolution.mjs';
import {courseSummary} from './course-schedule.mjs';
import {migrateCommunity,migrateMailInterval,createCommunity,HELPFULNESS_DDL} from './community.mjs';
import {migrateLocalProjects} from './project-migration.mjs';
import {friendlyNickname} from './nicknames.mjs';
import {isUneditedStarter} from './feedback-examples.mjs';
import {migrateMailPolicy,createMailPolicy} from './mail-policy.mjs';
import {PROJECT_REGISTRATION_REMINDER_MAIL} from './mail-content.mjs';
import {summarizeReceivedFeedback} from './received-feedback-work.mjs';
import {OFFICIAL_ROSTER_DDL,createOfficialRoster} from './official-roster.mjs';
import {createFacilitatorInbox} from './facilitator-inbox.mjs';
import {CORRECTION_DDL,CORRECTION_PENDING_INDEX,CORRECTION_HISTORY_INDEX,CORRECTION_APPROVAL_INDEX,STUDENT_NUMBER_CORRECTION_MAIL,createStudentNumberCorrections,migrateStudentNumberCorrectionReason} from './student-number-corrections.mjs';

export const ADMIN_EMAIL = process.env.ADMIN_EMAIL?.trim() || 'professor@example.test';
export const MAIL_FROM = process.env.MAIL_FROM || ADMIN_EMAIL;
export const ROLES = [
  { id: 'user', name: '사용자 대변인', question: '이 사용자가 실제로 겪는 문제일까요?', color: 'blue' },
  { id: 'detective', name: '허점 탐정', question: '어떤 상황에서 계획이 잘 작동하지 않을까요?', color: 'purple' },
  { id: 'coach', name: '실행 코치', question: '가장 먼저 확인하거나 만들어볼 것은 무엇일까요?', color: 'green' },
  { id: 'connector', name: '연결 수집가', question: '비교해보면 도움이 될 사례가 있나요?', color: 'orange' }
];
export const TAGS = ['아이디어 제안', '허점·질문', '기타'];
export const REVIEWS = { pending: '검토 중', accept: '반영할게요', defer: '다음에 검토할게요', keep: '이번에는 유지할게요' };
export class AppError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const check = (value, message, status = 400) => { if (!value) throw new AppError(message, status); };
const hash = value => createHash('sha256').update(value).digest('hex');
const uid = () => randomUUID();
const text = (value, name, max, min = 1) => { check(typeof value === 'string', `${name}을 입력해 주세요.`); const result = value.trim(); check(result.length >= min && result.length <= max, `${name}은 ${min}~${max}자로 입력해 주세요.`); return result; };
function optionalProjectUrl(value, previous='') {
  if (value===undefined) return previous;
  const link=typeof value==='string' ? value.trim() : '';
  if (!link) return '';
  let url;
  try { url=new URL(link); } catch { throw new AppError('참고 링크는 https:// 또는 http:// 주소로 입력해 주세요.'); }
  check(['https:','http:'].includes(url.protocol)&&link.length<=2000,'안전한 웹 주소를 입력해 주세요.');
  return link;
}
const stamp = () => Date.now();

export function createStore(path, { seed = true } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,role TEXT NOT NULL CHECK(role IN ('student','admin')),language TEXT NOT NULL DEFAULT 'ko');
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES profiles(id),csrf TEXT NOT NULL,expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS courses(id TEXT PRIMARY KEY,name TEXT NOT NULL,term TEXT NOT NULL,code_hash TEXT NOT NULL,spotlight TEXT);
    ${OFFICIAL_ROSTER_DDL}
    ${CORRECTION_DDL};
    ${CORRECTION_PENDING_INDEX};
    ${CORRECTION_HISTORY_INDEX};
    ${CORRECTION_APPROVAL_INDEX};
    CREATE TABLE IF NOT EXISTS memberships(user_id TEXT REFERENCES profiles(id),course_id TEXT REFERENCES courses(id),nickname TEXT NOT NULL,mail_enabled INTEGER NOT NULL DEFAULT 1,consent_at INTEGER,active INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(user_id,course_id),UNIQUE(course_id,nickname));
    CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,course_id TEXT NOT NULL REFERENCES courses(id),owner_id TEXT NOT NULL REFERENCES profiles(id),sos INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,hidden INTEGER NOT NULL DEFAULT 0,current_version INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS project_reading(user_id TEXT NOT NULL REFERENCES profiles(id), project_id TEXT NOT NULL REFERENCES projects(id), last_draw_day TEXT, reviewed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id,project_id));
    CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),version INTEGER NOT NULL,title TEXT NOT NULL,audience TEXT NOT NULL,solution TEXT NOT NULL,question TEXT NOT NULL,reference TEXT NOT NULL DEFAULT '',changelog TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,mvp_url TEXT NOT NULL DEFAULT '',github_url TEXT NOT NULL DEFAULT '',UNIQUE(project_id,version));
    CREATE TABLE IF NOT EXISTS feedbacks(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,version INTEGER NOT NULL,author_id TEXT NOT NULL REFERENCES profiles(id),nickname TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('feedback','reply','memo')),parent_id TEXT REFERENCES feedbacks(id),tag TEXT,role TEXT,content TEXT NOT NULL,review TEXT NOT NULL DEFAULT 'pending',reason TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,edited_at INTEGER,deleted INTEGER NOT NULL DEFAULT 0,hidden INTEGER NOT NULL DEFAULT 0,FOREIGN KEY(project_id,version) REFERENCES versions(project_id,version));
    ${HELPFULNESS_DDL}
    CREATE TABLE IF NOT EXISTS likes(project_id TEXT REFERENCES projects(id),user_id TEXT REFERENCES profiles(id),created_at INTEGER NOT NULL,PRIMARY KEY(project_id,user_id));
    CREATE TABLE IF NOT EXISTS version_links(version_id TEXT REFERENCES versions(id),feedback_id TEXT REFERENCES feedbacks(id),PRIMARY KEY(version_id,feedback_id));
    CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,feedback_id TEXT REFERENCES feedbacks(id),recipient_id TEXT REFERENCES profiles(id),course_id TEXT REFERENCES courses(id),type TEXT NOT NULL DEFAULT 'feedback',status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,payload TEXT,provider_id TEXT,last_error TEXT,created_at INTEGER NOT NULL,first_attempt_at INTEGER,updated_at INTEGER NOT NULL,UNIQUE(feedback_id,recipient_id,type));
    CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,reporter_id TEXT REFERENCES profiles(id),course_id TEXT REFERENCES courses(id),project_id TEXT REFERENCES projects(id),feedback_id TEXT REFERENCES feedbacks(id),reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',resolved_by TEXT REFERENCES profiles(id),created_at INTEGER NOT NULL,resolved_at INTEGER);
    CREATE TABLE IF NOT EXISTS requests(user_id TEXT,request_id TEXT,operation TEXT,fingerprint TEXT,result TEXT,PRIMARY KEY(user_id,request_id));
    CREATE TABLE IF NOT EXISTS rate_limits(bucket TEXT PRIMARY KEY,start_at INTEGER NOT NULL,count INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS moderation_log(id TEXT PRIMARY KEY,admin_id TEXT REFERENCES profiles(id),target_id TEXT,kind TEXT,hidden INTEGER,reason TEXT,created_at INTEGER);
    CREATE INDEX IF NOT EXISTS projects_course ON projects(course_id,archived,hidden,updated_at);
    CREATE INDEX IF NOT EXISTS feedback_project ON feedbacks(project_id,version,created_at);
    CREATE INDEX IF NOT EXISTS feedback_parent ON feedbacks(parent_id);
    CREATE INDEX IF NOT EXISTS feedback_author ON feedbacks(author_id,created_at);
    CREATE INDEX IF NOT EXISTS notification_status ON notifications(status,updated_at);
  `);
  migrate(db);
  migrateCourseSchedule(db);
  migrateCommunity(db);
  migrateMailInterval(db);
  migrateStudentNumberCorrectionReason(db);
  migrateMailPolicy(db);
  migrateLocalProjects(db);
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const one = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  function transaction(fn) { db.exec('BEGIN IMMEDIATE'); try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; } }
  function rate(bucket, limit = 30) {
    const now = stamp(), old = one('SELECT * FROM rate_limits WHERE bucket=?', bucket);
    if (!old || now - old.start_at > 60000) run('INSERT OR REPLACE INTO rate_limits VALUES(?,?,1)', bucket, now);
    else { check(old.count < limit, '잠시 쉬었다가 다시 시도해 주세요. 작성한 내용은 남겨둘게요.', 429); run('UPDATE rate_limits SET count=count+1 WHERE bucket=?', bucket); }
  }
  const member = (user, course) => { const m = one("SELECT * FROM memberships WHERE user_id=? AND course_id=? AND active=1 AND status='active'", user.id, course); check(m, '참여 중인 강의에서만 이용할 수 있어요. 이용정지·탈퇴 상태라면 담당 교수에게 문의해 주세요.', 403); return m; };
  const admin = (user, course) => { member(user, course); check(user.role === 'admin' && one('SELECT owner_id FROM courses WHERE id=?',course)?.owner_id === user.id, '담당 교수 전용 기능입니다.', 403); };
  function projectFor(user, id, { write = false, courseId = null } = {}) {
    const p = courseId===null?one('SELECT * FROM projects WHERE id=?',id):one('SELECT * FROM projects WHERE id=? AND course_id=?',id,courseId);
    check(p, '프로젝트를 찾을 수 없어요.', 404); member(user, p.course_id);
    check(!p.hidden || p.owner_id === user.id || user.role === 'admin', '현재 공개되지 않은 프로젝트예요.', 404);
    check(!p.archived || p.owner_id === user.id || user.role === 'admin', '보관된 프로젝트예요.', 404);
    if (write) check(!p.hidden && !p.archived, '보관·숨김 상태에서는 새 활동을 등록할 수 없어요.', 409);
    return p;
  }
  function feedbackFor(user, id, options = {}) { const f = one('SELECT * FROM feedbacks WHERE id=?', id); check(f, '피드백을 찾을 수 없어요.', 404); const p = projectFor(user, f.project_id, options); check(!f.hidden || user.role === 'admin' || p.owner_id === user.id, '공개되지 않은 피드백입니다.', 404); return { f, p }; }
  function nickname(user, course) { return member(user, course).nickname; }
  function safeFeedback(f, user, p, linkedVersions, showAuthor = false) {
    const effectiveHidden=Boolean(f.hidden || (user.role!=='admin' && (p.hidden || f.parent_hidden)));
    const masked = Boolean(f.deleted || effectiveHidden);
    return { id: f.id, projectId: f.project_id, version: f.version, nickname: f.author_id === p.owner_id ? '프로젝트 주인장' : f.nickname, isOwner: f.author_id === p.owner_id,
      kind: f.kind, parentId: f.parent_id, tag: masked ? null : f.tag, role: masked ? null : f.role, content: masked ? (effectiveHidden ? '블라인드 처리된 피드백입니다. 담당 교수가 검토합니다.' : '삭제된 피드백입니다.') : f.content,
      review: masked ? 'pending' : f.review, reason: masked ? '' : f.reason, createdAt: f.created_at, editedAt: f.edited_at, deleted: Boolean(f.deleted), hidden: effectiveHidden,
      mine: f.author_id === user.id, canReply: !masked && f.kind === 'feedback' && user.role !== 'admin' && !p.archived && !p.hidden && [p.owner_id, f.author_id].includes(user.id), linkedVersions: masked ? [] : linkedVersions,
      ...(showAuthor && user.role === 'admin' && !f.deleted ? { authorEmail:f.author_email, authorStudentNumber:f.author_student_number, ...(f.hidden ? { adminContent:f.content } : {}) } : {}) };
  }
  function card(p, user) {
    const v = one('SELECT * FROM versions WHERE project_id=? AND version=?', p.id, p.current_version);
    return { id: p.id, title: p.hidden&&user.role!=='admin'?'블라인드 검토 중인 프로젝트':v.title, audience:p.hidden&&user.role!=='admin'?'':v.audience, question:p.hidden&&user.role!=='admin'?'':v.question, version: p.current_version, sos: Boolean(p.sos), mine: p.owner_id === user.id,
      archived: Boolean(p.archived), hidden: Boolean(p.hidden), updatedAt: p.updated_at,
      likes: one('SELECT count(*) n FROM likes WHERE project_id=?', p.id).n,
      reviewed: Boolean(one('SELECT reviewed FROM project_reading WHERE user_id=? AND project_id=?',user.id,p.id)?.reviewed),
      liked: Boolean(one('SELECT 1 FROM likes WHERE project_id=? AND user_id=?', p.id, user.id)),
      feedbackCount: one("SELECT count(*) n FROM feedbacks WHERE project_id=? AND version=? AND kind='feedback' AND deleted=0 AND hidden=0", p.id, p.current_version).n };
  }
  function listCards(user, course, includeHidden = false) {
    const byVersion=includeHidden?'':',version';
    const rows = all(`SELECT p.*,v.title,v.audience,v.question,coalesce(l.n,0) like_total,coalesce(f.n,0) feedback_total,personal.user_id liked_by_me,reading.reviewed${includeHidden?',owner.nickname AS owner_nickname':''}
      FROM projects p JOIN versions v ON v.project_id=p.id AND v.version=p.current_version
      LEFT JOIN (SELECT project_id,count(*) n FROM likes GROUP BY project_id) l ON l.project_id=p.id
      LEFT JOIN (SELECT project_id${byVersion},count(*) n FROM feedbacks WHERE kind='feedback' AND deleted=0 AND hidden=0 GROUP BY project_id${byVersion}) f ON f.project_id=p.id${includeHidden?'':' AND f.version=p.current_version'}
      ${includeHidden?'LEFT JOIN memberships owner ON owner.course_id=p.course_id AND owner.user_id=p.owner_id':''}
      LEFT JOIN project_reading reading ON reading.project_id=p.id AND reading.user_id=?
      LEFT JOIN likes personal ON personal.project_id=p.id AND personal.user_id=?
      WHERE p.course_id=? ${includeHidden ? '' : 'AND p.archived=0 AND p.hidden=0'} ORDER BY p.updated_at DESC`, user.id, user.id, course);
    return rows.map(p => ({ id:p.id,title:p.title,audience:p.audience,question:p.question,version:p.current_version,sos:Boolean(p.sos),mine:p.owner_id===user.id,archived:Boolean(p.archived),hidden:Boolean(p.hidden),updatedAt:p.updated_at,likes:p.like_total,liked:Boolean(p.liked_by_me),reviewed:Boolean(p.reviewed),feedbackCount:p.feedback_total,...(includeHidden?{ownerNickname:p.owner_nickname}: {}) }));
  }
  function seedData() {
    if (one('SELECT id FROM courses LIMIT 1')) return;
    transaction(() => {
      const demoCourses = [
        ['demo-design-lab', '아이디어 설계 실습', '2030학년도 1학기'],
        ['demo-idea-lab', '아이디어 실험실', '연습용 두 번째 강의']
      ];
      for (const [id,name,term] of demoCourses) {
        const code = `PC-${randomBytes(6).toString('hex').toUpperCase()}`;
        run('INSERT INTO courses(id,name,term,code_hash,spotlight,owner_id,invite_code) VALUES(?,?,?,?,NULL,?,?)',
          id,name,term,hash(code),'professor',code);
      }
      const names = ['배고픈 코알라', '호기심 많은 수달', '생각하는 고양이', '부지런한 펭귄', '용감한 고슴도치', '느긋한 판다', '새로 온 여우'];
      for (let i = 0; i < names.length; i++) {
        run('INSERT INTO profiles(id,email,role) VALUES(?,?,?)', `student-${i}`, `student${i + 1}@example.test`, 'student');
        run('INSERT INTO memberships(user_id,course_id,nickname,mail_enabled,consent_at) VALUES(?,?,?,?,?)', `student-${i}`, 'demo-design-lab', names[i], 1, null);
      }
      run('INSERT INTO profiles(id,email,role) VALUES(?,?,?)', 'professor', ADMIN_EMAIL, 'admin');
      for (const course of ['demo-design-lab', 'demo-idea-lab']) run('INSERT INTO memberships(user_id,course_id,nickname) VALUES(?,?,?)', 'professor', course, '담당 교수');
      const examples = [
        ['빈 시간, 같이 공부할 사람 찾기', '공강 시간에 혼자 공부하는 학생이 부담 없이 공부 동료를 찾고 싶어요.', '시간표의 빈 시간을 기준으로 작은 스터디를 제안하고, 한 번만 참여할 수도 있게 만들어요.', '처음 만나는 사람과의 약속이 부담스럽지 않으려면 어떤 장치가 필요할까요?', 1],
        ['우리 동네 세탁소, 기다림 없이', '셀프 세탁소를 찾는 1인 가구가 기계가 비어 있는지 몰라 헛걸음해요.', '매장별 기계 사용 현황과 예상 종료 시간을 보여주고 출발 전에 확인하게 해요.', '센서를 설치하기 전에 수요부터 검증할 방법이 있을까요?', 1],
        ['냉장고 속 재료의 두 번째 기회', '자취생이 사둔 재료를 잊어버려 유통기한이 지나 버리는 일이 많아요.', '남은 재료를 간단히 기록하고 먼저 먹을 재료로 만들 수 있는 요리를 제안해요.', '재료 등록을 번거롭지 않게 만드는 방법이 궁금해요.', 0],
        ['캠퍼스의 조용한 자리 지도', '시험 기간에 공부할 조용한 자리를 찾아 여러 건물을 돌아다녀요.', '학생들이 지금 있는 공간의 혼잡도와 소음 정도를 짧게 공유해요.', '정보가 오래되지 않게 유지하려면 어떻게 해야 할까요?', 1],
        ['읽다 만 책을 이어주는 독서 모임', '책을 사놓고 끝까지 읽지 못하는 학생들이 작은 동기를 원해요.', '읽은 부분의 질문 하나를 나누는 20분 온라인 독서 모임을 만들어요.', '모임 참여를 가볍게 유지하면서 대화를 깊게 할 방법을 찾고 있어요.', 0],
        ['수업 질문을 놓치지 않는 노트', '수업 중 생긴 질문을 바로 말하지 못하고 나중에는 잊어버려요.', '질문을 잠깐 적어두고 수업 후 비슷한 질문을 모아 스스로 답을 찾아봐요.', '기존 메모 앱과 비교해 꼭 필요한 차이가 무엇일까요?', 0]
      ];
      examples.forEach((v, i) => {
        const now = stamp() - (examples.length - i) * 3600000;
        run('INSERT INTO projects(id,course_id,owner_id,sos,archived,hidden,current_version,created_at,updated_at) VALUES(?,?,?,?,0,0,1,?,?)', `project-${i}`, 'demo-design-lab', `student-${i}`, v[4], now, now);
        run('INSERT INTO versions(id,project_id,version,title,audience,solution,question,reference,changelog,created_at) VALUES(?,?,1,?,?,?,?,?,?,?)', `version-${i}`, `project-${i}`, v[0], v[1], v[2], v[3], '', '', now);
      });
      run("INSERT INTO feedbacks(id,project_id,version,author_id,nickname,kind,tag,role,content,created_at) VALUES(?,?,1,?,?,'feedback',?,?,?,?)", 'welcome-feedback', 'project-0', 'student-1', names[1], TAGS[1], 'user', '처음부터 모르는 사람과 약속하기보다는, 같은 수업을 듣는 학생끼리 먼저 만날 수 있게 하면 부담이 줄 것 같습니다. 수업별 소규모 실험을 해보면 어떨까요?', stamp() - 1800000);
    });
  }
  if (seed) seedData();
  const accountList = () => all('SELECT p.id,p.role,m.nickname FROM profiles p JOIN memberships m ON m.user_id=p.id WHERE m.course_id=? ORDER BY p.role,p.id', 'demo-design-lab').map(p => ({ key: p.id, label: p.role === 'admin' ? '담당 교수' : p.nickname, role: p.role }));
  function login(key) {
    const user = one('SELECT * FROM profiles WHERE id=?', key); check(user && accountList().some(a => a.key === key), '제공된 로컬 체험 계정을 선택해 주세요.');
    const token = randomBytes(32).toString('hex'), csrf = randomBytes(24).toString('hex');
    run('DELETE FROM sessions WHERE expires_at<?', stamp());
    run('INSERT INTO sessions VALUES(?,?,?,?)', hash(token), user.id, csrf, stamp() + 12 * 3600000);
    return { token, csrf };
  }
  function session(token) { if (!token) return null; return one('SELECT p.*,s.csrf FROM sessions s JOIN profiles p ON p.id=s.user_id WHERE token_hash=? AND expires_at>?', hash(token), stamp()) || null; }
  function snapshot(user, courseId, projectId, selectedVersion, history = false, includeAdminDetails = true) {
    if (!user) return { localMode: true, accounts: accountList(), roles: ROLES, tags: TAGS, reviews: REVIEWS };
    const courses = all(`SELECT c.id,c.name,c.term,c.academic_year,c.term_code,c.meeting_times
      FROM courses c JOIN memberships m ON m.course_id=c.id
      WHERE m.user_id=? AND m.active=1 AND m.status='active' AND (?<>'admin' OR c.owner_id=m.user_id)
      ORDER BY c.id`, user.id,user.role).map(courseSummary);
    const chosen = courseId || courses[0]?.id; check(chosen, '먼저 강의에 참여해 주세요.');
    const m = member(user, chosen), c = one('SELECT * FROM courses WHERE id=?', chosen);
    const studentNumber=features.numberOf(user);
    if(user.role==='student'&&!studentNumber)return {localMode:true,needsOnboarding:true,accounts:accountList(),roles:ROLES,tags:TAGS,reviews:REVIEWS,me:{nickname:m.nickname,role:user.role,mailEnabled:Boolean(m.mail_enabled),csrf:user.csrf,localKey:user.id,email:user.email,studentNumber:null},courses,course:{id:c.id,name:c.name,term:c.term}};
    if(user.role==='admin')admin(user,chosen);
    const projects = listCards(user, chosen);
    const owned = all('SELECT * FROM projects WHERE course_id=? AND owner_id=? ORDER BY updated_at DESC,id', chosen, user.id);
    const roots = all("SELECT f.*,p.course_id,p.owner_id,p.archived,p.hidden project_hidden FROM feedbacks f JOIN projects p ON p.id=f.project_id WHERE p.course_id=? AND f.author_id=? AND f.kind='feedback' AND f.deleted=0 AND f.hidden=0 AND p.hidden=0 AND p.archived=0 ORDER BY f.created_at DESC", chosen, user.id);
    const activities = roots.map(f => ({ ...safeFeedback(f, user, { owner_id: f.owner_id, archived: f.archived, hidden: f.project_hidden },
      all('SELECT v.version FROM version_links l JOIN versions v ON v.id=l.version_id WHERE l.feedback_id=? ORDER BY v.version',f.id).map(row=>row.version)), projectTitle: one('SELECT title FROM versions WHERE project_id=? AND version=?', f.project_id, f.version).title,
      hasReply: Boolean(one("SELECT 1 FROM feedbacks WHERE parent_id=? AND author_id=? AND deleted=0 AND hidden=0", f.id, f.owner_id)) }));
    const received = all(`SELECT f.id,f.project_id,f.version,f.review,f.reason,f.created_at,
      EXISTS (SELECT 1 FROM feedbacks reply WHERE reply.parent_id=f.id AND reply.author_id=p.owner_id
        AND reply.kind='reply' AND reply.deleted=0 AND reply.hidden=0) AS owner_replied,
      EXISTS (SELECT 1 FROM version_links link WHERE link.feedback_id=f.id) AS version_linked
      FROM feedbacks f JOIN projects p ON p.id=f.project_id
      WHERE p.course_id=? AND p.owner_id=? AND f.kind='feedback' AND f.deleted=0 AND f.hidden=0`,chosen,user.id);
    const myProjects=owned.map(p=>({
      ...card(p,user),
      ...summarizeReceivedFeedback(p,received)
    }));
    const answered = received.filter(f=>f.owner_replied).length;
    const grew = owned.some(p=>p.current_version>1)||received.some(f => ['keep', 'defer'].includes(f.review) && f.reason);
    let detail = null;
    if (projectId) {
      const p = projectFor(user, projectId, {courseId:chosen});
      const versions = all('SELECT * FROM versions WHERE project_id=? ORDER BY version DESC', p.id);
      const target = history ? Number(selectedVersion) || p.current_version : p.current_version;
      check(versions.some(v => v.version === target), '해당 버전을 찾을 수 없어요.', 404);
      // The HTTP snapshot omits private author fields. Load all version links once per project.
      const showAuthors = user.role === 'admin' && includeAdminDetails;
      const links = all(`SELECT l.feedback_id,l.version_id,v.version FROM version_links l
        JOIN versions v ON v.id=l.version_id WHERE v.project_id=? ORDER BY v.version,l.feedback_id`, p.id);
      const byFeedback = Map.groupBy(links, link=>link.feedback_id);
      const byVersion = Map.groupBy(links, link=>link.version_id);
      const rows = all(`SELECT f.*, parent.hidden AS parent_hidden
        ${showAuthors ? ',a.email AS author_email,a.student_number AS author_student_number' : ''}
        FROM feedbacks f LEFT JOIN feedbacks parent ON parent.id=f.parent_id
        ${showAuthors ? 'LEFT JOIN profiles a ON a.id=f.author_id' : ''}
        WHERE f.project_id=? ORDER BY f.created_at ASC,f.id`, p.id);
      const feedbacks = rows.map(f=>safeFeedback(f,user,p,(byFeedback.get(f.id)??[]).map(l=>l.version),showAuthors));
      const owner = showAuthors ? one('SELECT email,student_number FROM profiles WHERE id=?',p.owner_id) : null;
      detail = { ...card(p, user), ...(owner ? { ownerEmail:owner.email,ownerStudentNumber:owner.student_number } : {}), versions: versions.map(v => ({ id: v.id, version: v.version, title:p.hidden&&user.role!=='admin'?'블라인드 검토 중인 프로젝트':v.title,audience:p.hidden&&user.role!=='admin'?'':v.audience,solution:p.hidden&&user.role!=='admin'?'':v.solution,question:p.hidden&&user.role!=='admin'?'':v.question,reference:p.hidden&&user.role!=='admin'?'':v.reference,mvpUrl:p.hidden&&user.role!=='admin'?'':v.mvp_url,githubUrl:p.hidden&&user.role!=='admin'?'':v.github_url,changelog:p.hidden&&user.role!=='admin'?'':v.changelog, createdAt: v.created_at, feedbackIds:p.hidden&&user.role!=='admin'?[]:(byVersion.get(v.id)??[]).map(l => l.feedback_id) })), selectedVersion: target, feedbacks };
    }
    const result = { localMode: true, accounts: accountList(), roles: ROLES, tags: TAGS, reviews: REVIEWS,
      me: { nickname: m.nickname, role: user.role, mailEnabled: Boolean(m.mail_enabled), csrf: user.csrf, localKey: user.id, email: user.email,studentNumber,language:one('SELECT language FROM profiles WHERE id=?',user.id).language }, courses, course: courseSummary(c), projects,
      myProject:myProjects[0]||null, myProjects, detail, activities,
      journey: { visited: Math.min(new Set(roots.map(f => f.project_id)).size, 3), received: received.length, answered, pending: received.filter(f => f.review === 'pending').length, grew } };
    if (user.role === 'admin') {
      const reportRows = includeAdminDetails?all('SELECT r.*,p.email reporter_email FROM reports r JOIN profiles p ON p.id=r.reporter_id WHERE r.course_id=? ORDER BY r.created_at DESC', chosen):[];
      const notes = includeAdminDetails?all('SELECT n.*,p.email recipient_email FROM notifications n JOIN profiles p ON p.id=n.recipient_id WHERE n.course_id=? ORDER BY n.created_at DESC LIMIT 100', chosen):[];
      result.admin = { reports:reportRows.map(r=>({...r,snapshot:r.content_snapshot?JSON.parse(r.content_snapshot):null})),students:[],studentCount:one("SELECT count(*) n FROM memberships m JOIN profiles p ON p.id=m.user_id WHERE m.course_id=? AND p.role='student'",chosen).n,supportMessages:includeAdminDetails?community.supportInbox(user,chosen):[],mailQuota:mailPolicy.mailQuota(),reportEmail:REPORT_EMAIL,notifications:notes.map(n=>({...n,recipient_email:n.payload?JSON.parse(n.payload).to:n.recipient_email,payload:n.payload?JSON.parse(n.payload):null})), projects: listCards(user, chosen, true), emailFrom: MAIL_FROM, transport: process.env.MAIL_TRANSPORT || 'preview', code:c.invite_code||'기존 강의의 초대코드를 확인해 주세요.' };
    }
    return result;
  }
  function idempotent(user, operation, body, fn) {
    const key = text(body.requestId, '요청 식별자', 100), fingerprint = hash(JSON.stringify({ ...body, requestId: undefined }));
    return transaction(() => {
      const old = one('SELECT * FROM requests WHERE user_id=? AND request_id=?', user.id, key);
      if (old) { check(old.operation === operation && old.fingerprint === fingerprint, '같은 요청 번호로 다른 내용을 저장할 수 없어요.', 409); return JSON.parse(old.result); }
      const result = fn(); run('INSERT INTO requests VALUES(?,?,?,?,?)', user.id, key, operation, fingerprint, JSON.stringify(result)); return result;
    });
  }
  function mutate(user, action, body, origin = 'http://127.0.0.1:3112') {
    check(user, '먼저 로그인해 주세요.', 401);features.requireRegistration(user);
    const course = text(body.courseId, '강의', 80); member(user, course); rate(`${user.id}:${action}`, action === 'draw-project' ? 240 : action === 'feedback' ? 20 : 40);
    const getProject = (write = true) => { const p = projectFor(user, text(body.projectId, '프로젝트', 100), { write }); check(p.course_id === course, '현재 강의의 프로젝트가 아닙니다.', 403); return p; };
    if (action === 'draw-project') {
      return transaction(() => {
        const day = new Date(stamp() + 9 * 3600000).toISOString().slice(0,10);
        const pool = all(`SELECT p.id,v.title,v.question,
          (SELECT count(*) FROM feedbacks f WHERE f.project_id=p.id AND f.version=p.current_version AND f.kind='feedback' AND f.deleted=0 AND f.hidden=0) AS opinions
          FROM projects p JOIN versions v ON v.project_id=p.id AND v.version=p.current_version
          LEFT JOIN project_reading r ON r.project_id=p.id AND r.user_id=?
          WHERE p.course_id=? AND p.owner_id<>? AND p.hidden=0 AND p.archived=0
          AND (?=0 OR p.sos=1) AND COALESCE(r.reviewed,0)=0
          AND (r.last_draw_day IS NULL OR r.last_draw_day<>?)
          ORDER BY opinions,p.id`,user.id,course,user.id,body.sos===true?1:0,day);
        if (!pool.length) return {project:null};
        const median = pool[Math.floor((pool.length-1)/2)].opinions;
        const weight = p => p.opinions <= median ? 2 : 1;
        let ticket = Math.random() * pool.reduce((sum,p)=>sum+weight(p),0);
        const selected = pool.find(p=>(ticket-=weight(p))<0);
        run(`INSERT INTO project_reading(user_id,project_id,last_draw_day) VALUES(?,?,?)
          ON CONFLICT(user_id,project_id) DO UPDATE SET last_draw_day=excluded.last_draw_day`,user.id,selected.id,day);
        return {project:{id:selected.id,title:selected.title,question:selected.question}};
      });
    }
    if (action === 'mark-reviewed') {
      const p=getProject();
      check(p.owner_id!==user.id && typeof body.reviewed==='boolean','다른 학생의 프로젝트를 선택해 주세요.');
      run(`INSERT INTO project_reading(user_id,project_id,reviewed) VALUES(?,?,?)
        ON CONFLICT(user_id,project_id) DO UPDATE SET reviewed=excluded.reviewed`,user.id,p.id,+body.reviewed);
      return {message:'저장했어요.'};
    }
    if(action==='report')return features.report(user,body,origin);
    if(action==='resolve-report')return features.resolveReport(user,body);
    if(action==='manage-student')return community.manageStudent(user,body);
    if(action==='support')return community.submitSupport(user,body,origin);
    if(action==='resolve-support')return community.resolveSupport(user,body);
    if(action==='teacher-mail')return community.teacherMail(user,body,origin);
    if(action===PROJECT_REGISTRATION_REMINDER_MAIL)return community.projectRegistrationReminder(user,body,origin);
    if (action === 'notification-setting') {
      check(typeof body.enabled === 'boolean', '알림 설정을 확인해 주세요.');
      return transaction(() => { run('UPDATE memberships SET mail_enabled=?,consent_at=? WHERE user_id=? AND course_id=?', +body.enabled, stamp(), user.id, course); if (!body.enabled) run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE type='feedback' AND recipient_id=? AND course_id=? AND status IN ('pending','failed','unknown')", stamp(), user.id, course); return { message: body.enabled ? '메일 알림을 켰어요. 발송 연결 상태는 내 설정에서 확인할 수 있어요.' : '메일 알림을 껐어요.' }; });
    }
    if (action === 'save-project') {
      check(user.role === 'student', '학생 계정으로 프로젝트를 등록해 주세요.', 403);
      return idempotent(user, action, body, () => {
        const title = text(body.title, '제목', 100), audience = text(body.audience, '대상과 문제', 2000), solution = text(body.solution, '해결 방식', 2000), question = text(body.question, '원하는 피드백', 2000);
        const reference = optionalProjectUrl(body.reference);
        const old = body.projectId ? getProject(true) : null;
        if(old)check(old.owner_id===user.id,'내 프로젝트만 업데이트할 수 있어요.',403);
        const previous=old&&(body.mvpUrl===undefined||body.githubUrl===undefined)
          ? one('SELECT mvp_url,github_url FROM versions WHERE project_id=? AND version=?',old.id,old.current_version)
          : null;
        const mvpUrl=optionalProjectUrl(body.mvpUrl,previous?.mvp_url),githubUrl=optionalProjectUrl(body.githubUrl,previous?.github_url);
        const changelog = old ? text(body.changelog, '패치노트', 2000) : '';
        check(Array.isArray(body.feedbackIds || []) && (body.feedbackIds || []).every(id => typeof id === 'string'), '연결할 피드백을 확인해 주세요.');
        const ids = [...new Set(body.feedbackIds || [])]; check(ids.length <= 100, '한 번에 연결할 수 있는 피드백은 100개입니다.');
        const projectId = old?.id || uid(), number = old ? old.current_version + 1 : 1;
        if (old) check(Number(body.baseVersion) === old.current_version, '다른 창에서 새 버전이 저장됐어요. 새로고침 후 다시 확인해 주세요.', 409);
        else run('INSERT INTO projects(id,course_id,owner_id,sos,archived,hidden,current_version,created_at,updated_at) VALUES(?,?,?,?,0,0,1,?,?)', projectId, course, user.id, +Boolean(body.sos), stamp(), stamp());
        for (const id of ids) { const f = one('SELECT * FROM feedbacks WHERE id=?', id); check(f && f.project_id === projectId && f.kind === 'feedback' && f.version < number && !f.deleted && !f.hidden, '연결할 수 없는 피드백이 포함되어 있어요.'); }
        const versionId = uid();
        run('INSERT INTO versions(id,project_id,version,title,audience,solution,question,reference,mvp_url,github_url,changelog,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          versionId, projectId, number, title, audience, solution, question, reference, mvpUrl, githubUrl, changelog, stamp());
        run('UPDATE projects SET current_version=?,sos=?,updated_at=? WHERE id=?', number, +Boolean(body.sos), stamp(), projectId);
        for (const id of ids) run('INSERT INTO version_links VALUES(?,?)', versionId, id);
        return { message: number === 1 ? '프로젝트를 공개했어요!' : `v${number} 업데이트를 공개했어요!`, projectId, version: number };
      });
    }
    if (action === 'helpful-feedback') {
      check(user.role==='student','학생 계정으로 도움됐어요를 남겨 주세요.',403);
      check(typeof body.helpful==='boolean','도움됐어요 상태를 확인해 주세요.');
      const {f,p}=feedbackFor(user,text(body.feedbackId,'피드백',100),{write:true});
      check(p.course_id===course,'다른 강의의 피드백입니다.',403);
      check(f.kind==='feedback'&&!f.deleted&&!f.hidden,'공개된 피드백에만 도움됐어요를 남길 수 있어요.',404);
      check(f.author_id!==user.id,'내 피드백에는 도움됐어요를 남길 수 없어요.',403);
      if(body.helpful) run('INSERT INTO feedback_helpful(feedback_id,user_id,created_at) VALUES(?,?,?) ON CONFLICT(feedback_id,user_id) DO NOTHING',f.id,user.id,stamp());
      else run('DELETE FROM feedback_helpful WHERE feedback_id=? AND user_id=?',f.id,user.id);
      return {message:body.helpful?'도움됐어요를 남겼어요.':'도움됐어요를 취소했어요.'};
    }
    if (action === 'like') {
      const p = getProject(); check(user.role !== 'admin' && p.owner_id !== user.id, '다른 학생의 프로젝트에 좋아요를 남겨 주세요.', 403); check(typeof body.liked === 'boolean', '좋아요 상태를 확인해 주세요.');
      if (body.liked) run('INSERT OR IGNORE INTO likes VALUES(?,?,?)', p.id, user.id, stamp()); else run('DELETE FROM likes WHERE project_id=? AND user_id=?', p.id, user.id);
      return { message: body.liked ? '좋아요를 보냈어요.' : '좋아요를 취소했어요.' };
    }
    if (action === 'feedback') {
      check(user.role === 'student', '교수 계정은 학생 피드백에 참여하지 않아요.', 403);
      return idempotent(user, action, body, () => {
        const p = getProject(), m = member(user, course), version = Number(body.version);
        check(one('SELECT 1 FROM versions WHERE project_id=? AND version=?', p.id, version), '대상 버전을 확인해 주세요.');
        const kind = body.parentId ? 'reply' : p.owner_id === user.id ? 'memo' : 'feedback';
        if (kind === 'reply') { const f = one('SELECT * FROM feedbacks WHERE id=?', body.parentId); check(f && f.project_id === p.id && f.version === version && f.kind === 'feedback' && !f.deleted && !f.hidden, '답변할 피드백을 확인해 주세요.'); check([p.owner_id, f.author_id].includes(user.id), '주인장과 원래 작성자만 이 대화를 이어갈 수 있어요.', 403); }
        const content = text(body.content, kind === 'feedback' ? '피드백' : '답글', 1000);
        if (kind === 'feedback') { check(!isUneditedStarter(content),'문장 틀의 대괄호 부분을 지금 읽은 프로젝트에 맞게 바꿔 주세요.');
          check(content.replace(/\s/gu, '').length >= 25, '피드백은 공백 제외 25자 이상 적어 주세요.'); check(TAGS.includes(body.tag), '피드백 종류를 선택해 주세요.'); }
        const role = ROLES.some(r => r.id === body.role) ? body.role : null, id = uid();
        run('INSERT INTO feedbacks(id,project_id,version,author_id,nickname,kind,parent_id,tag,role,content,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, p.id, version, user.id, m.nickname, kind, body.parentId || null, kind === 'feedback' ? body.tag : null, kind === 'feedback' ? role : null, content, stamp());
        if (kind === 'feedback' && one('SELECT 1 FROM memberships WHERE user_id=? AND course_id=? AND active=1 AND mail_enabled=1', p.owner_id, course)) {
          const owner = one('SELECT email FROM profiles WHERE id=?', p.owner_id), v = one('SELECT title FROM versions WHERE project_id=? AND version=?', p.id, version), noteId = uid();
          const link = `${origin}/?course=${encodeURIComponent(course)}&project=${encodeURIComponent(p.id)}&version=${version}#feedback-${id}`;
          const payload = { from: MAIL_FROM, to: owner.email, subject: '[프로참견러] 내 프로젝트에 새 피드백이 도착했어요', text: `프로젝트: ${v.title} · v${version}\n익명 닉네임: ${m.nickname}\n종류: ${body.tag}${role ? ` / 역할: ${ROLES.find(r => r.id === role).name}` : ''}\n\n${content}\n\n피드백 보고 답변하기: ${link}\n\n의견을 반영하거나 보류·유지하는 이유를 알려주세요.\n이 메일에 회신한 내용은 사이트에 등록되지 않습니다.\n발송 시점의 내용이며 최신 내용은 사이트에서 확인해 주세요.\n알림 설정: ${origin}/?course=${encodeURIComponent(course)}&view=settings` };
          run('INSERT INTO notifications(id,feedback_id,recipient_id,course_id,payload,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', noteId, id, p.owner_id, course, JSON.stringify(payload), stamp(), stamp());
          run('UPDATE notifications SET due_at=? WHERE id=?',stamp()+60000,noteId);
        }
        return { message: kind === 'feedback' ? '새로운 관점을 보탰어요!' : '대화를 이어갔어요.', feedbackId: id };
      });
    }
    if (['edit-feedback', 'delete-feedback', 'review'].includes(action)) {
      const { f, p } = feedbackFor(user, text(body.feedbackId, '피드백', 100), { write: true }); check(p.course_id === course, '다른 강의의 피드백입니다.', 403); check(!f.deleted && !f.hidden, '삭제·숨김된 피드백은 수정할 수 없어요.');
      if (action === 'review') { check(p.owner_id === user.id && f.kind === 'feedback', '주인장만 검토 결과를 남길 수 있어요.', 403); check(Object.hasOwn(REVIEWS, body.review), '검토 상태를 선택해 주세요.'); const reason = body.review === 'pending' ? '' : text(body.reason, '검토 이유', 1000); run('UPDATE feedbacks SET review=?,reason=? WHERE id=?', body.review, reason, f.id); return { message: '검토 결과를 남겼어요.' }; }
      check(f.author_id === user.id, '본인이 작성한 글만 수정할 수 있어요.', 403);
      if (action === 'delete-feedback') { run("UPDATE feedbacks SET deleted=1,content='',reason='',edited_at=? WHERE id=?", stamp(), f.id); run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE type='feedback' AND feedback_id=? AND status IN ('pending','failed','unknown')", stamp(), f.id); return { message: '글을 삭제했어요. 이미 발송된 메일은 회수되지 않아요.' }; }
      const content = text(body.content, '내용', 1000);
      if (f.kind === 'feedback') {
        check(!isUneditedStarter(content),'문장 틀의 대괄호 부분을 지금 읽은 프로젝트에 맞게 바꿔 주세요.');
        check(content.replace(/\s/gu, '').length >= 25, '공백 제외 25자 이상 적어 주세요.');
      }
      run('UPDATE feedbacks SET content=?,edited_at=? WHERE id=?', content, stamp(), f.id); return { message: '글을 수정했어요. 메일을 다시 보내지는 않아요.' };
    }
    if (action === 'archive') { const p = getProject(false); check(p.owner_id === user.id, '본인 프로젝트만 보관할 수 있어요.', 403); check(typeof body.archived === 'boolean', '보관 상태를 확인해 주세요.'); run('UPDATE projects SET archived=? WHERE id=?', +body.archived, p.id); return { message: body.archived ? '프로젝트를 보관했어요.' : '프로젝트를 다시 공개했어요.' }; }
    if (action === 'moderate') {
      admin(user, course); const p = getProject(false); const reason = text(body.reason, '운영 사유', 1000); check(typeof body.hidden === 'boolean', '숨김 상태를 확인해 주세요.');
      transaction(() => { if (body.feedbackId) { const f = one('SELECT * FROM feedbacks WHERE id=? AND project_id=?', body.feedbackId, p.id); check(f, '대상을 확인해 주세요.'); run('UPDATE feedbacks SET hidden=?,hidden_source=? WHERE id=?', +body.hidden,body.hidden?'manual':null, f.id); if (body.hidden) run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE type='feedback' AND feedback_id=? AND status IN ('pending','failed','unknown')", stamp(), f.id); }
        else { run('UPDATE projects SET hidden=?,hidden_source=? WHERE id=?', +body.hidden,body.hidden?'manual':null, p.id); }
        run('INSERT INTO moderation_log VALUES(?,?,?,?,?,?,?)', uid(), user.id, body.feedbackId || p.id, body.feedbackId ? 'feedback' : 'project', +body.hidden, reason, stamp()); });
      return { message: body.hidden ? '숨김 처리했어요.' : '다시 공개했어요.' };
    }
    if (action === 'cleanup-mail') { admin(user, course); const result = run("UPDATE notifications SET payload=NULL,updated_at=? WHERE course_id=? AND status NOT IN ('pending','processing') AND payload IS NOT NULL AND ((first_attempt_at IS NOT NULL AND first_attempt_at<?) OR (status IN ('cancelled','provider_accepted') AND updated_at<?))", stamp(), course, stamp() - 86400000, stamp() - 86400000); return { message: `${result.changes}건의 오래된 메일 본문 사본을 정리했어요.` }; }
    throw new AppError('지원하지 않는 작업입니다.', 404);
  }
  function allocateNickname(course){return friendlyNickname(all('SELECT nickname FROM memberships WHERE course_id=?',course).map(m=>m.nickname));}
  function join(user, code) {
    check(user, '로그인해 주세요.', 401);check(user.role==='student','담당 교수는 강의 참여 대신 강의를 개설해 주세요.',403);features.requireRegistration(user);rate(`${user.id}:join`,5);
    const matchingCourses = all('SELECT id FROM courses WHERE code_hash=? LIMIT 2',hash(text(code,'초대코드',80).toUpperCase()));
    check(matchingCourses.length===1,'초대코드를 다시 확인해 주세요.');
    const [c]=matchingCourses;
    const exists = one('SELECT * FROM memberships WHERE user_id=? AND course_id=?', user.id, c.id);check(!exists||exists.status==='active','이 강의는 이용정지·탈퇴 상태입니다. 담당 교수에게 이용 재개를 요청해 주세요.',403); if (!exists) run('INSERT INTO memberships(user_id,course_id,nickname,mail_enabled) VALUES(?,?,?,1)', user.id, c.id, allocateNickname(c.id));
    return { message: '새 강의에 참여했어요.', courseId: c.id };
  }
  function claimNotification(id) {
    return transaction(() => {
      const n = one('SELECT * FROM notifications WHERE id=?', id); check(n, '메일 기록이 없어요.', 404);
      if (['preview', 'provider_accepted', 'cancelled'].includes(n.status)) return null;
      if (n.status === 'processing') { if (stamp() - n.updated_at > 60000) run("UPDATE notifications SET status='unknown',last_error='이전 발송이 중단되어 제공자 확인이 필요합니다.',updated_at=? WHERE id=? AND status='processing' AND updated_at=?", stamp(), id, n.updated_at); return { blocked: true }; }
      check(n.status !== 'unknown', '발송 여부가 불명확해요. 제공자 기록을 먼저 확인해 주세요.', 409);
      if(n.status==='pending'&&(n.type==='feedback'?process.env.MAIL_TRANSPORT==='smtp':n.due_at>stamp()))return null;
      let eligible;
      if(n.type==='support'){eligible=one("SELECT 1 FROM support_messages s JOIN courses c ON c.id=s.course_id WHERE c.owner_id=? AND s.course_id=? AND s.id=? AND s.status='open'",n.recipient_id,n.course_id,n.event_key?.slice(8));}
      else if(n.type===STUDENT_NUMBER_CORRECTION_MAIL){eligible=one(`SELECT 1 FROM student_number_corrections x
        JOIN courses c ON c.id=x.course_id JOIN profiles p ON p.id=c.owner_id AND p.role='admin'
        JOIN memberships m ON m.user_id=p.id AND m.course_id=c.id AND m.active=1 AND m.status='active'
        WHERE x.id=? AND x.status='pending' AND x.course_id=? AND c.owner_id=?`,
        n.event_key?.slice(STUDENT_NUMBER_CORRECTION_MAIL.length+1),n.course_id,n.recipient_id);}
      else if(n.type==='admin-mail'){eligible=one("SELECT 1 FROM memberships WHERE user_id=? AND course_id=? AND active=1 AND status='active'",n.recipient_id,n.course_id);}
      else if(n.type===PROJECT_REGISTRATION_REMINDER_MAIL){eligible=projectReminderRecipient(n.course_id,n.recipient_id);}
      else if(n.type==='report'){eligible=one("SELECT 1 FROM reports r JOIN courses c ON c.id=r.course_id JOIN memberships m ON m.user_id=c.owner_id AND m.course_id=c.id JOIN profiles p ON p.id=c.owner_id WHERE r.id=? AND r.status='open' AND c.owner_id=? AND m.active=1 AND p.role='admin'",n.report_id,n.recipient_id);}
      else {const f=one('SELECT f.*,p.hidden project_hidden,p.archived FROM feedbacks f JOIN projects p ON p.id=f.project_id WHERE f.id=?',n.feedback_id);eligible=f&&!f.deleted&&!f.hidden&&!f.project_hidden&&!f.archived&&one('SELECT 1 FROM memberships WHERE user_id=? AND course_id=? AND active=1 AND mail_enabled=1',n.recipient_id,n.course_id);}
      if (!eligible) { run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE id=? AND status=? AND attempts=?", stamp(), id, n.status, n.attempts); return null; }
      check(n.payload && n.attempts < 4, '재시도 기간이나 횟수가 지났어요. 제공자 기록을 먼저 확인해 주세요.', 409);
      const claimed=run("UPDATE notifications SET status='processing',attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,?),updated_at=? WHERE id=? AND status=? AND attempts=?", stamp(), stamp(), id, n.status, n.attempts);
      if(!claimed.changes)return null;
      const reminder=n.type===PROJECT_REGISTRATION_REMINDER_MAIL;
      const recipient=reminder?eligible.email:n.type==='feedback'||n.type==='admin-mail'?one('SELECT email FROM profiles WHERE id=?',n.recipient_id)?.email:REPORT_EMAIL;
      const saved=n.type==='feedback'?null:JSON.parse(n.payload);
      const payload=n.type==='feedback'?community.notificationFeedbackPayload(id):{...saved,to:recipient};
      if(!payload){run("UPDATE notifications SET status='cancelled',payload=NULL,updated_at=? WHERE id=?",stamp(),id);return null;}
      if(reminder&&saved.to!==recipient)run('UPDATE notifications SET payload=? WHERE id=?',JSON.stringify(payload),id);
      return { ...n, payload };
    });
  }
  function saveLanguage(user,language){check(user,'먼저 로그인해 주세요.',401);check(['ko','en','zh'].includes(language),'지원하지 않는 언어입니다.');run('UPDATE profiles SET language=? WHERE id=?',language,user.id);return{message:'언어 설정을 저장했어요.',language};}
  function finishNotification(id, status, providerId = null, error = null) { check(['preview', 'provider_accepted', 'failed', 'unknown'].includes(status), '메일 상태 오류'); run('UPDATE notifications SET status=?,provider_id=?,last_error=?,updated_at=? WHERE id=? AND status=\'processing\'', status, providerId, error, stamp(), id); }
  const features=createEvolution({one,all,run,transaction,member,admin,projectFor,feedbackFor,rate,check,text,mailFrom:MAIL_FROM});
  const mailPolicy=createMailPolicy({one,run,transaction,check});
  const {projectReminderRecipient,...official}=createOfficialRoster({one,all,run,transaction,admin,member,requireRegistration:features.requireRegistration,check,text});
  const community=createCommunity({one,all,run,transaction,admin,member,check,text,idempotent,mailFrom:MAIL_FROM,reportEmail:REPORT_EMAIL,allocateNickname,projectReminderRecipient});
  const corrections=createStudentNumberCorrections({one,all,run,transaction,member,admin,check,text,rate,mailFrom:MAIL_FROM,reportEmail:REPORT_EMAIL});
  const inbox=createFacilitatorInbox({one,all,admin,check,text,listStudentNumberCorrections:corrections.listStudentNumberCorrections});
  community.repairNicknames();
  return {saveLanguage,...mailPolicy,...official,...corrections,...inbox,roster:community.roster,boardRankings:community.boardRankings,commentReport:community.commentReport,helpfulSummary:community.helpfulSummary,topHelpful:community.topHelpful,studentActivity:community.studentActivity,feedbackByNickname:community.feedbackByNickname,requireRegistration:features.requireRegistration,supportIdentity:community.supportIdentity,digestRecipients:community.digestRecipients,claimDigest:community.claimDigest,saveStudentNumber:features.saveStudentNumber,createCourse:features.createCourse, db, run, one, all, close: () => db.close(), snapshot, login, session, logout: token => { if (token) run('DELETE FROM sessions WHERE token_hash=?', hash(token)); }, mutate, join, rate, member, admin, claimNotification, finishNotification };
}
