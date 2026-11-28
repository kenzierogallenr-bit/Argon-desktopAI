import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AgentDeliverableKind,
  AgentGroundSource,
  AgentRun,
  AgentStepLog,
  AgentWorkflow,
  AgentWorkflowStep,
  AppConnector,
  ArgonState,
} from '../types/argon';
import { addDaysToDateKey, getLocalDateKey } from '../utils/taskLogic';
import { addMemoryToState, pushUndoSnapshot } from './store';

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

type RunStatusListener = (state: ArgonState) => void;
let runStatusListener: RunStatusListener | null = null;

/** Lets the server persist and broadcast in-progress runs (no polling needed). */
export function setRunStatusListener(listener: RunStatusListener | null): void {
  runStatusListener = listener;
}

function notifyRunStatus(state: ArgonState): void {
  runStatusListener?.(state);
}

const PRIMARY_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
const FALLBACK_MODEL =
  process.env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-3.1-flash-lite';

function getAiClient(timeoutMs = 25000): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add your key in the .env file as GEMINI_API_KEY=...',
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'argon-agent',
      },
    },
  });
}

async function runWithModelFallback<T>(
  fn: (model: string) => Promise<T>,
): Promise<T> {
  try {
    return await fn(PRIMARY_MODEL);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const shouldFallback =
      /429|500|503|504|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|DEADLINE|timeout|404|NOT_FOUND|not found|invalid model|iid file/i.test(
        msg,
      );
    if (!shouldFallback) {
      throw err;
    }
    return await fn(FALLBACK_MODEL);
  }
}

export function validateConnectorUrl(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'Connector URL must use http:// or https://' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host.endsWith('.internal')
    ) {
      return { ok: false, reason: 'Internal cloud metadata hosts are blocked.' };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: 'Invalid URL format.' };
  }
}

function buildContextSnapshot(state: ArgonState, todayKey: string): string {
  const memories = state.memories
    .slice(0, 20)
    .map((m) => `- [${m.category}] ${m.fact}`)
    .join('\n');
  const goals = state.goals
    .map((g) => `- ${g.title} (${g.area}${g.targetDate ? `, target ${g.targetDate}` : ''})`)
    .join('\n');
  const tasks = state.tasks
    .filter((t) => t.status !== 'done')
    .slice(0, 12)
    .map((t) => `- ${t.title} [${t.course}] (due ${t.dueDate ?? 'anytime'})`)
    .join('\n');

  return `Today: ${todayKey}
Active Student: ${state.activeUserName}
Profile:
- Name: ${state.profile.name ?? 'Unknown'}
- System / Device: ${state.profile.deviceSetup ?? 'Unknown'}
- School / Grading System: ${state.profile.schoolSystem ?? 'Unknown'}
- Level / Year: ${state.profile.gradeOrYear ?? 'Unknown'}
- Study Preferences: ${state.profile.studyPreferences ?? 'Unknown'}

Saved Long-Term Memory & Past Experience:
${memories || '(None stored yet)'}

Active Goals:
${goals || '(None)'}

Open Tasks:
${tasks || '(None)'}`;
}

