export type Stage = 'analyze' | 'plan' | 'implement' | 'verify' | 'review' | 'commit';

export type Llm = 'claude' | 'codex' | 'antigravity' | 'gemini';

/** Claude를 부르는 단계 */
export type ClaudeStage = 'analyze' | 'plan' | 'implement' | 'verify' | 'review';

/** 만든 에이전트가 하는 일: 계획에 의견 내기, 구현 뒤에 파일 고치기, 바뀐 내용 검토하기 */
export type AgentJob = 'advise' | 'edit' | 'review';

/** 사용자가 만든 에이전트. 지침은 데이터 폴더의 agents/<id>/AGENTS.md에 있다 */
export interface CustomAgent {
  id: string;
  name: string;
  job: AgentJob;
  model: string;
  effort: string;
  /** 꺼 두면 부르지 않는다 */
  on: boolean;
}

/** 정해진 순서대로 다 거치기(fixed), 계획할 때 일에 맞춰 과정을 정하기(flexible) */
export type Flow = 'fixed' | 'flexible';

/** 유동형에서 이번 일에 맞춰 정한 과정. 승인할 때 사용자가 바꿀 수 있다 */
export interface Team {
  review: boolean;
  /** 부를 에이전트의 id */
  agents: string[];
  reason: string;
  /** 정할 때 고를 수 있던 에이전트 */
  choices: Pick<CustomAgent, 'id' | 'name' | 'job'>[];
}

/** 검증 에이전트가 찾은 것. 실패했으면 원인, 통과했으면 확인되지 않은 것 */
export interface Checkup {
  failed: boolean;
  by: string;
  summary: string;
  items: { path: string; text: string }[];
}

export type RunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  /** 계획에 없는 파일이 바뀌어 검증을 실행하지 않고 멈춘 상태 */
  | 'needs_attention'
  /** 사용 한도나 로그인 문제. 실패로 세지 않는다 */
  | 'paused'
  | 'interrupted'
  | 'failed'
  | 'done'
  | 'discarded';

export type ResultKind = 'code' | 'sql' | 'both' | 'investigate' | 'not_dev';

export interface RepoConfig {
  id: string;
  path: string;
  trunk: string;
  description: string;
  hints: string[];
  rules: string[];
  prepare: string[];
  verify: string[];
  format: string[];
  commitMode: 'auto' | 'manual';
  commitStyle: string;
  /** 자동 검증이 없는 저장소에서 그 이유. 있으면 '검증 없음'으로 표시한다 */
  noVerifyReason?: string;
  /** `{module}` 자리에 들어갈 수 있는 최상위 폴더 이름 규칙 */
  modulePattern?: string;
  /** 모듈별로 다른 검증 명령이 필요할 때 쓴다 (예: Docker가 필요한 모듈은 컴파일만) */
  moduleVerify: Record<string, string[]>;
  /** 검증 전에 네트워크가 되는 상태로 한 번 실행해 의존성을 받아 두는 명령 */
  warmup: string[];
}

export interface TicketRef {
  key: string;
  summary: string;
  status: string;
  type: string;
  priority: string;
  updated: string;
  url: string;
}

export interface TicketMaterial extends TicketRef {
  description: string;
  reporter: string;
  comments: { author: string; created: string; body: string }[];
  related: { relation: string; key: string; summary: string; description: string }[];
  attachments: { id: string; name: string; mimeType: string; size: number; localPath?: string }[];
  /** 자동으로 읽지 못한 자료. 화면에 그대로 보여준다 */
  unreadable: string[];
}

export interface Analysis {
  kind: ResultKind;
  reason: string;
  branchSlug: string;
  repos: { id: string; reason: string }[];
}

export interface PlannedChange {
  repo: string;
  path: string;
  action: 'modify' | 'create' | 'delete' | 'rename';
  to?: string;
  why: string;
}

export interface Plan {
  version: number;
  summary: string;
  confirmedFacts: string[];
  assumptions: string[];
  questions: { id: string; text: string; required: boolean }[];
  unreadable: string[];
  changes: PlannedChange[];
  steps: string[];
  verification: string[];
  ruleObligations: string[];
  queryPerformance: string;
  deployOrder: string[];
  risks: string[];
}

/** 계획 초안에 다른 AI가 낸 의견. model은 사용자가 만든 에이전트면 `agent:<id>`다 */
export interface Opinion {
  model: string;
  name: string;
  summary: string;
  points: { kind: 'missing' | 'wrong' | 'risk' | 'better'; path: string; text: string; adopted?: boolean; reason?: string }[];
  /** 의견을 받지 못한 이유 */
  problem?: string;
}

export interface Advice {
  /** 이 의견을 듣고 정한 계획의 version */
  version: number;
  opinions: Opinion[];
  /** 의견은 받았지만 계획에 반영하지 못한 이유 */
  problem?: string;
}

export interface CheckResult {
  command: string;
  baseline: 'pass' | 'fail' | 'not_run';
  current: 'pass' | 'fail' | 'not_run' | 'timeout';
  /** 원래 있던 실패가 아니라 이번 변경으로 생긴 실패인지 */
  newFailure: boolean;
  tail: string;
  seconds: number;
}

