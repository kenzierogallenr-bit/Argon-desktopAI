import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';
import {
  dispatchToConnector,
  executeAgentJob,
  setRunStatusListener,
  validateConnectorUrl,
} from './src/server/agentEngine';
import {
  attachLiveArgonSession,
  converseWithArgon,
  extractTasksFromText,
  generateDailyBriefWithGemini,
  generateStudyPlanWithGemini,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
} from './src/server/geminiService';
import {
  applyUndoSnapshot,
  clearActiveUserData,
  createLocalUser,
  deleteLocalUser,
  deleteMemoryFact,
  loadState,
  pushUndoSnapshot,
  saveState,
  switchLocalUser,
  updateProfileData,
} from './src/server/store';
import type {
  AgentDeliverableKind,
  AgentStepType,
  AgentWorkflow,
  AgentWorkflowCadence,
  AgentWorkflowStep,
  AppConnector,
  AppConnectorKind,
  ArgonState,
  CaptureEvent,
  ExtractedTaskDraft,
  Goal,
  Task,
  TaskPriority,
  TaskSource,
  TaskStatus,
  VoiceName,
} from './src/types/argon';
import {
  addDaysToDateKey,
  applySmartPrioritization,
  computeBalancedSchedule,
  computeProactiveInsights,
  getLocalDateKey,
} from './src/utils/taskLogic';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const sseClients = new Set<express.Response>();
const VALID_VOICES = new Set<VoiceName>(['Zephyr', 'Puck', 'Kore', 'Fenrir', 'Charon']);