export async function dispatchToConnector(
  connector: AppConnector,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; statusText: string }> {
  const check = validateConnectorUrl(connector.endpointUrl);
  if (!check.ok) {
    return { ok: false, statusText: check.reason };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Argon-Agent/1.0',
  };
  if (connector.authHeaderName.trim() && connector.authHeaderValue.trim()) {
    headers[connector.authHeaderName.trim()] = connector.authHeaderValue.trim();
  }

  try {
    const res = await fetch(check.url.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    return {
      ok: res.ok,
      statusText: `HTTP ${res.status} ${res.statusText || ''}`.trim(),
    };
  } catch (err) {
    return {
      ok: false,
      statusText: err instanceof Error ? err.message : 'Network dispatch failed',
    };
  }
}

export interface ExecuteAgentParams {
  state: ArgonState;
  prompt: string;
  deliverableKind: AgentDeliverableKind;
  title?: string;
  workflow?: AgentWorkflow | null;
  sourceUrls?: string[];
  connectorIds?: string[];
  userAnswers?: string | null;
  askClarification?: boolean;
  existingRunId?: string;
  resumeFromStep?: number;
  todayKey?: string;
}

interface SynthesisResult {
  summary?: string;
  markdownContent?: string;
  emailDraft?: { to?: string; subject?: string; body?: string };
  slides?: { title?: string; bullets?: string[]; speakerNotes?: string }[];
  spreadsheet?: { sheetName?: string; columns?: string[]; rows?: string[][] };
  learnedMemories?: string[];
}

function defaultSteps(
  deliverableKind: AgentDeliverableKind,
  askBeforeRun: boolean,
  hasSourceUrls: boolean,
  hasConnectors: boolean,
): AgentWorkflowStep[] {
  const steps: AgentWorkflowStep[] = [
    {
      id: makeId('step'),
      type: 'analyze_memory',
      title: 'Analyze Profile, Memory & Past Experience',
      instruction: 'Cross-reference stored profile, memories, and goals.',
    },
  ];
  if (askBeforeRun) {
    steps.push({
      id: makeId('step'),
      type: 'ask_clarification',
      title: 'Ask Clarifying Questions',
      instruction: 'Ask only what is genuinely needed to tailor the work.',
    });
  }
  steps.push({
    id: makeId('step'),
    type: hasSourceUrls ? 'url_extract' : 'web_search',
    title: hasSourceUrls ? 'Extract Data from Source URLs' : 'Search Online Sources',
    instruction: 'Gather current, accurate, grounded facts and real URLs.',
  });
  steps.push({
    id: makeId('step'),
    type: 'generate_deliverable',
    title: `Generate ${deliverableKind.toUpperCase()} Deliverable`,
    instruction: `Produce a complete, ready-to-use ${deliverableKind} output.`,
  });
  if (hasConnectors) {
    steps.push({
      id: makeId('step'),
      type: 'dispatch_connector',
      title: 'Send Output to Connected Apps',
      instruction: 'POST the finished deliverable to enabled connectors.',
    });
  }
  return steps;
}

async function clarifyWithModel(
  ai: GoogleGenAI,
  studentContext: string,
  prompt: string,
  deliverableKind: AgentDeliverableKind,
  steps: AgentWorkflowStep[],
): Promise<{ questions: string[]; reasoning: string }> {
  const res = await runWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: `${studentContext}

Workflow / Task Request: "${prompt}"
Target Deliverable Type: ${deliverableKind}
Workflow Steps: ${steps.map((s) => `${s.title} (${s.instruction})`).join(' -> ') || 'Direct execution'}

Decide whether you already know enough from the student's Profile, Saved Memory, and Goals, OR if asking 2-3 sharp questions first will dramatically tailor the output to what the student is invested in (e.g., their skills, interests, past projects, metrics, or recipient).
Return JSON:
- readyToExecute: boolean (false if asking questions will clearly improve the work)
- reasoning: 1 sentence explaining what context is present or missing
- questions: array of 0-3 concise, specific questions`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            readyToExecute: { type: Type.BOOLEAN },
            reasoning: { type: Type.STRING },
            questions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['readyToExecute', 'reasoning', 'questions'],
        },
      },
    }),
  );

  const parsed = JSON.parse((res.text ?? '{}').trim()) as {
    readyToExecute?: boolean;
    reasoning?: string;
    questions?: string[];
  };
  const questions = (Array.isArray(parsed.questions) ? parsed.questions : [])
    .map((q) => String(q).trim())
    .filter(Boolean)
    .slice(0, 3);
  return {
    questions: parsed.readyToExecute ? [] : questions,
    reasoning: parsed.reasoning || 'Evaluated student context and stored memories.',
  };
}

