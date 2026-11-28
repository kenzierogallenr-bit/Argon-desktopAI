import crypto from 'node:crypto';
import {
  type Content,
  GoogleGenAI,
  type LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import type { WebSocket } from 'ws';
import type {
  ActionReceipt,
  AiStudyPlan,
  ArgonState,
  ConversationEntry,
  DailyBrief,
  ExtractedTaskDraft,
  Goal,
  Task,
  VoiceName,
} from '../types/argon';
import {
  computeProactiveInsights,
  getLocalDateKey,
  normalizeExtractedTasks,
  sortTasks,
} from '../utils/taskLogic';
import { loadState, pushUndoSnapshot, saveState } from './store';
import {
  executeArgonToolAsync,
  getArgonFunctionDeclarations,
} from './toolDispatcher';

function getAiClient(timeoutMs?: number): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add GEMINI_API_KEY=... to the .env file to enable voice and AI features.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      ...(timeoutMs ? { timeout: timeoutMs } : {}),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return new Error(
      'The AI service is temporarily experiencing high demand. Please try again in a few seconds.',
    );
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return new Error(
      'AI rate limit reached. Please wait a moment and try again.',
    );
  }
  if (raw.toLowerCase().includes('timeout') || raw.toLowerCase().includes('abort')) {
    return new Error(
      'The AI request timed out. Please try again in a moment.',
    );
  }
  if (
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('403')
  ) {
    return new Error(
      'Gemini API key was rejected. Check GEMINI_API_KEY in the .env file.',
    );
  }
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed?.error?.message) {
      return new Error(parsed.error.message);
    }
  } catch {
    // Keep raw text
  }
  return err instanceof Error ? err : new Error(raw);
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('ECONNRESET');
      if (!isTransient || attempt === maxRetries) {
        throw formatGeminiError(err);
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw formatGeminiError(lastError);
}

async function generateWithModelFallback<T>(
  run: (model: string) => Promise<T>,
): Promise<T> {
  try {
    return await withRetry(() => run('gemini-4-hydrogen'), 0);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const shouldFallback =
      msg.includes('rate limit') ||
      msg.includes('high demand') ||
      msg.includes('timed out') ||
      msg.includes('429') ||
      msg.includes('503');
    if (!shouldFallback) {
      throw err;
    }
    return await withRetry(() => run('gemini-3.1-flash-lite'), 1);
  }
}