function broadcastState(state: ArgonState) {
  const payload = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
  for (const client of sseClients) {
    client.write(payload);
  }
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function createTaskFromDraft(
  draft: ExtractedTaskDraft,
  source: TaskSource,
): Task {
  return {
    id: makeId('task'),
    title: draft.title,
    notes: draft.notes,
    course: draft.course || 'General',
    goalId: draft.goalId ?? null,
    dueDate: draft.dueDate ?? null,
    dueTime: draft.dueTime ?? null,
    estimatedMinutes: draft.estimatedMinutes || 30,
    priority: draft.priority || 'medium',
    status: 'todo',
    source,
    createdAt: new Date().toISOString(),
    completedAt: null,
  };
}

async function startServer() {
  const app = express();

  // Agent runs publish their in-progress state here so the UI sees work as it happens.
  setRunStatusListener((state) => {
    saveState(state);
    broadcastState(state);
  });

  // A restart means no run from the previous process can still be alive.
  {
    const state = loadState();
    let changed = false;
    for (const run of state.agentRuns) {
      if (run.status === 'running') {
        run.status = 'error';
        run.errorMessage = 'Run interrupted by a server restart.';
        run.completedAt = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) saveState(state);
  }

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'argon-local' });
  });

  app.get('/api/state', (_req, res) => {
    const state = loadState();
    res.json(state);
  });

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseClients.add(res);
    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.patch('/api/preferences', (req, res) => {
    const body = req.body as { voicePreference?: VoiceName };
    const state = loadState();
    if (body.voicePreference && VALID_VOICES.has(body.voicePreference)) {
      state.voicePreference = body.voicePreference;
      saveState(state);
      broadcastState(state);
    }
    res.json({ state });
  });

  app.post('/api/tasks', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'Task title is required.' });
      return;
    }

    const state = loadState();
    const validGoalIds = new Set(state.goals.map((g) => g.id));
    const goalId =
      typeof body.goalId === 'string' && validGoalIds.has(body.goalId)
        ? body.goalId
        : null;

    const priority: TaskPriority =
      body.priority === 'high' || body.priority === 'low' || body.priority === 'medium'
        ? body.priority
        : 'medium';

    const status: TaskStatus =
      body.status === 'done' || body.status === 'in_progress' || body.status === 'todo'
        ? body.status
        : 'todo';

    const source: TaskSource =
      body.source === 'voice' || body.source === 'device' ? body.source : 'manual';

    const rawMinutes = Number(body.estimatedMinutes);
    const estimatedMinutes = Number.isFinite(rawMinutes)
      ? Math.max(5, Math.min(480, Math.round(rawMinutes)))
      : 30;

    const newTask: Task = {
      id: makeId('task'),
      title,
      notes: typeof body.notes === 'string' ? body.notes.trim() : '',
      course:
        typeof body.course === 'string' && body.course.trim()
          ? body.course.trim()
          : 'General',
      goalId,
      dueDate:
        typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate)
          ? body.dueDate
          : null,
      dueTime:
        typeof body.dueTime === 'string' && /^\d{2}:\d{2}$/.test(body.dueTime)
          ? body.dueTime
          : null,
      estimatedMinutes,
      priority,
      status,
      source,
      createdAt: new Date().toISOString(),
      completedAt: status === 'done' ? new Date().toISOString() : null,
    };

    state.tasks = [newTask, ...state.tasks];
    state.dailyBrief = computeProactiveInsights(
      state.tasks,
      state.goals,
      getLocalDateKey(),
    );
    saveState(state);
    broadcastState(state);
    res.status(201).json({ task: newTask, state });
  });

  app.post('/api/tasks/batch', (req, res) => {
    const body = req.body as {
      drafts?: ExtractedTaskDraft[];
      transcript?: string;
      source?: 'browser_voice' | 'quick_text' | 'external_device';
      deviceName?: string;
    };

    const drafts = Array.isArray(body.drafts) ? body.drafts : [];
    const validDrafts = drafts.filter(
      (d) => d && typeof d.title === 'string' && d.title.trim().length > 0,
    );

    if (validDrafts.length === 0) {
      res.status(400).json({ error: 'At least one valid task is required.' });
      return;
    }

    const state = loadState();
    const taskSource: TaskSource =
      body.source === 'external_device' ? 'device' : 'voice';

    const createdTasks = validDrafts.map((d) =>
      createTaskFromDraft(
        {
          ...d,
          title: d.title.trim(),
        },
        taskSource,
      ),
    );

    state.tasks = [...createdTasks, ...state.tasks];

    if (typeof body.transcript === 'string' && body.transcript.trim()) {
      const capture: CaptureEvent = {
        id: makeId('cap'),
        transcript: body.transcript.trim(),
        source: body.source || 'quick_text',
        deviceName: body.deviceName || 'Desktop Voice',
        extractedTaskIds: createdTasks.map((t) => t.id),
        extractedTitles: createdTasks.map((t) => t.title),
        createdAt: new Date().toISOString(),
        status: 'processed',
      };
      state.captures = [capture, ...state.captures].slice(0, 50);
    }

    state.dailyBrief = computeProactiveInsights(
      state.tasks,
      state.goals,
      getLocalDateKey(),
    );
    saveState(state);
    broadcastState(state);
    res.status(201).json({ tasks: createdTasks, state });
  });

  app.patch('/api/tasks/:id', (req, res) => {
    const { id } = req.params;
    const body = req.body as Record<string, unknown>;
    const state = loadState();
    const idx = state.tasks.findIndex((t) => t.id === id);

    if (idx === -1) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const existing = state.tasks[idx];
    const validGoalIds = new Set(state.goals.map((g) => g.id));

    const nextStatus: TaskStatus =
      body.status === 'todo' || body.status === 'in_progress' || body.status === 'done'
        ? body.status
        : existing.status;

    const nextCompletedAt =
      nextStatus === 'done'
        ? existing.completedAt ?? new Date().toISOString()
        : null;

    const nextPriority: TaskPriority =
      body.priority === 'high' || body.priority === 'medium' || body.priority === 'low'
        ? body.priority
        : existing.priority;

    const rawMinutes =
      body.estimatedMinutes !== undefined
        ? Number(body.estimatedMinutes)
        : existing.estimatedMinutes;
    const estimatedMinutes = Number.isFinite(rawMinutes)
      ? Math.max(5, Math.min(480, Math.round(rawMinutes)))
      : existing.estimatedMinutes;

    const updated: Task = {
      ...existing,
      title:
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim()
          : existing.title,
      notes: typeof body.notes === 'string' ? body.notes : existing.notes,
      course:
        typeof body.course === 'string' && body.course.trim()
          ? body.course.trim()
          : existing.course,
      goalId:
        body.goalId === null
          ? null
          : typeof body.goalId === 'string' && validGoalIds.has(body.goalId)
            ? body.goalId
            : existing.goalId,
      dueDate:
        body.dueDate === null
          ? null
          : typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate)
            ? body.dueDate
            : existing.dueDate,
      dueTime:
        body.dueTime === null
          ? null
          : typeof body.dueTime === 'string' && /^\d{2}:\d{2}$/.test(body.dueTime)
            ? body.dueTime
            : existing.dueTime,
      estimatedMinutes,
      priority: nextPriority,
      status: nextStatus,
      completedAt: nextCompletedAt,
    };

    state.tasks[idx] = updated;
    state.dailyBrief = computeProactiveInsights(
      state.tasks,
      state.goals,
      getLocalDateKey(),
    );
    saveState(state);
    broadcastState(state);
    res.json({ task: updated, state });
  });

  app.delete('/api/tasks/:id', (req, res) => {
    const { id } = req.params;
    const state = loadState();
    const before = state.tasks.length;
    state.tasks = state.tasks.filter((t) => t.id !== id);
    if (state.tasks.length === before) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    state.dailyBrief = computeProactiveInsights(
      state.tasks,
      state.goals,
      getLocalDateKey(),
    );
    saveState(state);
    broadcastState(state);
    res.json({ state });
  });

  app.post('/api/goals', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'Goal title is required.' });
      return;
    }

    const state = loadState();
    const newGoal: Goal = {
      id: makeId('goal'),
      title,
      area:
        typeof body.area === 'string' && body.area.trim()
          ? body.area.trim()
          : 'Academics',
      targetDate:
        typeof body.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.targetDate)
          ? body.targetDate
          : null,
      description: typeof body.description === 'string' ? body.description.trim() : '',
      createdAt: new Date().toISOString(),
    };

    state.goals = [...state.goals, newGoal];
    saveState(state);
    broadcastState(state);
    res.status(201).json({ goal: newGoal, state });
  });

  app.patch('/api/goals/:id', (req, res) => {
    const { id } = req.params;
    const body = req.body as Record<string, unknown>;
    const state = loadState();
    const idx = state.goals.findIndex((g) => g.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Goal not found.' });
      return;
    }

    const existing = state.goals[idx];
    const updated: Goal = {
      ...existing,
      title:
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim()
          : existing.title,
      area:
        typeof body.area === 'string' && body.area.trim()
          ? body.area.trim()
          : existing.area,
      targetDate:
        body.targetDate === null
          ? null
          : typeof body.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.targetDate)
            ? body.targetDate
            : existing.targetDate,
      description:
        typeof body.description === 'string'
          ? body.description.trim()
          : existing.description,
    };

    state.goals[idx] = updated;
    saveState(state);
    broadcastState(state);
    res.json({ goal: updated, state });
  });

  app.delete('/api/goals/:id', (req, res) => {
    const { id } = req.params;
    const state = loadState();
    const before = state.goals.length;
    state.goals = state.goals.filter((g) => g.id !== id);
    if (state.goals.length === before) {
      res.status(404).json({ error: 'Goal not found.' });
      return;
    }
    state.tasks = state.tasks.map((t) =>
      t.goalId === id ? { ...t, goalId: null } : t,
    );
    saveState(state);
    broadcastState(state);
    res.json({ state });
  });

  app.post('/api/ai/extract', async (req, res) => {
    try {
      const body = req.body as {
        text?: string;
        audioBase64?: string;
        mimeType?: string;
        todayKey?: string;
      };

      let transcript = typeof body.text === 'string' ? body.text.trim() : '';
      if (!transcript && body.audioBase64) {
        transcript = await transcribeAudioWithGemini(
          body.audioBase64,
          body.mimeType || 'audio/webm',
        );
      }

      if (!transcript) {
        res.status(400).json({ error: 'Provide either spoken audio or text to extract tasks.' });
        return;
      }

      const state = loadState();
      const todayKey =
        typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
          ? body.todayKey
          : getLocalDateKey();

      const drafts = await extractTasksFromText(transcript, state.goals, todayKey);
      res.json({ transcript, drafts });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to extract tasks with AI.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/converse', async (req, res) => {
    try {
      const body = req.body as { text?: string; todayKey?: string };
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) {
        res.status(400).json({ error: 'Say or type something for Argon first.' });
        return;
      }

      const state = loadState();
      const todayKey =
        typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
          ? body.todayKey
          : getLocalDateKey();

      const result = await converseWithArgon(text, state, todayKey);
      saveState(state);
      broadcastState(state);
      res.json({ ...result, state });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to process command.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/brief', async (req, res) => {
    try {
      const state = loadState();
      const body = (req.body || {}) as { todayKey?: string };
      const todayKey =
        typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
          ? body.todayKey
          : getLocalDateKey();

      const dailyBrief = await generateDailyBriefWithGemini(state, todayKey);
      state.dailyBrief = dailyBrief;
      saveState(state);
      broadcastState(state);
      res.json({ dailyBrief, state });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to refresh daily brief.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/brief/speak', async (req, res) => {
    try {
      const body = (req.body || {}) as { text?: string; voiceName?: VoiceName };
      const state = loadState();
      const text =
        typeof body.text === 'string' && body.text.trim()
          ? body.text.trim()
          : state.dailyBrief?.spokenSummary ||
            'Your schedule is ready whenever you want to review it.';
      const voiceName =
        body.voiceName && VALID_VOICES.has(body.voiceName)
          ? body.voiceName
          : state.voicePreference;

      const audioBase64 = await synthesizeSpeechWithGemini(text, voiceName);
      res.json({ audioBase64, mimeType: 'audio/wav' });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to synthesize speech.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/schedule/rebalance', (req, res) => {
    const state = loadState();
    const body = (req.body || {}) as { todayKey?: string; dailyCapMinutes?: number };
    const todayKey =
      typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
        ? body.todayKey
        : getLocalDateKey();
    const cap = Number.isFinite(Number(body.dailyCapMinutes))
      ? Math.max(60, Math.min(480, Math.round(Number(body.dailyCapMinutes))))
      : 180;

    const snapshot = pushUndoSnapshot(state, 'Before Auto-Reschedule');
    const { updatedTasks, moves } = computeBalancedSchedule(state.tasks, todayKey, cap);
    state.tasks = updatedTasks;
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    saveState(state);
    broadcastState(state);
    res.json({ moves, undoSnapshotId: snapshot.id, state });
  });

  app.post('/api/schedule/prioritize', (req, res) => {
    const state = loadState();
    const body = (req.body || {}) as { todayKey?: string };
    const todayKey =
      typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
        ? body.todayKey
        : getLocalDateKey();

    const snapshot = pushUndoSnapshot(state, 'Before Smart Prioritization');
    const { updatedTasks, changedIds } = applySmartPrioritization(state.tasks, todayKey);
    state.tasks = updatedTasks;
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    saveState(state);
    broadcastState(state);
    res.json({ changedCount: changedIds.length, undoSnapshotId: snapshot.id, state });
  });

  app.post('/api/undo', (req, res) => {
    const body = (req.body || {}) as { snapshotId?: string };
    const state = loadState();
    const { restored } = applyUndoSnapshot(state, body.snapshotId);
    if (!restored) {
      res.status(404).json({ error: 'No recent action to undo.' });
      return;
    }
    saveState(state);
    broadcastState(state);
    res.json({ restoredLabel: restored.label, state });
  });

  app.post('/api/capture', async (req, res) => {
    const state = loadState();
    const headerKey =
      req.header('x-argon-device-key') ||
      req.header('authorization')?.replace(/^Bearer\s+/i, '').trim();

    if (headerKey && headerKey !== state.deviceToken) {
      res.status(401).json({ error: 'Invalid Argon device key.' });
      return;
    }

    const body = req.body as {
      text?: string;
      audioBase64?: string;
      mimeType?: string;
      deviceName?: string;
      todayKey?: string;
    };

    const deviceName =
      typeof body.deviceName === 'string' && body.deviceName.trim()
        ? body.deviceName.trim()
        : 'External Device';

    try {
      let transcript = typeof body.text === 'string' ? body.text.trim() : '';
      if (!transcript && body.audioBase64) {
        transcript = await transcribeAudioWithGemini(
          body.audioBase64,
          body.mimeType || 'audio/webm',
        );
      }

      if (!transcript) {
        res.status(400).json({ error: 'Payload must include text or audioBase64.' });
        return;
      }

      const todayKey =
        typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
          ? body.todayKey
          : getLocalDateKey();

      const drafts = await extractTasksFromText(transcript, state.goals, todayKey);
      const createdTasks = drafts.map((d) => createTaskFromDraft(d, 'device'));

      state.tasks = [...createdTasks, ...state.tasks];
      const capture: CaptureEvent = {
        id: makeId('cap'),
        transcript,
        source: 'external_device',
        deviceName,
        extractedTaskIds: createdTasks.map((t) => t.id),
        extractedTitles: createdTasks.map((t) => t.title),
        createdAt: new Date().toISOString(),
        status: 'processed',
      };
      state.captures = [capture, ...state.captures].slice(0, 50);
      state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

      saveState(state);
      broadcastState(state);
      res.status(201).json({ capture, tasks: createdTasks, state });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Device capture processing failed.';
      const capture: CaptureEvent = {
        id: makeId('cap'),
        transcript: typeof body.text === 'string' ? body.text.trim() : '(Audio payload)',
        source: 'external_device',
        deviceName,
        extractedTaskIds: [],
        extractedTitles: [],
        createdAt: new Date().toISOString(),
        status: 'error',
        errorMessage: message,
      };
      state.captures = [capture, ...state.captures].slice(0, 50);
      saveState(state);
      broadcastState(state);
      res.status(500).json({ error: message, capture, state });
    }
  });

  app.post('/api/ai/plan', async (req, res) => {
    try {
      const state = loadState();
      const body = (req.body || {}) as { todayKey?: string };
      const todayKey =
        typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
          ? body.todayKey
          : getLocalDateKey();

      const aiPlan = await generateStudyPlanWithGemini(
        state.tasks,
        state.goals,
        todayKey,
      );
      state.aiPlan = aiPlan;
      saveState(state);
      broadcastState(state);
      res.json({ aiPlan, state });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to build study plan.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/device-token/rotate', (_req, res) => {
    const state = loadState();
    state.deviceToken = `arg_dev_${crypto.randomBytes(6).toString('hex')}`;
    saveState(state);
    broadcastState(state);
    res.json({ deviceToken: state.deviceToken, state });
  });

  app.post('/api/users/switch', (req, res) => {
    try {
      const { userId } = (req.body || {}) as { userId?: string };
      if (!userId) {
        res.status(400).json({ error: 'userId is required.' });
        return;
      }
      const state = switchLocalUser(userId);
      broadcastState(state);
      res.json({ state });
    } catch (error) {
      res.status(404).json({
        error: error instanceof Error ? error.message : 'Unable to switch user.',
      });
    }
  });

  app.post('/api/users', (req, res) => {
    try {
      const { name } = (req.body || {}) as { name?: string };
      if (!name || !name.trim()) {
        res.status(400).json({ error: 'User profile name is required.' });
        return;
      }
      const state = createLocalUser(name);
      broadcastState(state);
      res.status(201).json({ state });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to create user.',
      });
    }
  });

  app.delete('/api/users/:id', (req, res) => {
    try {
      const state = deleteLocalUser(req.params.id);
      broadcastState(state);
      res.json({ state });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to delete user.',
      });
    }
  });

  app.patch('/api/profile', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const patch: Record<string, string | null> = {};
    for (const key of [
      'name',
      'schoolSystem',
      'gradeOrYear',
      'deviceSetup',
      'studyPreferences',
    ]) {
      if (key in body) {
        const v = body[key];
        patch[key] = typeof v === 'string' && v.trim() ? v.trim() : null;
      }
    }
    const state = updateProfileData(patch);
    broadcastState(state);
    res.json({ state });
  });

  app.delete('/api/memories/:id', (req, res) => {
    const state = deleteMemoryFact(req.params.id);
    broadcastState(state);
    res.json({ state });
  });

  app.post('/api/data/clear', (req, res) => {
    const body = (req.body || {}) as { scope?: 'memories' | 'all' };
    const scope = body.scope === 'memories' ? 'memories' : 'all';
    const state = clearActiveUserData(scope);
    broadcastState(state);
    res.json({ state });
  });

  // Agentic Workflows CRUD & Execution
  app.post('/api/workflows', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (!name || !description) {
      res.status(400).json({ error: 'Workflow name and mission description are required.' });
      return;
    }

    const validKinds = new Set<AgentDeliverableKind>([
      'email',
      'ppt',
      'homework',
      'spreadsheet',
      'research',
      'report',
    ]);
    const deliverableKind = validKinds.has(body.deliverableKind as AgentDeliverableKind)
      ? (body.deliverableKind as AgentDeliverableKind)
      : 'research';

    const validCadences = new Set<AgentWorkflowCadence>(['manual', 'daily', 'weekly', 'monthly']);
    const cadence = validCadences.has(body.cadence as AgentWorkflowCadence)
      ? (body.cadence as AgentWorkflowCadence)
      : 'manual';

    const sourceUrls = Array.isArray(body.sourceUrls)
      ? body.sourceUrls
          .map((u) => String(u).trim())
          .filter((u) => /^https?:\/\//i.test(u))
      : [];

    const validStepTypes = new Set<AgentStepType>([
      'web_search',
      'url_extract',
      'ask_clarification',
      'analyze_memory',
      'generate_deliverable',
      'dispatch_connector',
    ]);

    const rawSteps = Array.isArray(body.steps) ? body.steps : [];
    const steps: AgentWorkflowStep[] = rawSteps
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s) => ({
        id: makeId('step'),
        type: validStepTypes.has(s.type as AgentStepType)
          ? (s.type as AgentStepType)
          : 'web_search',
        title:
          typeof s.title === 'string' && s.title.trim()
            ? s.title.trim()
            : 'Execute Step',
        instruction:
          typeof s.instruction === 'string' ? s.instruction.trim() : description,
      }));

    if (steps.length === 0) {
      steps.push(
        {
          id: makeId('step'),
          type: 'analyze_memory',
          title: 'Analyze Profile & Past Experience',
          instruction: 'Use stored memories and goals.',
        },
        {
          id: makeId('step'),
          type: sourceUrls.length > 0 ? 'url_extract' : 'web_search',
          title: sourceUrls.length > 0 ? 'Extract Sources & Research' : 'Search Web Online',
          instruction: description,
        },
        {
          id: makeId('step'),
          type: 'generate_deliverable',
          title: `Generate ${deliverableKind.toUpperCase()} Output`,
          instruction: `Produce structured ${deliverableKind} output.`,
        },
      );
    }

    const state = loadState();
    const validConnectorIds = new Set(state.connectors.map((c) => c.id));
    const connectorIds = Array.isArray(body.connectorIds)
      ? body.connectorIds.map(String).filter((id) => validConnectorIds.has(id))
      : [];

    const workflow: AgentWorkflow = {
      id: makeId('wf'),
      name,
      description,
      cadence,
      deliverableKind,
      sourceUrls,
      askBeforeRun: Boolean(body.askBeforeRun),
      steps,
      connectorIds,
      lastRunAt: null,
      nextRunDue:
        cadence === 'daily'
          ? addDaysToDateKey(getLocalDateKey(), 1)
          : cadence === 'weekly'
            ? addDaysToDateKey(getLocalDateKey(), 7)
            : cadence === 'monthly'
              ? addDaysToDateKey(getLocalDateKey(), 30)
              : null,
      createdAt: new Date().toISOString(),
    };

    state.workflows = [workflow, ...state.workflows];
    saveState(state);
    broadcastState(state);
    res.status(201).json({ workflow, state });
  });

  app.patch('/api/workflows/:id', (req, res) => {
    const state = loadState();
    const idx = state.workflows.findIndex((w) => w.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const existing = state.workflows[idx];

    const validKinds = new Set<AgentDeliverableKind>([
      'email',
      'ppt',
      'homework',
      'spreadsheet',
      'research',
      'report',
    ]);
    const validCadences = new Set<AgentWorkflowCadence>(['manual', 'daily', 'weekly', 'monthly']);
    const validStepTypes = new Set<AgentStepType>([
      'web_search',
      'url_extract',
      'ask_clarification',
      'analyze_memory',
      'generate_deliverable',
      'dispatch_connector',
    ]);

    const cadence = validCadences.has(body.cadence as AgentWorkflowCadence)
      ? (body.cadence as AgentWorkflowCadence)
      : existing.cadence;
    const deliverableKind = validKinds.has(body.deliverableKind as AgentDeliverableKind)
      ? (body.deliverableKind as AgentDeliverableKind)
      : existing.deliverableKind;

    const updated: AgentWorkflow = {
      ...existing,
      name:
        typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name,
      description:
        typeof body.description === 'string' && body.description.trim()
          ? body.description.trim()
          : existing.description,
      cadence,
      deliverableKind,
      askBeforeRun:
        typeof body.askBeforeRun === 'boolean' ? body.askBeforeRun : existing.askBeforeRun,
      sourceUrls: Array.isArray(body.sourceUrls)
        ? body.sourceUrls.map(String).filter((u) => /^https?:\/\//i.test(u))
        : existing.sourceUrls,
      connectorIds: Array.isArray(body.connectorIds)
        ? body.connectorIds
            .map(String)
            .filter((id) => state.connectors.some((c) => c.id === id))
        : existing.connectorIds,
      steps: Array.isArray(body.steps)
        ? body.steps
            .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
            .map((s) => ({
              id: makeId('step'),
              type: validStepTypes.has(s.type as AgentStepType)
                ? (s.type as AgentStepType)
                : 'web_search',
              title:
                typeof s.title === 'string' && s.title.trim()
                  ? s.title.trim()
                  : 'Execute Step',
              instruction:
                typeof s.instruction === 'string' ? s.instruction.trim() : existing.description,
            }))
        : existing.steps,
      nextRunDue:
        body.cadence && cadence !== existing.cadence
          ? cadence === 'daily'
            ? addDaysToDateKey(getLocalDateKey(), 1)
            : cadence === 'weekly'
              ? addDaysToDateKey(getLocalDateKey(), 7)
              : cadence === 'monthly'
                ? addDaysToDateKey(getLocalDateKey(), 30)
                : null
          : existing.nextRunDue,
    };

    state.workflows[idx] = updated;
    saveState(state);
    broadcastState(state);
    res.json({ workflow: updated, state });
  });

  app.delete('/api/workflows/:id', (req, res) => {
    const state = loadState();
    const before = state.workflows.length;
    state.workflows = state.workflows.filter((w) => w.id !== req.params.id);
    if (state.workflows.length === before) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    saveState(state);
    broadcastState(state);
    res.json({ state });
  });

  app.post('/api/workflows/:id/run', async (req, res) => {
    try {
      const state = loadState();
      const workflow = state.workflows.find((w) => w.id === req.params.id);
      if (!workflow) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }

      const body = (req.body || {}) as {
        todayKey?: string;
        userAnswers?: string;
        skipClarification?: boolean;
      };
      const todayKey =
        typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
          ? body.todayKey
          : getLocalDateKey();

      const run = await executeAgentJob({
        state,
        prompt: workflow.description,
        deliverableKind: workflow.deliverableKind,
        title: workflow.name,
        workflow,
        userAnswers: typeof body.userAnswers === 'string' ? body.userAnswers.trim() : null,
        askClarification: body.skipClarification ? false : workflow.askBeforeRun,
        todayKey,
      });

      saveState(state);
      broadcastState(state);
      res.json({ run, state });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Workflow execution failed.',
      });
    }
  });

  app.post('/api/agents/run', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        prompt?: string;
        deliverableKind?: AgentDeliverableKind;
        title?: string;
        sourceUrls?: string[];
        connectorIds?: string[];
        askClarification?: boolean;
        todayKey?: string;
      };

      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        res.status(400).json({ error: 'Tell the agent what work to execute first.' });
        return;
      }

      const validKinds = new Set<AgentDeliverableKind>([
        'email',
        'ppt',
        'homework',
        'spreadsheet',
        'research',
        'report',
      ]);
      const deliverableKind = validKinds.has(body.deliverableKind as AgentDeliverableKind)
        ? (body.deliverableKind as AgentDeliverableKind)
        : 'research';

      const todayKey =
        typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
          ? body.todayKey
          : getLocalDateKey();

      const state = loadState();
      const run = await executeAgentJob({
        state,
        prompt,
        deliverableKind,
        title: body.title,
        sourceUrls: Array.isArray(body.sourceUrls) ? body.sourceUrls.map(String) : [],
        connectorIds: Array.isArray(body.connectorIds) ? body.connectorIds.map(String) : [],
        askClarification: Boolean(body.askClarification),
        todayKey,
      });

      saveState(state);
      broadcastState(state);
      res.status(201).json({ run, state });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Agent run failed.',
      });
    }
  });

  app.post('/api/agents/runs/:id/resume', async (req, res) => {
    try {
      const state = loadState();
      const existing = state.agentRuns.find((r) => r.id === req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Agent run not found.' });
        return;
      }
      const body = (req.body || {}) as { answers?: string; todayKey?: string };
      const answers = typeof body.answers === 'string' ? body.answers.trim() : '';
      if (!answers) {
        res.status(400).json({ error: 'Provide answers so Argon can continue execution.' });
        return;
      }

      const workflow = existing.workflowId
        ? state.workflows.find((w) => w.id === existing.workflowId) ?? null
        : null;
      const todayKey =
        typeof body.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayKey)
          ? body.todayKey
          : getLocalDateKey();

      const run = await executeAgentJob({
        state,
        prompt: existing.prompt,
        deliverableKind: existing.deliverableKind,
        title: existing.title,
        workflow,
        sourceUrls: existing.sourceUrls,
        connectorIds: existing.connectorIds,
        userAnswers: answers,
        askClarification: false,
        existingRunId: existing.id,
        todayKey,
      });

      saveState(state);
      broadcastState(state);
      res.json({ run, state });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to resume agent run.',
      });
    }
  });

  app.delete('/api/agents/runs/:id', (req, res) => {
    const state = loadState();
    state.agentRuns = state.agentRuns.filter((r) => r.id !== req.params.id);
    saveState(state);
    broadcastState(state);
    res.json({ state });
  });

  // App Connectors & Webhooks CRUD + Live Ping
  app.post('/api/connectors', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const endpointUrl = typeof body.endpointUrl === 'string' ? body.endpointUrl.trim() : '';
    if (!name || !endpointUrl) {
      res.status(400).json({ error: 'Connector name and webhook URL are required.' });
      return;
    }
    const urlCheck = validateConnectorUrl(endpointUrl);
    if (!urlCheck.ok) {
      res.status(400).json({ error: urlCheck.reason });
      return;
    }

    const validKinds = new Set<AppConnectorKind>([
      'codex',
      'chatgpt',
      'sheets',
      'email_webhook',
      'slack',
      'custom_webhook',
    ]);
    const kind = validKinds.has(body.kind as AppConnectorKind)
      ? (body.kind as AppConnectorKind)
      : 'custom_webhook';

    const state = loadState();
    const connector: AppConnector = {
      id: makeId('conn'),
      name,
      kind,
      endpointUrl: urlCheck.url.toString(),
      authHeaderName:
        typeof body.authHeaderName === 'string' ? body.authHeaderName.trim() : '',
      authHeaderValue:
        typeof body.authHeaderValue === 'string' ? body.authHeaderValue.trim() : '',
      enabled: body.enabled !== false,
      lastTriggeredAt: null,
      lastStatus: null,
      createdAt: new Date().toISOString(),
    };

    state.connectors = [connector, ...state.connectors];
    saveState(state);
    broadcastState(state);
    res.status(201).json({ connector, state });
  });

  app.patch('/api/connectors/:id', (req, res) => {
    const state = loadState();
    const idx = state.connectors.findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Connector not found.' });
      return;
    }
    const body = (req.body || {}) as { enabled?: boolean };
    if (typeof body.enabled === 'boolean') {
      state.connectors[idx].enabled = body.enabled;
    }
    saveState(state);
    broadcastState(state);
    res.json({ connector: state.connectors[idx], state });
  });

  app.post('/api/connectors/:id/test', async (req, res) => {
    const state = loadState();
    const connector = state.connectors.find((c) => c.id === req.params.id);
    if (!connector) {
      res.status(404).json({ error: 'Connector not found.' });
      return;
    }
    const result = await dispatchToConnector(connector, {
      event: 'argon.connector.test',
      connectorId: connector.id,
      connectorName: connector.name,
      student: state.activeUserName,
      timestamp: new Date().toISOString(),
    });
    connector.lastTriggeredAt = new Date().toISOString();
    connector.lastStatus = result.statusText;
    saveState(state);
    broadcastState(state);
    res.json({ ...result, state });
  });

  app.delete('/api/connectors/:id', (req, res) => {
    const state = loadState();
    state.connectors = state.connectors.filter((c) => c.id !== req.params.id);
    state.workflows = state.workflows.map((w) => ({
      ...w,
      connectorIds: w.connectorIds.filter((cid) => cid !== req.params.id),
    }));
    saveState(state);
    broadcastState(state);
    res.json({ state });
  });

  // Always-on scheduler: executes due recurring workflows while the app is running.
  const runningWorkflowIds = new Set<string>();

  async function runDueWorkflows(): Promise<number> {
    const state = loadState();
    const todayKey = getLocalDateKey();
    const due = state.workflows.filter(
      (w) =>
        w.cadence !== 'manual' &&
        Boolean(w.nextRunDue) &&
        w.nextRunDue! <= todayKey &&
        !runningWorkflowIds.has(w.id),
    );

    for (const workflow of due) {
      runningWorkflowIds.add(workflow.id);
      try {
        const run = await executeAgentJob({
          state,
          prompt: workflow.description,
          deliverableKind: workflow.deliverableKind,
          title: workflow.name,
          workflow,
          askClarification: false,
          todayKey,
        });
        saveState(state);
        broadcastState(state);
        console.log(
          `[scheduler] ${workflow.name}: ${run.status} (${run.deliverableKind})`,
        );
      } catch (err) {
        console.error(
          `[scheduler] ${workflow.name} failed:`,
          err instanceof Error ? err.message : err,
        );
      } finally {
        runningWorkflowIds.delete(workflow.id);
      }
    }
    return due.length;
  }

  setInterval(() => {
    void runDueWorkflows();
  }, 60_000).unref();
  const initialScheduleCheck = setTimeout(() => {
    void runDueWorkflows();
  }, 5_000);
  initialScheduleCheck.unref();

  app.post('/api/workflows/run-due', async (_req, res) => {
    try {
      const count = await runDueWorkflows();
      res.json({ queued: count, state: loadState() });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Due workflow check failed.',
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const urlPath = request.url?.split('?')[0];
    if (urlPath === '/api/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        attachLiveArgonSession(ws, (nextState) => {
          broadcastState(nextState);
        });
      });
    } else {
      socket.destroy();
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Argon workspace running on http://localhost:${PORT}`);
  });
}

startServer();