async function researchWithModel(
  ai: GoogleGenAI,
  studentContext: string,
  prompt: string,
  step: AgentWorkflowStep,
  sourceUrls: string[],
  userAnswers: string | null,
  researchNotes: string,
): Promise<{ notes: string; sources: AgentGroundSource[] }> {
  const tools: Array<
    { googleSearch?: Record<string, never>; urlContext?: Record<string, never> }
  > = [{ googleSearch: {} }];
  if (sourceUrls.length > 0) {
    tools.push({ urlContext: {} });
  }

  const res = await runWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: `${studentContext}

Mission: "${prompt}"
Current Workflow Step: ${step.title}
Step Instruction: ${step.instruction}
${userAnswers ? `Student Clarifications / Experience:\n${userAnswers}\n` : ''}
${sourceUrls.length > 0 ? `Extract and synthesize data from these source URLs:\n${sourceUrls.join('\n')}\n` : ''}
${researchNotes ? `Findings gathered so far:\n${researchNotes}\n` : ''}

Use live web search (and URL context if URLs were provided) to carry out THIS step. Gather real, current, accurate facts, deadlines, URLs, and numbers. Cite real findings and explicitly list the source URLs you used.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools,
      },
    }),
  );

  const sources: AgentGroundSource[] = [];
  const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  for (const ch of chunks) {
    if (ch.web?.uri) {
      sources.push({ title: ch.web.title || ch.web.uri, url: ch.web.uri });
    }
  }
  for (const srcUrl of sourceUrls) {
    if (!sources.some((s) => s.url === srcUrl)) {
      sources.push({ title: srcUrl, url: srcUrl });
    }
  }
  return { notes: (res.text ?? '').trim(), sources };
}

async function synthesizeWithModel(
  ai: GoogleGenAI,
  studentContext: string,
  prompt: string,
  deliverableKind: AgentDeliverableKind,
  workflow: AgentWorkflow | null,
  steps: AgentWorkflowStep[],
  userAnswers: string | null,
  researchNotes: string,
  activeStep: AgentWorkflowStep | null,
): Promise<SynthesisResult> {
  const res = await runWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: `${studentContext}

Request: "${prompt}"
Target Deliverable Kind: ${deliverableKind}
${userAnswers ? `Student Clarifications / Experience:\n${userAnswers}\n` : ''}
${workflow ? `Workflow: "${workflow.name}" (${workflow.cadence})\nSteps:\n${steps.map((s, i) => `${i + 1}. ${s.title}: ${s.instruction}`).join('\n')}\n` : ''}
${activeStep ? `Active Step: ${activeStep.title} — ${activeStep.instruction}\n` : ''}
${researchNotes ? `Grounded Web & Source Findings:\n${researchNotes}\n` : ''}

Produce the COMPLETE finished work ready for the student to use immediately:
1. "summary": Crisp 2-sentence Ultron-style executive summary of what was completed.
2. "markdownContent": Thorough, polished full deliverable in Markdown (e.g., for homework: complete step-by-step worked solution + verification; for research/portfolio competitions: ranked analysis matched to what the student is invested in + actionable next steps; for weekly recap: clean insights).
3. "emailDraft": Required when deliverableKind is "email" (otherwise omit or leave empty strings):
   - "to": intended recipient email or placeholder role
   - "subject": clear compelling subject line
   - "body": complete ready-to-send email body tailored to the student
4. "slides": Required when deliverableKind is "ppt" (otherwise empty array []): 5 to 8 structured presentation slides, each with:
   - "title": slide heading
   - "bullets": 3 to 5 concise high-impact bullet points
   - "speakerNotes": 1-2 crisp sentences for the presenter
5. "spreadsheet": Required when deliverableKind is "spreadsheet" OR helpful for structured comparison ("research"/"report"), otherwise empty columns/rows:
   - "sheetName": short tab name (<= 24 chars)
   - "columns": 4 to 6 clear column headers
   - "rows": 4 to 12 realistic data rows matching those exact columns
6. "learnedMemories": 0 to 2 concise durable facts about the student's preferences, skills, or recurring projects worth saving to long-term memory.

Always write in English. Never produce vague placeholders when real work can be done. Deliver polished, accurate, directly usable outputs.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are Argon Agent — an autonomous execution engine with Ultron clarity. Always answer in English. Deliver polished, accurate, directly usable outputs.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            markdownContent: { type: Type.STRING },
            emailDraft: {
              type: Type.OBJECT,
              properties: {
                to: { type: Type.STRING },
                subject: { type: Type.STRING },
                body: { type: Type.STRING },
              },
            },
            slides: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  bullets: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  speakerNotes: { type: Type.STRING },
                },
                required: ['title', 'bullets'],
              },
            },
            spreadsheet: {
              type: Type.OBJECT,
              properties: {
                sheetName: { type: Type.STRING },
                columns: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                rows: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
              },
            },
            learnedMemories: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['summary', 'markdownContent'],
        },
      },
    }),
  );
  return JSON.parse((res.text ?? '{}').trim()) as SynthesisResult;
}