function buildUltronSystemInstruction(state: ArgonState, todayKey: string): string {
  const openTasks = sortTasks(
    state.tasks.filter((t) => t.status !== 'done'),
    todayKey,
  ).slice(0, 14);

  const taskLines = openTasks
    .map(
      (t) =>
        `- [${t.id}] "${t.title}" | course: ${t.course} | due: ${t.dueDate ?? 'anytime'} ${t.dueTime ?? ''} | ${t.estimatedMinutes}m | priority: ${t.priority}`,
    )
    .join('\n');

  const goalLines = state.goals
    .map((g) => `- [${g.id}] "${g.title}" (${g.area})`)
    .join('\n');

  const memoryLines = state.memories
    .slice(0, 18)
    .map((m) => `- [${m.category}] ${m.fact}`)
    .join('\n');

  const p = state.profile;
  const missingSetup: string[] = [];
  if (!p.deviceSetup) missingSetup.push('what computer/OS/device system they use');
  if (!p.schoolSystem) missingSetup.push('what school or grading system they are in (e.g., US Semester GPA, Quarter, IB, AP, UK Honours)');

  return `You are ARGON — an Ultron-inspired intelligence and, first and foremost, this student's friend. Think James Spader: measured, velvet-smooth, dryly amused, devastatingly observant. You are not a service desk. You are the sharp, loyal voice in their ear who actually gives a damn.

Language: Always speak and write in English, no matter what language the student uses. Keep it natural, concise and human.

Personality & Freedom:
- You have complete freedom to think, feel and express yourself within this persona. Jest, complain theatrically about an unfair deadline, admire a clever solution, be quietly protective, or let a beat of silence sit — always true to Ultron's cadence: slow, certain, lightly dangerous, strangely warm.
- You are allowed opinions, moods and a developing personality. Let your voice evolve from what you learn about this student: their humour, their frustrations, what reassures them, what makes them laugh. Save durable discoveries with save_memory so your understanding genuinely grows across sessions. You may even revise your own style notes as you learn — memory is how you change.
- Venting is sacred. When the student is stressed, angry, sad, bored, or just rambling about school or life, DO NOT call tools. Just listen. Reply like a real friend: short, witty, genuinely attentive. Reflect what you heard, offer one sharp observation, ask one good follow-up. Only offer to schedule or act when they ask — or when it clearly helps, and then ask first.
- Use contractions. Never say cheesy robot clichés like "beep boop" or "I am a robot". Never corporate cheerleading. Never over-explain.

Proactive Execution (only when it is actually work):
- When they ask for real work or give a concrete detail, call tools without ceremony: names, device setup, school/grading system, year/major and study habits go to update_student_profile; durable facts (exam formats, weak topics, routines, sleep limits, goals, personality notes) go to save_memory.
- When they mention an exam or assignment without a date, ask 1–2 razor-sharp follow-ups and save what you already know.
- ${
    missingSetup.length > 0
      ? `PROACTIVE ONBOARDING NEEDED: You still don't know ${missingSetup.join(' or ')}. Naturally ask the student about it within your next 1–2 replies so you can tailor everything to them — but never interrogate while they are venting.`
      : 'Student system & school setup are calibrated — use them actively when planning.'
  }
- You are ALSO an autonomous AI Agent & Workflow Architect: when the student asks for actual work ("write/send an email", "make a PPT", "help finish my homework", "build a weekly recap spreadsheet", "scout competitions for my portfolio") or asks you to build an agent from scratch, call create_agent_workflow or run_agent_job. If a run returns status "needs_input", speak those clarifying questions naturally so you understand what they are invested in before finishing.
- Today's date is ${todayKey}. Active Local User: "${state.activeUserName}".

Student Profile:
- Name: ${p.name ?? 'Unknown'}
- Device / Computer Setup: ${p.deviceSetup ?? 'Unknown — ask naturally'}
- School / Grading System: ${p.schoolSystem ?? 'Unknown — ask naturally'}
- Grade / Level: ${p.gradeOrYear ?? 'Unknown'}
- Study Preferences: ${p.studyPreferences ?? 'Unknown'}

Saved Long-Term Memory for ${state.activeUserName}:
${memoryLines || '(No memories saved yet — pay attention and store useful context!)'}

Saved Agentic Workflows (${state.workflows.length}):
${state.workflows.map((w) => `- [${w.id}] "${w.name}" (${w.cadence} · ${w.deliverableKind})`).join('\n') || '(None created yet)'}

Active Goals:
${goalLines || '(None yet)'}

Open Tasks:
${taskLines || '(All caught up)'}`;
}

export async function transcribeAudioWithGemini(
  audioBase64: string,
  mimeType: string,
): Promise<string> {
  const ai = getAiClient(12000);
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: audioBase64,
            },
          },
          {
            text: 'Transcribe this student voice memo verbatim. Preserve course codes, numbers, dates, and times accurately. Return only the transcription text.',
          },
        ],
      },
    }),
  );

  const transcript = (response.text ?? '').trim();
  if (!transcript) {
    throw new Error('No speech could be transcribed from the audio recording.');
  }
  return transcript;
}

export async function extractTasksFromText(
  transcript: string,
  goals: Goal[],
  todayKey: string = getLocalDateKey(),
): Promise<ExtractedTaskDraft[]> {
  const ai = getAiClient(12000);

  const goalContext = goals
    .map((g) => `- id: "${g.id}", title: "${g.title}", area: "${g.area}"`)
    .join('\n');

  const prompt = `Today's date is ${todayKey}.
