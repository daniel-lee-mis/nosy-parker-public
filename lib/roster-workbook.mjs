import {readSheet} from 'read-excel-file/universal';

const maxFileSize = 1024 * 1024;
const columns = {
  studentNumber: ['학번', 'studentid', 'studentnumber'],
  name: ['성명', '이름', '학생명', 'name', 'studentname'],
  department: ['학과', '소속학과', '학과(전공)', '전공', '학부(과)', 'department', 'major']
};
const text = value => typeof value === 'string' ? value.trim() : '';

export async function readOfficialRosterWorkbook(file) {
  if (!file || !/\.xlsx$/i.test(file.name) || !file.size || file.size > maxFileSize) {
    throw new Error('1MB 이하의 .xlsx 파일을 선택해 주세요.');
  }
  let sheet;
  try {
    sheet = await readSheet(file);
  } catch {
    throw new Error('엑셀 파일을 읽을 수 없어요. 파일 형식을 확인해 주세요.');
  }

  const headerRows = sheet.slice(0, 15).map(row =>
    row.map(value => text(value).normalize('NFKC').replace(/\s/g, '').toLowerCase())
  );
  const headerIndex = headerRows.findIndex(row =>
    Object.values(columns).every(aliases => row.filter(label => aliases.includes(label)).length === 1)
  );
  if (headerIndex < 0) throw new Error('첫 번째 시트에서 학번, 성명, 학과 열을 찾을 수 없어요.');

  const header = headerRows[headerIndex];
  const indices = Object.values(columns).map(aliases => header.findIndex(label => aliases.includes(label)));
  const rows = sheet.slice(headerIndex + 1)
    .map(row => indices.map(index => row[index]))
    .filter(row => row.some(value => value != null && (typeof value !== 'string' || text(value))));
  if (!rows.length || rows.length > 500) throw new Error('명단은 1명 이상 500명까지 올릴 수 있어요.');

  const seen = new Set();
  return rows.map(([id, name, department]) => {
    const studentNumber = Number.isSafeInteger(id) ? String(id) : text(id);
    if (!/^\d{6,20}$/.test(studentNumber) || !text(name) || !text(department)) {
      throw new Error('학번 형식이나 누락된 성명·학과를 확인해 주세요.');
    }
    if (seen.has(studentNumber)) throw new Error('명단에 중복된 학번이 있어요.');
    seen.add(studentNumber);
    return {studentNumber, name: text(name), department: text(department)};
  });
}
