export type FeedbackExample={id:string;tag:string;context:string;content:string;starter:string;tip:string};
export type Role = { id: string; name: string; question: string; color: string };
export type Project = { id: string; title: string; audience: string; question: string; version: number; sos: boolean; mine: boolean; archived: boolean; hidden: boolean; updatedAt: number; likes: number; liked: boolean; reviewed: boolean; feedbackCount: number };
export type Version = { id: string; version: number; title: string; audience: string; solution: string; question: string; reference: string; mvpUrl: string; githubUrl: string; changelog: string; createdAt: number; feedbackIds: string[] };
export type Feedback = { id: string; projectId: string; version: number; nickname: string; isOwner: boolean; kind: string; parentId: string | null; tag: string | null; role: string | null; content: string; review: string; reason: string; createdAt: number; editedAt: number | null; deleted: boolean; hidden: boolean; mine: boolean; canReply: boolean; linkedVersions: number[]; helpfulByMe?: boolean; helpfulCount?: number; helpfulByOwner?: boolean; adminContent?: string; authorEmail?: string;authorStudentNumber?:string|null };
type FeedbackLocation = Pick<Feedback,'id'|'projectId'|'version'>;
export type MyProject = Project & {
  receivedFeedbackCount:number;
  unansweredFeedbackCount:number;
  pendingReviewCount:number;
  nextUnansweredFeedback:FeedbackLocation|null;
  nextPendingReviewFeedback:FeedbackLocation|null;
};
export type Detail = Project & { versions: Version[]; selectedVersion: number; feedbacks: Feedback[]; ownerEmail?: string;ownerStudentNumber?:string|null };
export type StudentActivity = {
  nickname:string; status:string; feedbackCount:number; helpfulReceived?:number;
  projects:Pick<Project,'id'|'title'|'version'|'archived'|'hidden'>[];
};
export type OfficialRosterRow = {
  studentNumber: string;
  name: string;
  department: string;
  nickname: string | null;
  status: 'matched' | 'no-account' | 'inactive';
  projectCount: number | null;
};
export type OfficialRosterReport = {
  rows: OfficialRosterRow[];
  unmatchedAccounts: { studentNumber: string | null; nickname: string; status: string }[];
};
export type StudentNumberCorrection = {
  status: 'pending' | 'approved' | 'rejected';
  requestedNumber: string;
  requestedAt: number;
  reason: string | null;
};
export type StudentNumberCorrectionReview = StudentNumberCorrection & {
  id: string;
  nickname: string;
  currentNumber: string | null;
  officialName: string | null;
  officialDepartment: string | null;
  canApprove: boolean;
};
export type OfficialIssuesReport = OfficialRosterReport;
export type OfficialActivity = { hasRoster: boolean; rosterCount: number; issues: { noAccount: number; inactive: number; unmatched: number; corrections?: number } };
type CourseActivityStats = { average: number; stdDev: number; min: number; max: number; median: number };
export type CourseActivityKpi = {
  rosterCount: number;
  linkedCount: number;
  stats: { projects: CourseActivityStats; feedback: CourseActivityStats };
};
export type StudentIdentity = {
  studentId: string;
  studentNumber: string | null;
  name: string | null;
  department: string | null;
  email: string;
  status: string;
  canSendProjectReminder: boolean;
  activity: {
    projects: StudentActivity['projects'];
    feedbackCount: number;
    helpfulReceived: number;
    feedbackProjects: { id: string; title: string; feedbackCount: number }[];
  };
};
export type ReminderPreview = {
  recipients: (Pick<OfficialRosterRow, 'studentNumber' | 'name' | 'department'> & { nickname: string; email: string })[];
  checkedAt: number;
};
export type FacilitatorInboxKind = 'suggestion' | 'bug' | 'report' | 'correction';
export type FacilitatorInboxRow = {
  id: string;
  kind: FacilitatorInboxKind;
  nickname: string | null;
  status: 'pending' | 'resolved' | 'approved' | 'rejected';
  createdAt: number;
};
export type FacilitatorInboxPage = { rows: FacilitatorInboxRow[]; page: number; hasMore: boolean };
export type FacilitatorInboxDetail =
  | { kind: 'report'; report: {
      id: string; project_id: string | null; status: string; reason: string; resolution: string | null;
      reporter_email: string | null; snapshot: { title?: string; content?: string } | null;
    } }
  | { kind: 'suggestion' | 'bug'; support: { id: string; nickname: string; content: string; status: string } }
  | { kind: 'correction'; correction: StudentNumberCorrectionReview };
export type CourseMeeting = {day:string;start:string;end:string};
export type CourseSummary = {
  id:string; name:string; term:string; academicYear?:number; termCode?:string; meetings?:CourseMeeting[];
};
export type Snapshot = {
  localMode: boolean;authReady?:boolean;needsCourse?:boolean;mailMode?:string;needsOnboarding?:boolean; accounts: { key: string; label: string; role: string }[]; roles: Role[]; tags: string[]; reviews: Record<string,string>;
  me?: { nickname: string; role: string; mailEnabled: boolean; csrf: string; localKey: string; email: string;language?:string;studentNumber?:string|null };
  courses?: CourseSummary[];
  course?: CourseSummary;
  courseActivity?: CourseActivityKpi | null;
  commentReport?: { nickname: string; count: number }[];
  helpfulRanking?: { nickname: string; count: number }[];
  projects?: Project[]; myProject?: MyProject | null; myProjects?:MyProject[]; detail?: Detail | null;
  journey?: { visited: number; received: number; answered: number; pending: number; grew: boolean };
  activities?: (Feedback & { projectTitle: string; hasReply: boolean })[];
  admin?: { studentActivity?:StudentActivity[]; officialActivity?:OfficialActivity; mailQuota?:{limit:number;used:number;remaining:number;nextAt:number}; reports: any[]; notifications: any[]; projects: (Project & {ownerNickname?:string|null})[];students:{id:string;nickname:string;email:string;studentNumber:string|null;status:string;project_count:number;feedback_count:number;helpful_received:number}[];studentCount?:number;supportMessages?:any[];reportEmail:string; emailFrom: string; transport: string; code: string };
};

export type AuthorFeedbackEntry = {
  id:string; projectId:string; version:number; projectTitle:string; content:string; createdAt:number;
  helpfulCount:number; helpfulByMe:boolean; canReact:boolean;
};
