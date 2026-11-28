export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'todo' | 'in_progress' | 'done';
export type TaskSource = 'manual' | 'voice' | 'device';
export type VoiceName = 'Zephyr' | 'Puck' | 'Kore' | 'Fenrir' | 'Charon';

export interface Goal {
  id: string;
  title: string;
  area: string;
  targetDate: string | null;
  description: string;
  createdAt: string;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  course: string;
  goalId: string | null;
  dueDate: string | null;
  dueTime: string | null;
  estimatedMinutes: number;
  priority: TaskPriority;
  status: TaskStatus;
  source: TaskSource;
  createdAt: string;
  completedAt: string | null;
}

export interface CaptureEvent {
  id: string;
  transcript: string;
  source: 'browser_voice' | 'quick_text' | 'external_device';
  deviceName: string;
  extractedTaskIds: string[];
  extractedTitles: string[];
  createdAt: string;
  status: 'processed' | 'error';
  errorMessage?: string;
}

export interface StudyPlanBlock {
  timeLabel: string;
  taskId: string;
  taskTitle: string;
  course: string;
  durationMinutes: number;
  reason: string;
}

export interface AiStudyPlan {
  generatedAt: string;
  summary: string;
  blocks: StudyPlanBlock[];
}

export interface ActionReceipt {
  id: string;
  summary: string;
  kind:
    | 'created'
    | 'completed'
    | 'rescheduled'
    | 'updated'
    | 'deleted'
    | 'goal_created'
    | 'memory_saved'
    | 'profile_updated'
    | 'workflow_created'
    | 'agent_executed';
  taskIds: string[];
  createdAt: string;
}

export interface ConversationEntry {
  id: string;
  role: 'user' | 'argon';
  text: string;
  source: 'live_voice' | 'text_command';
  receipts: ActionReceipt[];
  undoSnapshotId?: string;
  createdAt: string;
}

export interface StudentProfile {
  name: string | null;
  schoolSystem: string | null;
  gradeOrYear: string | null;
  deviceSetup: string | null;
  studyPreferences: string | null;
}

export interface MemoryFact {
  id: string;
  category: 'system' | 'school' | 'preference' | 'academic' | 'personal';
  fact: string;
  createdAt: string;
}

export interface LocalUserSummary {
  id: string;
  name: string;
  createdAt: string;
}

export interface UndoSnapshot {
  id: string;
  label: string;
  tasks: Task[];
  goals: Goal[];
  profile?: StudentProfile;
  memories?: MemoryFact[];
  createdAt: string;
}

export interface DailyBrief {
  generatedAt: string;
  headline: string;
  spokenSummary: string;
  topFocusTaskIds: string[];
  overloadedDays: string[];
  overdueCount: number;
}

export type AgentDeliverableKind =
  | 'email'
  | 'ppt'
  | 'homework'
  | 'spreadsheet'
  | 'research'
  | 'report';

export type AgentWorkflowCadence = 'manual' | 'daily' | 'weekly' | 'monthly';

export type AgentStepType =
  | 'web_search'
  | 'url_extract'
  | 'ask_clarification'
  | 'analyze_memory'
  | 'generate_deliverable'
  | 'dispatch_connector';

export interface AgentWorkflowStep {
  id: string;
  type: AgentStepType;
  title: string;
  instruction: string;
}

export type AppConnectorKind =
  | 'codex'
  | 'chatgpt'
  | 'sheets'
  | 'email_webhook'
  | 'slack'
  | 'custom_webhook';

export interface AppConnector {
  id: string;
  name: string;
  kind: AppConnectorKind;
  endpointUrl: string;
  authHeaderName: string;
  authHeaderValue: string;
  enabled: boolean;
  lastTriggeredAt: string | null;
  lastStatus: string | null;
  createdAt: string;
}

export interface AgentWorkflow {
  id: string;
  name: string;
  description: string;
  cadence: AgentWorkflowCadence;
  deliverableKind: AgentDeliverableKind;
  sourceUrls: string[];
  askBeforeRun: boolean;
  steps: AgentWorkflowStep[];
  connectorIds: string[];
  lastRunAt: string | null;
  nextRunDue: string | null;
  createdAt: string;
}

export interface EmailDeliverable {
  to: string;
  subject: string;
  body: string;
}

export interface SlideItem {
  title: string;
  bullets: string[];
  speakerNotes: string;
}

export interface SpreadsheetDeliverable {
  sheetName: string;
  columns: string[];
  rows: string[][];
}

export interface AgentGroundSource {
  title: string;
  url: string;
}

export interface AgentStepLog {
  step: string;
  detail: string;
  status: 'done' | 'active' | 'error';
}

export interface AgentRun {
  id: string;
  workflowId: string | null;
  title: string;
  deliverableKind: AgentDeliverableKind;
  prompt: string;
  sourceUrls: string[];
  connectorIds: string[];
  status: 'running' | 'needs_input' | 'completed' | 'error';
  questions: string[];
  userAnswers: string | null;
  stepLogs: AgentStepLog[];
  nextStepIndex?: number;
  summary: string;
  markdownContent: string;
  emailDraft?: EmailDeliverable;
  slides?: SlideItem[];
  spreadsheet?: SpreadsheetDeliverable;
  sources: AgentGroundSource[];
  dispatchedConnectors: { name: string; ok: boolean; statusText: string }[];
  errorMessage?: string;
  createdAt: string;
  completedAt: string | null;
}

export interface ArgonState {
  activeUserId: string;
  activeUserName: string;
  users: LocalUserSummary[];
  profile: StudentProfile;
  memories: MemoryFact[];
  tasks: Task[];
  goals: Goal[];
  captures: CaptureEvent[];
  deviceToken: string;
  aiPlan: AiStudyPlan | null;
  voicePreference: VoiceName;
  conversations: ConversationEntry[];
  undoSnapshots: UndoSnapshot[];
  dailyBrief: DailyBrief | null;
  workflows: AgentWorkflow[];
  agentRuns: AgentRun[];
  connectors: AppConnector[];
}

export interface TaskFilterOptions {
  search: string;
  status: 'all' | 'active' | 'done';
  course: string;
  goalId: string;
  dueBucket: 'all' | 'today' | 'upcoming' | 'overdue';
}

export interface ExtractedTaskDraft {
  title: string;
  course: string;
  notes: string;
  dueDate: string | null;
  dueTime: string | null;
  estimatedMinutes: number;
  priority: TaskPriority;
  goalId: string | null;
}
