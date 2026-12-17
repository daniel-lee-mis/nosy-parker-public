const pageSize = 60;

const courseInbox = `WITH inbox_items AS (
  SELECT s.id, s.category AS kind, m.nickname,
    CASE WHEN s.status='open' THEN 'pending' ELSE 'resolved' END AS status, s.created_at
  FROM support_messages s LEFT JOIN memberships m ON m.user_id=s.author_id AND m.course_id=s.course_id
  WHERE s.course_id=? AND s.category IN ('suggestion','bug')
  UNION ALL
  SELECT r.id, 'report', m.nickname, CASE WHEN r.status='open' THEN 'pending' ELSE 'resolved' END, r.created_at
  FROM reports r LEFT JOIN memberships m ON m.user_id=r.reporter_id AND m.course_id=r.course_id
  WHERE r.course_id=?
  UNION ALL
  SELECT c.id, 'correction', m.nickname, c.status, c.requested_at
  FROM student_number_corrections c LEFT JOIN memberships m ON m.user_id=c.user_id AND m.course_id=c.course_id
  WHERE c.course_id=?
)`;

const inboxOrder = "CASE WHEN status='pending' THEN 0 ELSE 1 END, created_at DESC, kind, id DESC";

function inboxPage(rows, page) {
  return {
    rows:rows.slice(0,pageSize).map(row=>({id:row.id,kind:row.kind,nickname:row.nickname,status:row.status,createdAt:row.created_at})),
    page,
    hasMore:rows.length>pageSize,
  };
}

export function createFacilitatorInbox({one,all,admin,check,text,listStudentNumberCorrections}) {
  function facilitatorInbox(user, courseId, page = 0, anchor) {
    check(user, '먼저 로그인해 주세요.', 401);
    admin(user, courseId);
    check(Number.isSafeInteger(page) && page>=0 && Number.isSafeInteger(page*pageSize), '받은함 페이지를 확인해 주세요.');

    if (!anchor) {
      const rows = all(`${courseInbox} SELECT id,kind,nickname,status,created_at FROM inbox_items
        ORDER BY ${inboxOrder} LIMIT ? OFFSET ?`, courseId, courseId, courseId, pageSize+1, page*pageSize);
      return inboxPage(rows,page);
    }

    const anchorId = text(anchor.anchorId, '접수 항목', 100);
    const {anchorKind} = anchor;
    check(['report','support'].includes(anchorKind), '접수 유형을 확인해 주세요.');
    const located = all(`${courseInbox}, ranked AS (
        SELECT id,kind,nickname,status,created_at,ROW_NUMBER() OVER (ORDER BY ${inboxOrder}) AS row_num
        FROM inbox_items
      ), requested AS (
        SELECT COALESCE((SELECT (row_num-1)/${pageSize} FROM ranked WHERE id=? AND
          (kind=? OR (?='support' AND kind IN ('suggestion','bug')))),?) AS page
      )
      SELECT r.id,r.kind,r.nickname,r.status,r.created_at,q.page
      FROM requested q LEFT JOIN ranked r ON r.row_num>q.page*${pageSize} AND r.row_num<=(q.page+1)*${pageSize}+1
      ORDER BY r.row_num`, courseId, courseId, courseId, anchorId, anchorKind, anchorKind, page);
    return inboxPage(located.filter(row=>row.id!==null),Number(located[0].page));
  }

  function facilitatorInboxDetail(user, body) {
    check(user, '먼저 로그인해 주세요.', 401);
    const {courseId,kind} = body;
    const itemId = text(body.itemId, '접수 항목', 100);
    check(['suggestion','bug','report','correction'].includes(kind), '접수 유형을 확인해 주세요.');

    if(kind==='correction') {
      const [correction] = listStudentNumberCorrections(user,courseId,itemId);
      check(correction,'이 강의의 학번 정정 요청을 찾을 수 없어요.',404);
      return {kind,correction};
    }
    admin(user,courseId);

    if(kind==='report') {
      const row = one(`SELECT r.id,r.project_id,r.status,r.reason,r.resolution,p.email AS reporter_email,r.content_snapshot
        FROM reports r LEFT JOIN profiles p ON p.id=r.reporter_id WHERE r.course_id=? AND r.id=?`,courseId,itemId);
      check(row,'이 강의의 신고를 찾을 수 없어요.',404);
      const {content_snapshot,...report} = row;
      return {kind,report:{...report,snapshot:content_snapshot?JSON.parse(content_snapshot):null}};
    }

    const support = one(`SELECT s.id,m.nickname,s.content,s.status FROM support_messages s
      LEFT JOIN memberships m ON m.user_id=s.author_id AND m.course_id=s.course_id
      WHERE s.course_id=? AND s.category=? AND s.id=?`,courseId,kind,itemId);
    check(support,'이 강의의 접수 내역을 찾을 수 없어요.',404);
    return {kind,support:{...support}};
  }

  return {facilitatorInbox,facilitatorInboxDetail};
}
