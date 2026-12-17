# 프로참견러 · Nosy Parker

[한국어](#한국어) · [English](#english)

## 한국어

프로참견러는 수업 프로젝트에 대해 학생들이 닉네임으로 의견을 주고받는 작업실입니다. 학생은 초안을 공유하고, 피드백에 답하고, 다음 버전에서 어떤 의견을 반영했는지 연결할 수 있습니다. 담당 교수는 강의를 열고 초대코드로 학생을 받아 강의별 활동을 확인합니다.

### 가상 데이터로 시작하기

Node.js **24.x**와 npm이 필요합니다. 아래 명령은 공개 소스를 내려받아 이 컴퓨터에서 실행합니다.

```sh
git clone https://github.com/daniel-lee-mis/nosy-parker-public.git
cd nosy-parker-public
npm ci
npm run dev
```

1. [로컬 작업실](http://127.0.0.1:3112)을 열고 **학생** 체험 계정을 선택합니다. 학번 입력 화면이 나오면 `900001` 같은 미사용 가상 학번을 입력합니다. 다른 체험 학생에게는 다른 번호를 입력합니다.
2. 동료의 프로젝트를 열어 피드백을 남겨 보세요. 프로젝트 주인 계정으로 전환하면 답글을 남기거나 새 버전에 피드백을 연결해 볼 수 있습니다.
3. **담당 교수** 체험 계정으로 전환해 상단의 **강의 개설**을 눌러 보세요. **퍼실리테이터** 메뉴에서 강의 초대코드와 메일 미리보기를 확인할 수 있습니다.

첫 실행 시 가상 강의·계정·프로젝트를 로컬 SQLite 파일 `data/workspace.sqlite`에 만듭니다. 체험 모드의 로그인과 메일 미리보기는 별도 서비스 설정 없이 작동합니다.

### 프론트엔드 · 백엔드 · 데이터베이스

```mermaid
flowchart LR
    UI["프론트엔드 · React / TypeScript<br/>강의, 프로젝트, 피드백 화면"]
    API["백엔드 · Next.js / Node.js<br/>요청 처리, 강의별 권한 확인"]
    LOCAL[("SQLite · 로컬 체험<br/>가상 강의와 프로젝트")]
    CLOUD[("PostgreSQL · 자체 운영<br/>강의, 계정, 피드백")]
    UI -->|"API 요청"| API
    API -->|"로컬 모드"| LOCAL
    API -->|"클라우드 모드"| CLOUD
```

브라우저는 Next.js의 `/api/workspace`에 요청을 보냅니다. 서버가 강의 접근 권한을 확인하고 해당 모드의 데이터베이스를 읽거나 갱신합니다. 자체 운영 시에는 PostgreSQL을 연결하고, Supabase Auth에서 Google 로그인을 설정할 수 있습니다. 설정 항목은 [환경 변수 예시](.env.example), 세부 동작은 [설계 문서](docs/DESIGN.md)를 참고하세요.

### 검증

```sh
npm test
npm run build
```

테스트는 가상 데이터로 SQLite와 PostgreSQL 경로를 확인합니다.

## English

Nosy Parker is a classroom workspace where students share project drafts and exchange feedback under nicknames. A student can reply to feedback and link it to the changes made in a later version. Instructors can create a class, invite students, and review activity within that class.

### Run the demo

Install **Node.js 24.x** and npm, then run these commands on your computer.

```sh
git clone https://github.com/daniel-lee-mis/nosy-parker-public.git
cd nosy-parker-public
npm ci
npm run dev
```

1. Open the [local workspace](http://127.0.0.1:3112) and choose a **student** demo account. If prompted, enter an unused fictional student number such as `900001`. Use a different number for each demo student.
2. Open a classmate’s project and leave feedback. Switch to the project owner’s account to reply or link the feedback to a new project version.
3. Choose the **Instructor** demo account and create a class from the class bar. Open **Facilitator** to see the generated invite code and email previews.

On first run, the app creates fictional classes, accounts, and projects in the local SQLite file `data/workspace.sqlite`. Demo sign-in and email previews work without configuring external services.

### Front end · Back end · Database

```mermaid
flowchart LR
    UI["Front end · React / TypeScript<br/>Classes, projects, and feedback"]
    API["Back end · Next.js / Node.js<br/>Request handling and class access checks"]
    LOCAL[("SQLite · Local demo<br/>Fictional classes and projects")]
    CLOUD[("PostgreSQL · Self-hosted mode<br/>Classes, accounts, and feedback")]
    UI -->|"API requests"| API
    API -->|"Local mode"| LOCAL
    API -->|"Cloud mode"| CLOUD
```

The browser sends requests to the Next.js `/api/workspace` endpoint. The server checks class permissions and reads or updates the database for the selected mode. For self-hosting, connect PostgreSQL and configure Google sign-in with Supabase Auth. See the [sample environment file](.env.example) and [design notes](docs/DESIGN.md).

### Verify the app

```sh
npm test
npm run build
```

The tests exercise the SQLite and PostgreSQL paths with fictional data.