export interface RepoState {
  id: string;
  worktree: string;
  baseSha: string;
  branch: string;
  existingBranches: string[];
  prepared: boolean;
  checks: CheckResult[];
  /** 이 저장소의 검증 결과 요약 */
  verdict: 'pending' | 'pass' | 'fail' | 'none' | 'baseline_failed' | 'unchanged';
  commitTitle: string;
  commitBody: string;
  /** 기준 브랜치 뒤의 모든 커밋. 사용자가 직접 더한 것도 들어 있다 */
  commits: string[];
  /** 그 가운데 앱이 만든 커밋. 폐기할 때 이것만 있으면 브랜치를 지운다 */
  made?: string[];
  changedFiles: string[];
  worktreeRemoved: boolean;
  /** 검증을 마친 시점의 파일 상태. 커밋 직전에 그대로인지 확인한다 */
  verifiedTree?: string;
  /** 커밋 버튼을 기다리는 변경이 있는지 */
  uncommitted?: boolean;
}

export interface ReviewFinding {
  severity: 'high' | 'medium' | 'low';
  repo: string;
  file: string;
  line: number;
  text: string;
  /** 여럿이 함께 봤을 때 찾은 AI */
  by?: string;
}

export interface Usage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ActiveProcess {
  pid: number;
  /** `ps -o lstart`. PID 재사용과 구분하는 데 쓴다 */
  startedAt: string;
  label: string;
}

export interface FolderFile {
  /** 고른 폴더 기준 상대 경로 */
  path: string;
  /** 보관한 원본의 파일 이름 */
  number: number;
  /** 고치기 전 내용의 해시. 없던 파일이면 빈 문자열 */
  before: string;
  /** 앱이 마지막으로 고친 뒤의 해시 */
  after?: string;
  /** 앱이 고친 뒤 사용자가 다시 고친 내용. 있으면 원본 대신 이 내용으로 되돌린다 */
  mine?: { number: number; hash: string };
  /** mine을 보관하기 전의 기록에만 있다. 사용자도 고친 파일이라 되돌리지 않는다 */
  mixed?: boolean;
}

/** 여러 AI가 같은 질문에 따로 낸 답 하나. 합친 답이면 model이 `merged`다 */
export interface Take {
  model: string;
  name: string;
  headline: string;
  answer: string;
  caution: string;
  /** 답을 받지 못한 이유 */
  problem?: string;
}

/** 대화의 한 마디. 사용자가 한 말과 그에 대한 답 */
export interface Turn {
  at: string;
  ask: string;
  /** 여러 AI가 답했으면 그 가운데 고른 답. 고르기 전에는 비어 있다 */
  answer: string;
  /** 여러 AI에게 물었을 때 받은 답 */
  takes?: Take[];
  /** 고른 답의 model */
  picked?: string;
  /** 계획을 쓰는 Claude 대화가 아직 모르는 마디 */
  apart?: boolean;
}

/** 허락을 기다리는 일. 화면에 보여줄 것만 담는다 */
export interface Asking {
  id: string;
  tool: string;
  /** 고칠 파일. 폴더 기준 경로 */
  path?: string;
  /** 실행할 명령이나 열 주소 */
  text: string;
  why: string;
  before: string;
  after: string;
}

export interface FolderPlace {
  path: string;
  branch: string;
  /** 커밋하지 않은 파일 수 */
  dirty: number;
}