export async function executeAgentJob(params: ExecuteAgentParams): Promise<AgentRun> {
  const {
    state,
    prompt,
    deliverableKind,
    workflow = null,
    userAnswers = null,
    existingRunId,
    todayKey = getLocalDateKey(),
  } = params;

  const existingRun = existingRunId
    ? state.agentRuns.find((r) => r.id === existingRunId) ?? null
    : null;

  const cleanSourceUrls = Array.from(
    new Set([
      ...(workflow?.sourceUrls ?? []),
      ...(params.sourceUrls ?? existingRun?.sourceUrls ?? []),
    ]
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u))),
  ).slice(0, 6);

  const targetConnectorIds = Array.from(
    new Set([
      ...(workflow?.connectorIds ?? []),
      ...(params.connectorIds ?? existingRun?.connectorIds ?? []),
    ]),
  );

  const shouldAskClarification =
    Boolean(params.askClarification ?? workflow?.askBeforeRun) && !userAnswers;

  const runId = existingRunId || makeId('run');
  const createdAt = existingRun?.createdAt ?? new Date().toISOString();
  const runTitle =
    params.title?.trim() ||
    existingRun?.title ||
    workflow?.name ||
    (prompt.length > 52 ? `${prompt.slice(0, 49)}...` : prompt);

  const stepLogs: AgentStepLog[] =
    existingRun && userAnswers
      ? existingRun.stepLogs.filter((log) => log.status !== 'active')
      : [];

  const steps =
    workflow?.steps && workflow.steps.length > 0
      ? workflow.steps
      : defaultSteps(
          deliverableKind,
          Boolean(workflow?.askBeforeRun ?? params.askClarification),
          cleanSourceUrls.length > 0,
          targetConnectorIds.length > 0,
        );

  const resumeIndex =
    typeof params.resumeFromStep === 'number'
      ? Math.max(0, Math.min(params.resumeFromStep, steps.length - 1))
      : userAnswers && typeof existingRun?.nextStepIndex === 'number'
        ? Math.max(0, Math.min(existingRun.nextStepIndex, steps.length - 1))
        : 0;

  const studentContext = buildContextSnapshot(state, todayKey);

  function storeRun(run: AgentRun): AgentRun {
    const idx = state.agentRuns.findIndex((r) => r.id === run.id);
    if (idx >= 0) {
      state.agentRuns[idx] = run;
    } else {
      state.agentRuns = [run, ...state.agentRuns].slice(0, 25);
    }
    return run;
  }

  if (!existingRun) {
    pushUndoSnapshot(state, `Before agent run: ${runTitle.slice(0, 40)}`);
  }

  let researchNotes = '';
  const groundedSources: AgentGroundSource[] = [];
  let parsed: SynthesisResult = {};
  let generated = false;
  let dispatched = false;
  let questions: string[] = [];
  const dispatchedRecords: { name: string; ok: boolean; statusText: string }[] = [];

  // Publish a running run immediately so the voice GUI and agent panel can show live work.
  storeRun({
    id: runId,
    workflowId: workflow?.id ?? existingRun?.workflowId ?? null,
    title: runTitle,
    deliverableKind,
    prompt,
    sourceUrls: cleanSourceUrls,
    connectorIds: targetConnectorIds,
    status: 'running',
    questions: [],
    userAnswers,
    stepLogs: [...stepLogs],
    nextStepIndex: resumeIndex,
    summary: 'Argon is working on this request.',
    markdownContent: existingRun?.markdownContent ?? '',
    sources: existingRun?.sources ?? [],
    dispatchedConnectors: existingRun?.dispatchedConnectors ?? [],
    createdAt,
    completedAt: null,
  });
  notifyRunStatus(state);

  try {
    const ai = getAiClient(25000);

    for (let i = resumeIndex; i < steps.length; i++) {
      const step = steps[i];

      if (step.type === 'analyze_memory') {
        const memoryCount = state.memories.length;
        const goalCount = state.goals.length;
        const taskCount = state.tasks.filter((t) => t.status !== 'done').length;
        stepLogs.push({
          step: step.title || 'Analyze Memory & Past Experience',
          detail: `Loaded profile, ${memoryCount} stored memories, ${goalCount} goals, and ${taskCount} open tasks${
            userAnswers ? ' plus your clarifying answers.' : '.'
          }`,
          status: 'done',
        });
        continue;
      }

      if (step.type === 'ask_clarification') {
        if (shouldAskClarification) {
          const clarified = await clarifyWithModel(
            ai,
            studentContext,
            prompt,
            deliverableKind,
            steps,
          );
          questions = clarified.questions;
          stepLogs.push({
            step: step.title || 'Clarify Student Priorities',
            detail: clarified.reasoning,
            status: 'done',
          });
          if (questions.length > 0) {
            stepLogs.push({
              step: 'Awaiting Clarification',
              detail: `Paused at step ${i + 1} of ${steps.length}; awaiting ${questions.length} answer(s).`,
              status: 'active',
            });
            return storeRun({
              id: runId,
              workflowId: workflow?.id ?? null,
              title: runTitle,
              deliverableKind,
              prompt,
              sourceUrls: cleanSourceUrls,
              connectorIds: targetConnectorIds,
              status: 'needs_input',
              questions,
              userAnswers: null,
              stepLogs,
              nextStepIndex: i,
              summary: clarified.reasoning,
              markdownContent: '',
              sources: [],
              dispatchedConnectors: [],
              createdAt,
              completedAt: null,
            });
          }
        } else {
          stepLogs.push({
            step: step.title || 'Clarify Student Priorities',
            detail: userAnswers
              ? 'Applied your clarifying answers to the workflow.'
              : 'Existing profile and memory were sufficient — no questions needed.',
            status: 'done',
          });
        }
        continue;
      }

      if (step.type === 'web_search' || step.type === 'url_extract') {
        try {
          const result = await researchWithModel(
            ai,
            studentContext,
            prompt,
            step,
            cleanSourceUrls,
            userAnswers,
            researchNotes,
          );
          researchNotes = [researchNotes, result.notes].filter(Boolean).join('\n\n');
          for (const source of result.sources) {
            if (!groundedSources.some((s) => s.url === source.url)) {
              groundedSources.push(source);
            }
          }
          stepLogs.push({
            step: step.title || (step.type === 'url_extract' ? 'Extract Source URLs' : 'Live Web Research'),
            detail: `Completed: ${step.instruction || 'Gathered grounded source material.'}`,
            status: 'done',
          });
        } catch (err) {
          stepLogs.push({
            step: step.title || 'Live Web Research',
            detail: `Web step failed (${err instanceof Error ? err.message : 'unknown error'}); continuing with available context.`,
            status: 'error',
          });
        }
        continue;
      }

      if (step.type === 'generate_deliverable') {
        parsed = await synthesizeWithModel(
          ai,
          studentContext,
          prompt,
          deliverableKind,
          workflow,
          steps,
          userAnswers,
          researchNotes,
          step,
        );
        generated = true;
        stepLogs.push({
          step: step.title || `Generate ${deliverableKind.toUpperCase()} Deliverable`,
          detail: `Built complete ${deliverableKind} output ready for export.`,
          status: 'done',
        });
        continue;
      }

      if (step.type === 'dispatch_connector') {
        const outcome = await dispatchAllConnectors();
        stepLogs.push({
          step: step.title || 'Dispatch to Connected Apps',
          detail: outcome.detail,
          status: outcome.allOk ? 'done' : 'error',
        });
        dispatched = true;
        continue;
      }
    }

    if (!generated) {
      parsed = await synthesizeWithModel(
        ai,
        studentContext,
        prompt,
        deliverableKind,
        workflow,
        steps,
        userAnswers,
        researchNotes,
        null,
      );
      generated = true;
      stepLogs.push({
        step: `Generate ${deliverableKind.toUpperCase()} Deliverable`,
        detail: 'Built complete deliverable (no explicit generation step in workflow).',
        status: 'done',
      });
    }

    if (!dispatched && targetConnectorIds.length > 0) {
      const outcome = await dispatchAllConnectors();
      stepLogs.push({
        step: 'Dispatch to Connected Apps',
        detail: outcome.detail,
        status: outcome.allOk ? 'done' : 'error',
      });
    }

    if (Array.isArray(parsed.learnedMemories)) {
      for (const mem of parsed.learnedMemories.slice(0, 2)) {
        if (typeof mem === 'string' && mem.trim().length > 6) {
          addMemoryToState(state, 'academic', mem.trim());
        }
      }
    }

    if (workflow) {
      const wf = state.workflows.find((w) => w.id === workflow.id);
      const target = wf ?? workflow;
      target.lastRunAt = new Date().toISOString();
      target.nextRunDue =
        target.cadence === 'daily'
          ? addDaysToDateKey(todayKey, 1)
          : target.cadence === 'weekly'
            ? addDaysToDateKey(todayKey, 7)
            : target.cadence === 'monthly'
              ? addDaysToDateKey(todayKey, 30)
              : null;
    }

    const emailDraft =
      parsed.emailDraft &&
      (parsed.emailDraft.subject?.trim() || parsed.emailDraft.body?.trim())
        ? {
            to: (parsed.emailDraft.to ?? '').trim(),
            subject: (parsed.emailDraft.subject ?? '').trim(),
            body: (parsed.emailDraft.body ?? '').trim(),
          }
        : undefined;

    const slides = Array.isArray(parsed.slides)
      ? parsed.slides
          .filter((s) => s && typeof s.title === 'string' && s.title.trim())
          .map((s) => ({
            title: s.title!.trim(),
            bullets: Array.isArray(s.bullets)
              ? s.bullets.map((b) => String(b).trim()).filter(Boolean)
              : [],
            speakerNotes: typeof s.speakerNotes === 'string' ? s.speakerNotes.trim() : '',
          }))
      : undefined;

    const spreadsheet =
      parsed.spreadsheet &&
      Array.isArray(parsed.spreadsheet.columns) &&
      parsed.spreadsheet.columns.length > 0 &&
      Array.isArray(parsed.spreadsheet.rows) &&
      parsed.spreadsheet.rows.length > 0
        ? {
            sheetName: (parsed.spreadsheet.sheetName || 'Argon_Data').slice(0, 28),
            columns: parsed.spreadsheet.columns.map((c) => String(c)),
            rows: parsed.spreadsheet.rows.map((r) =>
              Array.isArray(r) ? r.map((cell) => String(cell ?? '')) : [],
            ),
          }
        : undefined;

    return storeRun({
      id: runId,
      workflowId: workflow?.id ?? null,
      title: runTitle,
      deliverableKind,
      prompt,
      sourceUrls: cleanSourceUrls,
      connectorIds: targetConnectorIds,
      status: 'completed',
      questions: [],
      userAnswers,
      stepLogs,
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : 'Agent run completed.',
      markdownContent:
        typeof parsed.markdownContent === 'string' && parsed.markdownContent.trim()
          ? parsed.markdownContent.trim()
          : researchNotes || 'Completed.',
      emailDraft,
      slides,
      spreadsheet,
      sources: groundedSources,
      dispatchedConnectors: dispatchedRecords,
      createdAt,
      completedAt: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Agent execution failed.';
    stepLogs.push({
      step: 'Agent Execution',
      detail: message,
      status: 'error',
    });
    return storeRun({
      id: runId,
      workflowId: workflow?.id ?? null,
      title: runTitle,
      deliverableKind,
      prompt,
      sourceUrls: cleanSourceUrls,
      connectorIds: targetConnectorIds,
      status: 'error',
      questions: [],
      userAnswers,
      stepLogs,
      errorMessage: message,
      summary: `Agent run failed: ${message}`,
      markdownContent: researchNotes,
      sources: groundedSources,
      dispatchedConnectors: dispatchedRecords,
      createdAt,
      completedAt: new Date().toISOString(),
    });
  }

  async function dispatchAllConnectors(): Promise<{
    allOk: boolean;
    detail: string;
  }> {
    const activeConnectors = state.connectors.filter(
      (c) => c.enabled && targetConnectorIds.includes(c.id),
    );
    for (const connector of activeConnectors) {
      const outcome = await dispatchToConnector(connector, {
        event: 'argon.agent.completed',
        runId,
        workflowId: workflow?.id ?? null,
        workflowName: workflow?.name ?? null,
        title: runTitle,
        deliverableKind,
        summary: typeof parsed.summary === 'string' ? parsed.summary : '',
        markdownContent:
          typeof parsed.markdownContent === 'string' ? parsed.markdownContent : '',
        emailDraft: parsed.emailDraft ?? null,
        slides: parsed.slides ?? null,
        spreadsheet: parsed.spreadsheet ?? null,
        sources: groundedSources,
        timestamp: new Date().toISOString(),
      });
      connector.lastTriggeredAt = new Date().toISOString();
      connector.lastStatus = outcome.statusText;
      dispatchedRecords.push({
        name: connector.name,
        ok: outcome.ok,
        statusText: outcome.statusText,
      });
    }
    const okCount = dispatchedRecords.filter((d) => d.ok).length;
    return {
      allOk: dispatchedRecords.length === okCount,
      detail: `Delivered to ${okCount}/${dispatchedRecords.length} connected endpoint(s).`,
    };
  }
}