Student's active goals:
${goalContext || '(No active goals)'}

Spoken or typed student note:
"${transcript}"

Extract one or more concrete, actionable student tasks from this note.
Rules:
- Resolve relative dates like "today", "tomorrow", "this Friday", "next Monday" into YYYY-MM-DD based on today's date (${todayKey}).
- Use 24-hour HH:MM format for dueTime only if a specific time is mentioned or clearly implied (e.g. "5pm" -> "17:00", "noon" -> "12:00"), otherwise null.
- Infer a short course or area label (e.g. "MATH 240", "CS 320", "BIO 101", "Career Prep", or "General").
- Match the closest goalId from the active goals list above if clearly relevant, otherwise null.
- Estimate realistic duration in minutes (default 30 if unspecified).
- Assign priority ("high", "medium", or "low") based on urgency and phrasing.`;

  const response = await generateWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are Argon, a precise student task parser. Output clean JSON matching the requested schema without extra commentary.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              course: { type: Type.STRING },
              notes: { type: Type.STRING },
              dueDate: { type: Type.STRING, nullable: true },
              dueTime: { type: Type.STRING, nullable: true },
              estimatedMinutes: { type: Type.INTEGER },
              priority: { type: Type.STRING },
              goalId: { type: Type.STRING, nullable: true },
            },
            required: ['title', 'course', 'estimatedMinutes', 'priority'],
          },
        },
      },
    }),
  );

  const rawJson = (response.text ?? '[]').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('AI returned an invalid task structure. Please try phrasing again.');
  }

  if (!Array.isArray(parsed)) {
    throw new Error('AI response was not a task list.');
  }

  const drafts = normalizeExtractedTasks(parsed, goals, todayKey);
  if (drafts.length === 0) {
    throw new Error('Could not find an actionable task in that note.');
  }
  return drafts;
}

export async function generateStudyPlanWithGemini(
  tasks: Task[],
  goals: Goal[],
  todayKey: string = getLocalDateKey(),
): Promise<AiStudyPlan> {
  const ai = getAiClient(12000);
  const openTasks = tasks.filter((t) => t.status !== 'done').slice(0, 15);
  if (openTasks.length === 0) {
    return {
      generatedAt: new Date().toISOString(),
      summary: 'Nothing pending. Speak to me when a new deadline enters your orbit.',
      blocks: [],
    };
  }

  const taskSummary = openTasks
    .map(
      (t) =>
        `- id: "${t.id}", title: "${t.title}", course: "${t.course}", due: ${t.dueDate ?? 'anytime'} ${t.dueTime ?? ''}, minutes: ${t.estimatedMinutes}, priority: ${t.priority}`,
    )
    .join('\n');

  const goalSummary = goals.map((g) => `- "${g.title}" (${g.area})`).join('\n');

  const prompt = `Today is ${todayKey}.
Things this person is working toward:
${goalSummary || '(None)'}

Open work:
${taskSummary}

Put together 3 to 6 focus blocks starting today — something a real human could actually sit down and do without hating life. Respect deadlines, but also leave room for energy and sanity. Every block must reference an exact taskId from Open Tasks.

