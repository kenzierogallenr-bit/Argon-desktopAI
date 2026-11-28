import type {
  ActionReceipt,
  AgentDeliverableKind,
  AgentRun,
  AgentStepType,
  AgentWorkflow,
  AgentWorkflowCadence,
  AiStudyPlan,
  AppConnector,
  AppConnectorKind,
  ArgonState,
  StudentProfile,
  Task,
  VoiceName,
} from '../types/argon';
import { getLocalDateKey } from '../utils/taskLogic';

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
    ...options,
  });

  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export function fetchState(): Promise<ArgonState> {
  return requestJson<ArgonState>('/api/state');
}

export function updateTask(
  id: string,
  payload: Partial<Task>,
): Promise<{ task: Task; state: ArgonState }> {
  return requestJson(`/api/tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteTask(id: string): Promise<{ state: ArgonState }> {
  return requestJson(`/api/tasks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function speakBriefApi(
  text: string,
  voiceName: VoiceName = 'Fenrir',
): Promise<{ audioBase64: string; mimeType: string }> {
  return requestJson('/api/ai/brief/speak', {
    method: 'POST',
    body: JSON.stringify({ text, voiceName }),
  });
}

export function rebalanceScheduleApi(dailyCapMinutes = 180): Promise<{
  moves: { taskId: string; title: string; fromDate: string | null; toDate: string; toTime: string }[];
  undoSnapshotId: string;
  state: ArgonState;
}> {
  return requestJson('/api/schedule/rebalance', {
    method: 'POST',
    body: JSON.stringify({
      todayKey: getLocalDateKey(),
      dailyCapMinutes,
    }),
  });
}

export function smartPrioritizeApi(): Promise<{
  changedCount: number;
  undoSnapshotId: string;
  state: ArgonState;
}> {
  return requestJson('/api/schedule/prioritize', {
    method: 'POST',
    body: JSON.stringify({ todayKey: getLocalDateKey() }),
  });
}

export function undoLastAiActionApi(snapshotId?: string): Promise<{
  restoredLabel: string;
  state: ArgonState;
}> {
  return requestJson('/api/undo', {
    method: 'POST',
    body: JSON.stringify({ snapshotId }),
  });
}

export function generateAiPlan(): Promise<{ aiPlan: AiStudyPlan; state: ArgonState }> {
  return requestJson('/api/ai/plan', {
    method: 'POST',
    body: JSON.stringify({ todayKey: getLocalDateKey() }),
  });
}

export function rotateDeviceToken(): Promise<{ deviceToken: string; state: ArgonState }> {
  return requestJson('/api/device-token/rotate', {
    method: 'POST',
  });
}

export function switchLocalUserApi(userId: string): Promise<{ state: ArgonState }> {
  return requestJson('/api/users/switch', {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });
}

export function createLocalUserApi(name: string): Promise<{ state: ArgonState }> {
  return requestJson('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export function deleteLocalUserApi(userId: string): Promise<{ state: ArgonState }> {
  return requestJson(`/api/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

export function updateProfileApi(
  patch: Partial<StudentProfile>,
): Promise<{ state: ArgonState }> {
  return requestJson('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteMemoryApi(memoryId: string): Promise<{ state: ArgonState }> {
  return requestJson(`/api/memories/${encodeURIComponent(memoryId)}`, {
    method: 'DELETE',
  });
}

export function clearUserDataApi(
  scope: 'memories' | 'all',
): Promise<{ state: ArgonState }> {
  return requestJson('/api/data/clear', {
    method: 'POST',
    body: JSON.stringify({ scope }),
  });
}

export function converseWithArgonApi(text: string): Promise<{
  reply: string;
  receipts: ActionReceipt[];
  undoSnapshotId?: string;
  state: ArgonState;
}> {
  return requestJson('/api/ai/converse', {
    method: 'POST',
    body: JSON.stringify({
      text,
      todayKey: getLocalDateKey(),
    }),
  });
}

export function createWorkflowApi(payload: {
  name: string;
  description: string;
  deliverableKind: AgentDeliverableKind;
  cadence: AgentWorkflowCadence;
  sourceUrls: string[];
  askBeforeRun: boolean;
  steps: { type: AgentStepType; title: string; instruction: string }[];
  connectorIds: string[];
}): Promise<{ workflow: AgentWorkflow; state: ArgonState }> {
  return requestJson('/api/workflows', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteWorkflowApi(id: string): Promise<{ state: ArgonState }> {
  return requestJson(`/api/workflows/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function runWorkflowApi(
  id: string,
  opts?: { userAnswers?: string; skipClarification?: boolean },
): Promise<{ run: AgentRun; state: ArgonState }> {
  return requestJson(`/api/workflows/${encodeURIComponent(id)}/run`, {
    method: 'POST',
    body: JSON.stringify({
      todayKey: getLocalDateKey(),
      ...(opts ?? {}),
    }),
  });
}

export function runDirectAgentApi(payload: {
  prompt: string;
  deliverableKind: AgentDeliverableKind;
  title?: string;
  sourceUrls?: string[];
  connectorIds?: string[];
  askClarification?: boolean;
}): Promise<{ run: AgentRun; state: ArgonState }> {
  return requestJson('/api/agents/run', {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      todayKey: getLocalDateKey(),
    }),
  });
}

export function resumeAgentRunApi(
  runId: string,
  answers: string,
): Promise<{ run: AgentRun; state: ArgonState }> {
  return requestJson(`/api/agents/runs/${encodeURIComponent(runId)}/resume`, {
    method: 'POST',
    body: JSON.stringify({
      answers,
      todayKey: getLocalDateKey(),
    }),
  });
}

export function deleteAgentRunApi(runId: string): Promise<{ state: ArgonState }> {
  return requestJson(`/api/agents/runs/${encodeURIComponent(runId)}`, {
    method: 'DELETE',
  });
}

export function createConnectorApi(payload: {
  name: string;
  kind: AppConnectorKind;
  endpointUrl: string;
  authHeaderName?: string;
  authHeaderValue?: string;
}): Promise<{ connector: AppConnector; state: ArgonState }> {
  return requestJson('/api/connectors', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function toggleConnectorApi(
  id: string,
  enabled: boolean,
): Promise<{ connector: AppConnector; state: ArgonState }> {
  return requestJson(`/api/connectors/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
  });
}

export function testConnectorApi(id: string): Promise<{
  ok: boolean;
  statusText: string;
  state: ArgonState;
}> {
  return requestJson(`/api/connectors/${encodeURIComponent(id)}/test`, {
    method: 'POST',
  });
}

export function deleteConnectorApi(id: string): Promise<{ state: ArgonState }> {
  return requestJson(`/api/connectors/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

