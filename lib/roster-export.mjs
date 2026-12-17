import writeExcelFile from 'write-excel-file/universal';

const rosterStatus = {
  matched: '활성 계정 일치',
  'no-account': '일치 계정 없음',
  inactive: '비활성 계정 일치',
};
const accountStatus = { active: '참여 중', suspended: '이용정지', left: '탈퇴 처리' };

function textCell(value) {
  return typeof value === 'string' && value.length ? { type: String, value, format: '@' } : null;
}

function countCell(value) {
  return Number.isSafeInteger(value) && value >= 0 ? { type: Number, value } : null;
}

function sheet(name, headers, widths, rows) {
  return {
    sheet: name,
    data: [
      headers.map(value => ({
        ...textCell(value),
        backgroundColor: '#253858',
        textColor: '#FFFFFF',
        fontWeight: 'bold',
        align: 'center',
      })),
      ...rows,
    ],
    columns: widths.map(width => ({ width })),
    stickyRowsCount: 1,
  };
}

function activityCells(activity) {
  return [countCell(activity?.feedbackCount), countCell(activity?.helpfulReceived)];
}

function projectRows(person, name, status) {
  return (person.activity?.projects ?? []).map(project => {
    const visibility = [project.hidden && '숨김', project.archived && '보관'].filter(Boolean).join(' · ') || '공개';
    return [
      textCell(person.studentNumber),
      textCell(name),
      textCell(person.nickname),
      textCell(status),
      textCell(project.title),
      countCell(project.version),
      textCell(visibility),
    ];
  });
}

export function createRosterWorkbook({ rows, unmatchedAccounts }) {
  const official = rows.map(person => [
    textCell(person.studentNumber),
    textCell(person.name),
    textCell(person.department),
    textCell(person.nickname),
    textCell(rosterStatus[person.status]),
    countCell(person.projectCount),
    ...activityCells(person.activity),
  ]);
  const projects = [
    ...rows.flatMap(person => projectRows(person, person.name, rosterStatus[person.status])),
    ...unmatchedAccounts.flatMap(person => projectRows(person, null, '공식 명단 밖 계정')),
  ];
  const unmatched = unmatchedAccounts.map(person => [
    textCell(person.studentNumber),
    textCell(person.nickname),
    textCell(accountStatus[person.status]),
    countCell(person.activity?.projects?.length),
    ...activityCells(person.activity),
  ]);

  return writeExcelFile([
    sheet('수강생명단', ['학번', '성명', '학과', '닉네임', '명단 대조 상태', '등록 프로젝트 수', '남긴 피드백 수', '도움됐어요 받은 수'],
      [20, 16, 38, 26, 24, 22, 20, 23], official),
    sheet('프로젝트', ['학번', '성명', '닉네임', '명단 대조 상태', '프로젝트명', '최신 버전', '공개 상태'],
      [20, 16, 26, 24, 62, 15, 18], projects),
    sheet('확인 필요', ['학번', '닉네임', '계정 상태', '등록 프로젝트 수', '남긴 피드백 수', '도움됐어요 받은 수'],
      [20, 26, 16, 22, 20, 23], unmatched),
  ]).toBlob();
}

export async function downloadRosterWorkbook(data) {
  const file = await createRosterWorkbook(data);
  const courseLabel = [data.course.name, data.course.term].filter(Boolean).join(' ')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = ['수강생_활동현황', courseLabel].filter(Boolean).join('_') + '.xlsx';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