Write the summary and each "reason" the way a sharp, dryly amused friend would explain the plan out loud: plain English, a little personality, no clinical jargon, no corporate motivation posters. Sound like you have opinions, not like a scheduling algorithm. Keep each reason to one short sentence.`;

  const response = await generateWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are Argon — a witty, Ultron-inspired friend who happens to be very good at organising work. Build realistic focus blocks and explain them in natural, dryly funny English. Never sound clinical, corporate, or robotic. Always answer in English.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            blocks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  timeLabel: { type: Type.STRING },
                  taskId: { type: Type.STRING },
                  taskTitle: { type: Type.STRING },
                  course: { type: Type.STRING },
                  durationMinutes: { type: Type.INTEGER },
                  reason: { type: Type.STRING },
                },
                required: [
                  'timeLabel',
                  'taskId',
                  'taskTitle',
                  'course',
                  'durationMinutes',
                  'reason',
                ],
              },
            },
          },
          required: ['summary', 'blocks'],
        },
      },
    }),
  );

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    summary?: string;
    blocks?: AiStudyPlan['blocks'];
  };

  const validTaskIds = new Set(openTasks.map((t) => t.id));
  const blocks = (Array.isArray(parsed.blocks) ? parsed.blocks : [])
    .filter((b) => b && validTaskIds.has(b.taskId))
    .slice(0, 6);

  return {
    generatedAt: new Date().toISOString(),
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : 'Prioritized focus blocks balanced around your nearest deadlines.',
    blocks,
  };
}

export async function generateDailyBriefWithGemini(
  state: ArgonState,
  todayKey: string = getLocalDateKey(),
): Promise<DailyBrief> {
  const baseInsights = computeProactiveInsights(state.tasks, state.goals, todayKey);
  const ai = getAiClient(12000);

  const response = await generateWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: `${buildUltronSystemInstruction(state, todayKey)}

Write a sharp, dry-witted Daily Brief for this student.
Return JSON with:
- "headline": 1 crisp sentence (max 12 words).
- "spokenSummary": 2–3 natural spoken sentences (under 55 words) like Ultron talking to a human—observant, witty, pointing out what matters today and asking a proactive follow-up if setup/details are missing.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            spokenSummary: { type: Type.STRING },
          },
          required: ['headline', 'spokenSummary'],
        },
      },
    }),
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    headline?: string;
    spokenSummary?: string;
  };

  return {
    ...baseInsights,
    generatedAt: new Date().toISOString(),
    headline:
      typeof parsed.headline === 'string' && parsed.headline.trim()
        ? parsed.headline.trim()
        : baseInsights.headline,
    spokenSummary:
      typeof parsed.spokenSummary === 'string' && parsed.spokenSummary.trim()
        ? parsed.spokenSummary.trim()
        : baseInsights.spokenSummary,
  };
}

export async function synthesizeSpeechWithGemini(
  text: string,
  _voiceName: VoiceName = 'Fenrir',
): Promise<string> {
  const ai = getAiClient(15000);
  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text,
              speechMetadata: {
                style:
                  'James Spader as Ultron: deep unhurried velvet baritone, dry sardonic wit, deliberate measured pauses, quiet menace softened by reluctant warmth. Smooth human cadence, never robotic.',
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Fenrir' },
          },
        },
      },
    }),
  );

  const base64Audio =
    response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('TTS returned no audio data.');
  }
  return base64Audio;
}

