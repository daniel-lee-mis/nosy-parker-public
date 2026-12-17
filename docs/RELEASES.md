# 기능 업데이트 릴리스

앱에 표시되는 버전과 변경 내역은 `lib/releases.json`에서 관리합니다. 새 릴리스가 맨 위에 들어가며, 일반 빌드에서 버전과 날짜 순서, 항목 ID와 번역을 검증합니다.

먼저 검토한 공개 문구를 JSON 파일에 저장합니다. 항목마다 새 소문자 ID를 정하고, 한국어·영어·중국어 제목과 설명을 넣습니다.

```json
[
  {
    "id": "student-project-filter",
    "copy": {
      "ko": ["프로젝트 필터", "원하는 프로젝트를 더 쉽게 찾을 수 있어요."],
      "en": ["Project filters", "Find the projects you want more easily."],
      "zh": ["项目筛选", "更方便地找到你想看的项目。"]
    }
  }
]
```

앱 폴더에서 준비하면 선택한 major, minor 또는 patch에 맞춰 버전을 계산하고 문구와 미리보기 날짜를 저장합니다.

```sh
npm run release -- minor ./release-notes.json --prepare-only
```

## Vercel에 직접 배포하기

자체 운영 설정을 준비한 뒤, Vercel CLI에 로그인해 배포할 팀과 프로젝트를 선택합니다. GitHub를 소스 보관 용도로 사용할 때는 Vercel 프로젝트의 Git 연동 없이 CLI로 배포할 수 있습니다.

```sh
npx vercel login
npx vercel link --scope your-vercel-scope
```

현재 터미널의 `VERCEL_SCOPE`에 위에서 선택한 슬러그를 지정합니다. 준비한 변경 내역으로 배포할 때는 `--prepare-only`를 뺍니다. 릴리스 기록에는 배포를 시작한 한국 날짜를 기록합니다.

```powershell
$env:VERCEL_SCOPE = 'your-vercel-scope'
npm run release -- minor ./release-notes.json
```

```sh
VERCEL_SCOPE=your-vercel-scope npm run release -- minor ./release-notes.json
```

배포가 실패하면 준비 상태와 버전을 보관합니다. 같은 파일로 재시도하면 버전을 유지하고 재시도 날짜를 사용합니다. 이미 배포된 최신 변경 내용으로 다시 실행하면 기존 날짜와 버전을 보여줍니다.

## 미리 지정한 버전 준비하기

번호를 직접 정해 `lib/releases.json`에 추가한 경우, 그 최신 버전을 운영 배포 대기 상태로 표시할 수 있습니다.

```sh
npm run release -- --stage-current
```

이 준비 명령은 로컬 `artifacts/release-draft.json`에 상태를 저장합니다. 이후 방금 준비한 버전의 `entries`를 배열로 저장해 같은 파일로 운영 배포하면 버전 번호를 유지합니다.

미리보기 검토 후 문구를 고칠 때는 준비한 버전의 항목을 수정하고 `--stage-current`를 다시 실행합니다.

프로세스 강제 종료 뒤 잠금 오류가 계속되면 오류에 표시된 파일의 PID를 확인하고, 해당 작업이 끝난 경우 그 잠금 파일을 삭제한 뒤 다시 실행합니다.