export interface Run {
  id: string;
  ticket: TicketRef;
  createdAt: string;
  updatedAt: string;
  status: RunStatus;
  stage: Stage;
  /** 상태를 한 줄로 설명하는 문장 */
  message: string;
  workspace: string;
  /** 사용자가 고른 폴더. 있으면 복사본을 만들지 않고 이 폴더의 원본을 고친다 */
  folder?: string;
  /** 티켓 대신 사용자가 직접 적은 할 일 */
  request?: string;
  /** 마지막에 한 말이 Claude Code 명령어면 그 내용과 종류 */
  command?: { text: string; builtin: boolean };
  /** 명령어가 하려는 일. 값이 있으면 사용자의 허락을 기다리는 중이다 */
  asking?: Asking;
  /** 이 폴더에서 나눈 대화. 마지막 마디는 답을 기다리는 중일 수 있다 */
  talk?: Turn[];
  /** 이어받은 지난 대화의 id. 그 대화는 그대로 두고 사본에 이어 쓴다 */
  from?: string;
  /** 원래 대화를 어디까지 읽고 이어받았는지. 그 뒤에 Claude 앱에서 더 말했으면 다시 이어받는다. */
  fromLast?: string;
  /** 다시 이어받아 더는 쓰지 않는 대화 */
  oldSessions?: string[];
  /** 대화에 나온 티켓 */
  tickets?: string[];
  /** 파일을 고칠 필요가 없는 요청의 답 */
  answer?: string;
  /** 폴더 작업에서 고칠 수 있는 파일과 원본 기록 */
  files?: FolderFile[];
  /** 폴더 작업에서 고칠 파일이 들어 있는 git 저장소 */
  places?: FolderPlace[];
  /** 폴더 작업의 검증 결과 */
  checks?: CheckResult[];
  analysis?: Analysis;
  plan?: Plan;
  /** 유동형으로 쓴 계획일 때만 있다. 없으면 모든 과정을 거친다 */
  team?: Team;
  planSessionId?: string;
  /** 여러 AI에게 따로 답을 받거나 그 답을 합치는 중이면 그 상태. merge는 어떻게 합칠지 사용자가 한 말이고, 비어 있을 수 있다 */
  comparing?: { models: string[]; merge?: string };
  /** 다른 AI와 함께 고민하는 중이면 그 상태. 멈췄다 이어서 하면 받은 의견은 다시 묻지 않는다 */
  advising?: { models: string[]; opinions: Opinion[]; version: number };
  checkup?: Checkup;
  /** 여럿이 함께 봤을 때 리뷰를 마친 AI */
  reviewers?: string[];
  /** 마지막으로 함께 고민한 내용 */
  advice?: Advice;
  /** 사용자가 계획을 다시 쓰게 하며 한 말. 지난 대화를 모르는 AI에게 함께 보낸다 */
  wishes?: string[];
  /** planSessionId가 앞의 대화를 모르는 채 명령어만 실행한 대화면 true */
  bare?: boolean;
  /** 단계별로 마지막에 쓴 Claude 대화 */
  sessions?: Partial<Record<ClaudeStage, string>>;
  /** Claude Code로 넘길 때 대화에 넣은 안내. 값이 있으면 사용자가 이어받은 작업이다 */
  handoff?: string;
  answers: Record<string, string>;
  /** 사용자가 승인 화면이나 완료 화면에서 적은 요청 */
  feedback: string;
  approvedPlanVersion: number;
  /** 사용자가 계획에 없어도 괜찮다고 허용한 `저장소/경로` */
  acceptedFiles: string[];
  unplannedFiles: string[];
  repos: RepoState[];
  /** 저장소마다 이번 수정을 시작하기 전의 상태. 끝까지 고치면 비운다 */
  snapshots: Record<string, string>;
  /** 고치다 멈췄을 때의 상태. 이어서 할 때 이것과 다르면 그 사이 사용자가 고친 것이다 */
  left?: Record<string, string>;
  fixAttempts: number;
  failureLog: string;
  findings: ReviewFinding[];
  reviewSummary: string;
  notes: string[];
  outputs: string[];
  usage: Usage;
  active?: ActiveProcess;
  /** 계획에 의견을 내는 다른 AI. 여럿이 함께 돈다 */
  helpers?: ActiveProcess[];
  /** 지금 단계에서 함께 일하게 부른 AI. 단계가 바뀌거나 멈추면 비운다 */
  asked?: Asked[];
  resumeAt?: number;
  unreadable: string[];
}

export interface Asked {
  llm: Llm;
  /** AI나 사용자가 만든 에이전트의 이름 */
  name: string;
  stage: Stage;
  state: 'waiting' | 'answered' | 'failed';
}

/** 설정에서 쓰기로 한 LLM과, 단계마다 맡은 LLM */
export interface Lineup {
  llms: Llm[];
  stages: Record<Stage, Llm>;
}

export interface Activity {
  at: string;
  runId: string;
  stage: Stage;
  kind: 'tool' | 'info' | 'error' | 'thinking';
  text: string;
}

export interface Settings {
  port: number;
  jira: { email: string; cloudId: string; siteUrl: string; jql: string };
  models: Record<ClaudeStage, string>;
  /** 빈 값이면 Claude Code의 기본 노력을 쓴다 */
  efforts: Record<ClaudeStage, string>;
  /** 계획을 함께 고민할 다른 회사의 모델. 회사마다 하나 */
  advisors: string[];
  /** 계획을 쓸 때마다 묻지 않고 의견을 받을지 */
  autoAdvise: boolean;
  /** 분석과 리뷰를 함께 볼 다른 회사의 모델 */
  together: { analyze: string[]; review: string[] };
  /** 사용자가 만든 에이전트 */
  agents: CustomAgent[];
  flow: Flow;
  usageStopAt: number;
  maxFixAttempts: number;
  timeouts: { stageMinutes: number; idleMinutes: number; commandMinutes: number };
  runtimeEnv: string;
  /** 저장소 목록 파일. 설치한 앱에는 config 폴더가 없어, 저장소에서 켠 앱이 적어 둔 위치를 쓴다 */
  reposFile: string;
  /** 작업할 폴더. 비어 있으면 등록한 저장소의 복사본에서 작업한다 */
  folder: string;
  recentFolders: string[];
  /** 폴더 작업에서 Claude가 읽지 못하게 막을 파일. `/`로 시작하면 전체 경로로 본다 */
  privateFiles: string[];
  /** 준비·검증 명령이 읽지 못하게 막을 폴더. `~/`로 시작할 수 있다 */
  privateFolders: string[];
}