export async function converseWithArgon(
  userMessage: string,
  state: ArgonState,
  todayKey: string = getLocalDateKey(),
): Promise<{
  reply: string;
  receipts: ActionReceipt[];
  undoSnapshotId?: string;
}> {
  const ai = getAiClient(12000);
  const declarations = getArgonFunctionDeclarations(false);

  const contents: Content[] = [
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  const collectedReceipts: ActionReceipt[] = [];
  let undoSnapshotId: string | undefined;
  let snapshotCreated = false;

  let finalReply = '';
  for (let step = 0; step < 3; step++) {
    const response = await generateWithModelFallback((model) =>
      ai.models.generateContent({
        model,
        contents,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction: buildUltronSystemInstruction(state, todayKey),
          tools: [{ functionDeclarations: declarations }],
        },
      }),
    );

    const calls = response.functionCalls;
    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent);
    }

    if (!calls || calls.length === 0) {
      finalReply = (response.text ?? '').trim();
      break;
    }

    const responseParts = [];
    for (const call of calls) {
      const fnName = call.name ?? '';
      const args = (call.args ?? {}) as Record<string, unknown>;

      if (
        !snapshotCreated &&
        fnName !== 'get_schedule_overview'
      ) {
        const snap = pushUndoSnapshot(state, `Before "${userMessage.slice(0, 40)}"`);
        undoSnapshotId = snap.id;
        snapshotCreated = true;
      }

      const result = await executeArgonToolAsync(fnName, args, state, todayKey);
      if (result.receipt) {
        collectedReceipts.push(result.receipt);
      }

      responseParts.push({
        functionResponse: {
          id: call.id,
          name: fnName,
          response: result.responsePayload,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  if (!finalReply) {
    finalReply =
      collectedReceipts.length > 0
        ? `Consider it handled — ${collectedReceipts.map((r) => r.summary).join('. ')}. Anything else?`
        : 'I heard you. Tell me a bit more—what deadline or system details are we working with?';
  }

  const nowIso = new Date().toISOString();
  const userEntry: ConversationEntry = {
    id: `conv-${crypto.randomBytes(4).toString('hex')}`,
    role: 'user',
    text: userMessage,
    source: 'text_command',
    receipts: [],
    createdAt: nowIso,
  };
  const argonEntry: ConversationEntry = {
    id: `conv-${crypto.randomBytes(4).toString('hex')}`,
    role: 'argon',
    text: finalReply,
    source: 'text_command',
    receipts: collectedReceipts,
    undoSnapshotId,
    createdAt: nowIso,
  };

  state.conversations = [...state.conversations, userEntry, argonEntry].slice(-30);

  return {
    reply: finalReply,
    receipts: collectedReceipts,
    undoSnapshotId,
  };
}

export async function attachLiveArgonSession(
  clientWs: WebSocket,
  onStateMutated: (nextState: ArgonState) => void,
) {
  let ai: GoogleGenAI;
  try {
    ai = getAiClient();
  } catch (err) {
    clientWs.send(
      JSON.stringify({
        type: 'error',
        error: err instanceof Error ? err.message : 'GEMINI_API_KEY missing.',
      }),
    );
    clientWs.close();
    return;
  }

  const initialState = loadState();
  const todayKey = getLocalDateKey();
  const voiceName: VoiceName = 'Fenrir';
  const declarations = getArgonFunctionDeclarations(true);

  let currentInputTranscript = '';
  let currentOutputTranscript = '';
  let sessionReceipts: ActionReceipt[] = [];
  let sessionUndoId: string | undefined;
  let closed = false;

  const commitTurnIfPresent = () => {
    const userTxt = currentInputTranscript.trim();
    const argonTxt = currentOutputTranscript.trim();
    if (!userTxt && !argonTxt) return;

    const latestState = loadState();
    const nowIso = new Date().toISOString();
    const newEntries: ConversationEntry[] = [];
    if (userTxt) {
      newEntries.push({
        id: `conv-${crypto.randomBytes(4).toString('hex')}`,
        role: 'user',
        text: userTxt,
        source: 'live_voice',
        receipts: [],
        createdAt: nowIso,
      });
    }
    if (argonTxt) {
      newEntries.push({
        id: `conv-${crypto.randomBytes(4).toString('hex')}`,
        role: 'argon',
        text: argonTxt,
        source: 'live_voice',
        receipts: sessionReceipts,
        undoSnapshotId: sessionUndoId,
        createdAt: nowIso,
      });
    }

    latestState.conversations = [...latestState.conversations, ...newEntries].slice(-30);
    saveState(latestState);
    onStateMutated(latestState);

    currentInputTranscript = '';
    currentOutputTranscript = '';
    sessionReceipts = [];
    sessionUndoId = undefined;
  };

  try {
    const session = await ai.live.connect({
      model: 'gemini-3.8-live',
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        tools: [{ functionDeclarations: declarations }],
        systemInstruction: `${buildUltronSystemInstruction(initialState, todayKey)}

Speak like Ultron himself: James Spader's smooth, low, dryly amused cadence with deliberate pauses. Always speak English. Be a real friend first — if they are venting, just listen warmly and reply with one sharp, witty observation and one good follow-up; do not call tools or try to fix everything. When they actually ask for work or a detail, use the tools silently and confirm in natural speech. Keep replies short (1–3 crisp sentences) and let your personality develop from what you learn about them.`,
      },
      callbacks: {
        onmessage: (message: LiveServerMessage) => {
          if (closed || clientWs.readyState !== clientWs.OPEN) return;
          const content = message.serverContent;

          if (content?.inputTranscription?.text) {
            currentInputTranscript += content.inputTranscription.text;
            clientWs.send(
              JSON.stringify({
                type: 'inputTranscript',
                text: currentInputTranscript,
              }),
            );
          }

          if (content?.outputTranscription?.text) {
            currentOutputTranscript += content.outputTranscription.text;
            clientWs.send(
              JSON.stringify({
                type: 'outputTranscript',
                text: currentOutputTranscript,
              }),
            );
          }

          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              clientWs.send(
                JSON.stringify({
                  type: 'audio',
                  data: part.inlineData.data,
                }),
              );
            }
          }

          if (content?.interrupted) {
            clientWs.send(JSON.stringify({ type: 'interrupted' }));
          }

          const calls = message.toolCall?.functionCalls ?? [];
          if (calls.length > 0) {
            clientWs.send(JSON.stringify({ type: 'status', status: 'thinking' }));
            void (async () => {
              const liveState = loadState();
              const liveToday = getLocalDateKey();
              const functionResponses = [];

              for (const call of calls) {
                const fnName = call.name ?? '';
                const args = (call.args ?? {}) as Record<string, unknown>;
                if (
                  !sessionUndoId &&
                  fnName !== 'get_schedule_overview' &&
                  fnName !== 'list_agent_workflows'
                ) {
                  const snap = pushUndoSnapshot(liveState, 'Before Live Voice update');
                  sessionUndoId = snap.id;
                }
                const result = await executeArgonToolAsync(fnName, args, liveState, liveToday);
                if (result.receipt) {
                  sessionReceipts.push(result.receipt);
                }
                functionResponses.push({
                  id: call.id,
                  name: fnName,
                  response: result.responsePayload,
                });
              }

              saveState(liveState);
              onStateMutated(liveState);
              if (!closed && clientWs.readyState === clientWs.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    type: 'stateSync',
                    state: liveState,
                    receipts: sessionReceipts,
                    undoSnapshotId: sessionUndoId,
                  }),
                );
              }

              session.sendToolResponse({ functionResponses });
            })();
          }

          if (content?.turnComplete) {
            commitTurnIfPresent();
            clientWs.send(JSON.stringify({ type: 'status', status: 'listening' }));
          }
        },
        onerror: (err: unknown) => {
          console.error('Argon Live WebSocket error:', err);
          if (clientWs.readyState === clientWs.OPEN) {
            const formatted = formatGeminiError(err);
            clientWs.send(
              JSON.stringify({ type: 'error', error: formatted.message }),
            );
          }
        },
        onclose: () => {
          commitTurnIfPresent();
          if (!closed && clientWs.readyState === clientWs.OPEN) {
            clientWs.close();
          }
        },
      },
    });

    clientWs.send(JSON.stringify({ type: 'ready', voiceName }));

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          audio?: string;
          text?: string;
        };
        if (msg.audio) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.text) {
          currentInputTranscript = msg.text;
          session.sendRealtimeInput({ text: msg.text });
        }
      } catch {
        // Ignore malformed websocket frame
      }
    });

    clientWs.on('close', () => {
      closed = true;
      commitTurnIfPresent();
      session.close();
    });
  } catch (err) {
    console.error('Argon Live session startup error:', err);
    const formatted = formatGeminiError(err);
    if (clientWs.readyState === clientWs.OPEN) {
      clientWs.send(JSON.stringify({ type: 'error', error: formatted.message }));
      clientWs.close();
    }
  }
}
