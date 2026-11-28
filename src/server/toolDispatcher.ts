import crypto from 'node:crypto';
import { Behavior, Type, type FunctionDeclaration } from '@google/genai';
import type {
  ActionReceipt,
  AgentDeliverableKind,
  AgentWorkflow,
  AgentWorkflowCadence,
  ArgonState,
  Goal,
  MemoryFact,
  Task,
  TaskPriority,
} from '../types/argon';
import {
  addDaysToDateKey,
  applySmartPrioritization,
  computeBalancedSchedule,
  computeDashboardMetrics,
  computeProactiveInsights,
  getLocalDateKey,
  sortTasks,
} from '../utils/taskLogic';
import { executeAgentJob } from './agentEngine';
import { addMemoryToState } from './store';

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export function getArgonFunctionDeclarations(
  nonBlocking: boolean,
): FunctionDeclaration[] {
  const behaviorProp = nonBlocking ? { behavior: Behavior.NON_BLOCKING } : {};

  return [
    {
      name: 'create_task',
      description:
        'Create a new student task, exam prep block, assignment, reminder, or to-do item.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Short clear action title.',
          },
          course: {
            type: Type.STRING,
            description:
              'Course code or life area (e.g., MATH 240, CS 320, Career Prep, Health, General).',
          },
          dueDate: {
            type: Type.STRING,
            description: 'Due date in YYYY-MM-DD format if known, otherwise omit.',
          },
          dueTime: {
            type: Type.STRING,
            description: '24-hour HH:MM time if specified or helpful, otherwise omit.',
          },
          estimatedMinutes: {
            type: Type.INTEGER,
            description: 'Estimated effort in minutes (5 to 480). Default 30.',
          },
          priority: {
            type: Type.STRING,
            description: 'Priority level: high, medium, or low.',
          },
          goalId: {
            type: Type.STRING,
            description: 'Matching active goal id if clearly relevant.',
          },
          notes: {
            type: Type.STRING,
            description: 'Optional extra context or checklist notes.',
          },
        },
        required: ['title'],
      },
    },
    {
      name: 'complete_task',
      description:
        'Mark an existing open task as completed using its id or matching title keywords.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          taskQuery: {
            type: Type.STRING,
            description: 'Task ID or title keywords to match the task to complete.',
          },
        },
        required: ['taskQuery'],
      },
    },
    {
      name: 'delete_task',
      description:
        'Delete or cancel an existing task when the student no longer needs it.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          taskQuery: {
            type: Type.STRING,
            description: 'Task ID or title keywords to match the task to remove.',
          },
        },
        required: ['taskQuery'],
      },
    },
    {
      name: 'reschedule_task',
      description:
        'Move a specific existing task to a new dueDate (YYYY-MM-DD) and optional dueTime (HH:MM).',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          taskQuery: {
            type: Type.STRING,
            description: 'Task ID or title keywords.',
          },
          dueDate: {
            type: Type.STRING,
            description: 'Target date in YYYY-MM-DD format.',
          },
          dueTime: {
            type: Type.STRING,
            description: 'Optional target 24-hour HH:MM time.',
          },
        },
        required: ['taskQuery', 'dueDate'],
      },
    },
    {
      name: 'auto_rebalance_schedule',
      description:
        'Automatically reschedule overdue tasks and spread overloaded days across lighter upcoming days.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          dailyCapMinutes: {
            type: Type.INTEGER,
            description: 'Target daily workload cap in minutes (default 180).',
          },
        },
      },
    },
    {
      name: 'smart_prioritize',
      description:
        'Re-evaluate and upgrade task priorities based on upcoming deadlines and goal alignment.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          reason: {
            type: Type.STRING,
            description: 'Short note on why prioritization was triggered.',
          },
        },
      },
    },
    {
      name: 'create_goal',
      description: 'Create a new semester or life goal for the student.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Clear goal title.',
          },
          area: {
            type: Type.STRING,
            description: 'Life area such as Academics, Career, Research, or Health.',
          },
          targetDate: {
            type: Type.STRING,
            description: 'Optional target date in YYYY-MM-DD format.',
          },
          description: {
            type: Type.STRING,
            description: 'Brief summary of what success looks like.',
          },
        },
        required: ['title'],
      },
    },
    {
      name: 'update_student_profile',
      description:
        'Save or update the student profile when they mention their name, computer/OS/device setup, school grading system (e.g., US Semester GPA, IB, UK Honours, Quarters, AP), year/major, or study preferences.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Student preferred name.',
          },
          schoolSystem: {
            type: Type.STRING,
            description:
              'School or grading system (e.g., US Semester 4.0 GPA, Quarter System, IB Diploma, High School AP, UK University).',
          },
          gradeOrYear: {
            type: Type.STRING,
            description: 'Current academic level, year, or major.',
          },
          deviceSetup: {
            type: Type.STRING,
            description:
              'What machine, OS, or capture hardware the user uses (e.g., MacBook Pro, Windows 11 PC, Linux laptop, iPhone).',
          },
          studyPreferences: {
            type: Type.STRING,
            description: 'Preferred study cadence, peak focus hours, or habits.',
          },
        },
      },
    },
    {
      name: 'save_memory',
      description:
        'Persist an important long-term fact about this local user so Argon remembers it across sessions (upcoming exam details, weak topics, recurring commitments, habits).',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          category: {
            type: Type.STRING,
            description:
              'Memory category: system, school, preference, academic, or personal.',
          },
          fact: {
            type: Type.STRING,
            description: 'Concise, clear fact to remember for this user.',
          },
        },
        required: ['fact'],
      },
    },
    {
      name: 'get_schedule_overview',
      description:
        'Read the current tasks, overdue counts, active goals, student profile, and saved memories.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          targetDate: {
            type: Type.STRING,
            description: 'Optional YYYY-MM-DD date to inspect.',
          },
        },
      },
    },
    {
      name: 'create_agent_workflow',
      description:
        'Create a reusable multi-step AI agentic workflow from scratch (for portfolio competition scouting, weekly spreadsheet recaps, recurring research, PPT generation, or email automation).',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Short clear workflow name (e.g., "Monthly Portfolio Competition Scout").',
          },
          description: {
            type: Type.STRING,
            description: 'What this agentic workflow searches, analyzes, and produces.',
          },
          deliverableKind: {
            type: Type.STRING,
            description: 'Output format: email, ppt, homework, spreadsheet, research, or report.',
          },
          cadence: {
            type: Type.STRING,
            description: 'Schedule frequency: manual, daily, weekly, or monthly.',
          },
          askBeforeRun: {
            type: Type.BOOLEAN,
            description:
              'Set true when the agent should analyze past experiences/memory and ask clarifying questions before generating output.',
          },
          sourceUrls: {
            type: Type.STRING,
            description: 'Optional comma-separated source URLs to extract data from on every run.',
          },
        },
        required: ['name', 'description', 'deliverableKind'],
      },
    },
    {
      name: 'create_agent',
      description:
        'Create a new autonomous AI agent with a mission, deliverable format, recurrence and tool steps. Agents run real work and can be re-run on a schedule.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Short name for the new agent.',
          },
          description: {
            type: Type.STRING,
            description: 'The job this agent performs every time it runs.',
          },
          deliverableKind: {
            type: Type.STRING,
            description: 'Output format: email, ppt, homework, spreadsheet, research, or report.',
          },
          cadence: {
            type: Type.STRING,
            description: 'Schedule frequency: manual, daily, weekly, or monthly.',
          },
          askBeforeRun: {
            type: Type.BOOLEAN,
            description: 'Whether the agent asks clarifying questions before executing.',
          },
          sourceUrls: {
            type: Type.STRING,
            description: 'Optional comma-separated URLs the agent should read on every run.',
          },
        },
        required: ['name', 'description', 'deliverableKind'],
      },
    },
    {
      name: 'list_agent_workflows',
      description:
        'List the student saved agentic workflows, pending runs awaiting clarification, and connected external apps.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          filter: {
            type: Type.STRING,
            description: 'Optional filter text.',
          },
        },
      },
    },
    {
      name: 'run_agent_job',
      description:
        'Execute real autonomous AI agent work right now: compose an email, build a PowerPoint PPT slide deck, solve homework step-by-step, run online Google Search research, build a data recap spreadsheet, or execute a saved workflow.',
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          request: {
            type: Type.STRING,
            description: 'Detailed prompt of what the agent should produce or execute.',
          },
          deliverableKind: {
            type: Type.STRING,
            description: 'Output type: email, ppt, homework, spreadsheet, research, or report.',
          },
          workflowQuery: {
            type: Type.STRING,
            description: 'Optional name or ID of an existing workflow to run.',
          },
          userAnswers: {
            type: Type.STRING,
            description: 'Optional answers to clarifying questions when resuming or personalizing a workflow.',
          },
          askClarification: {
            type: Type.BOOLEAN,
            description: 'Set true if the agent should analyze memory and ask questions first when ambiguous.',
          },
        },
        required: ['request', 'deliverableKind'],
      },
    },
  ];
}

function findBestMatchingTask(tasks: Task[], query: string): Task | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  const openFirst = [...tasks].sort((a, b) =>
    (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0),
  );
  return (
    openFirst.find((t) => t.id === query.trim()) ||
    openFirst.find((t) => t.title.toLowerCase() === q) ||
    openFirst.find((t) => t.title.toLowerCase().includes(q)) ||
    openFirst.find((t) => `${t.course} ${t.title}`.toLowerCase().includes(q))
  );
}

export interface ToolExecutionResult {
  mutated: boolean;
  receipt: ActionReceipt | null;
  responsePayload: Record<string, unknown>;
}

export function executeArgonTool(
  name: string,
  args: Record<string, unknown>,
  state: ArgonState,
  todayKey: string = getLocalDateKey(),
): ToolExecutionResult {
  const nowIso = new Date().toISOString();

  if (name === 'create_task') {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    if (!title) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: 'Task title is required.' },
      };
    }

    const validGoals = new Set(state.goals.map((g) => g.id));
    let dueDate: string | null = null;
    if (typeof args.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.dueDate)) {
      dueDate = args.dueDate;
    } else if (args.dueDate === 'today') {
      dueDate = todayKey;
    } else if (args.dueDate === 'tomorrow') {
      dueDate = addDaysToDateKey(todayKey, 1);
    }

    const dueTime =
      typeof args.dueTime === 'string' && /^\d{2}:\d{2}$/.test(args.dueTime)
        ? args.dueTime
        : null;

    const rawMin = Number(args.estimatedMinutes);
    const estimatedMinutes = Number.isFinite(rawMin)
      ? Math.max(5, Math.min(480, Math.round(rawMin)))
      : 30;

    const rawPriority = String(args.priority || 'medium').toLowerCase();
    const priority: TaskPriority =
      rawPriority === 'high' || rawPriority === 'low' || rawPriority === 'medium'
        ? rawPriority
        : 'medium';

    const goalId =
      typeof args.goalId === 'string' && validGoals.has(args.goalId)
        ? args.goalId
        : null;

    const task: Task = {
      id: makeId('task'),
      title,
      notes: typeof args.notes === 'string' ? args.notes.trim() : '',
      course:
        typeof args.course === 'string' && args.course.trim()
          ? args.course.trim().slice(0, 32)
          : 'General',
      goalId,
      dueDate,
      dueTime,
      estimatedMinutes,
      priority,
      status: 'todo',
      source: 'voice',
      createdAt: nowIso,
      completedAt: null,
    };

    state.tasks = [task, ...state.tasks];
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Added "${task.title}" (${task.course}${task.dueDate ? ` · ${task.dueDate}` : ''})`,
      kind: 'created',
      taskIds: [task.id],
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: {
        ok: true,
        task,
      },
    };
  }

  if (name === 'complete_task') {
    const query = typeof args.taskQuery === 'string' ? args.taskQuery : '';
    const match = findBestMatchingTask(state.tasks, query);
    if (!match) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: `No task matched "${query}".` },
      };
    }

    state.tasks = state.tasks.map((t) =>
      t.id === match.id
        ? { ...t, status: 'done', completedAt: nowIso }
        : t,
    );
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Completed "${match.title}"`,
      kind: 'completed',
      taskIds: [match.id],
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, completedTaskTitle: match.title },
    };
  }

  if (name === 'delete_task') {
    const query = typeof args.taskQuery === 'string' ? args.taskQuery : '';
    const match = findBestMatchingTask(state.tasks, query);
    if (!match) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: `No task matched "${query}".` },
      };
    }

    state.tasks = state.tasks.filter((t) => t.id !== match.id);
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Removed "${match.title}"`,
      kind: 'deleted',
      taskIds: [match.id],
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, deletedTaskTitle: match.title },
    };
  }

  if (name === 'reschedule_task') {
    const query = typeof args.taskQuery === 'string' ? args.taskQuery : '';
    const dueDate =
      typeof args.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.dueDate)
        ? args.dueDate
        : null;
    if (!dueDate) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: 'Valid YYYY-MM-DD dueDate is required.' },
      };
    }
    const match = findBestMatchingTask(state.tasks, query);
    if (!match) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: `No task matched "${query}".` },
      };
    }
    const dueTime =
      typeof args.dueTime === 'string' && /^\d{2}:\d{2}$/.test(args.dueTime)
        ? args.dueTime
        : match.dueTime;

    state.tasks = state.tasks.map((t) =>
      t.id === match.id ? { ...t, dueDate, dueTime } : t,
    );
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Moved "${match.title}" to ${dueDate}${dueTime ? ` ${dueTime}` : ''}`,
      kind: 'rescheduled',
      taskIds: [match.id],
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, title: match.title, dueDate, dueTime },
    };
  }

  if (name === 'auto_rebalance_schedule') {
    const rawCap = Number(args.dailyCapMinutes);
    const cap = Number.isFinite(rawCap)
      ? Math.max(60, Math.min(480, Math.round(rawCap)))
      : 180;
    const { updatedTasks, moves } = computeBalancedSchedule(
      state.tasks,
      todayKey,
      cap,
    );
    if (moves.length === 0) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: {
          ok: true,
          movedCount: 0,
          message: 'Your week is already balanced with zero overdue tasks.',
        },
      };
    }

    state.tasks = updatedTasks;
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Rebalanced ${moves.length} ${moves.length === 1 ? 'task' : 'tasks'} across lighter upcoming slots`,
      kind: 'rescheduled',
      taskIds: moves.map((m) => m.taskId),
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, movedCount: moves.length, moves },
    };
  }

  if (name === 'smart_prioritize') {
    const { updatedTasks, changedIds } = applySmartPrioritization(
      state.tasks,
      todayKey,
    );
    if (changedIds.length === 0) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: {
          ok: true,
          changedCount: 0,
          message: 'All task priorities already reflect current deadlines.',
        },
      };
    }
    state.tasks = updatedTasks;
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Reprioritized ${changedIds.length} ${changedIds.length === 1 ? 'task' : 'tasks'} by urgency`,
      kind: 'updated',
      taskIds: changedIds,
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, changedCount: changedIds.length },
    };
  }

  if (name === 'create_goal') {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    if (!title) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: 'Goal title is required.' },
      };
    }
    const goal: Goal = {
      id: makeId('goal'),
      title,
      area:
        typeof args.area === 'string' && args.area.trim()
          ? args.area.trim()
          : 'Academics',
      targetDate:
        typeof args.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.targetDate)
          ? args.targetDate
          : null,
      description:
        typeof args.description === 'string' ? args.description.trim() : '',
      createdAt: nowIso,
    };
    state.goals = [...state.goals, goal];
    state.dailyBrief = computeProactiveInsights(state.tasks, state.goals, todayKey);

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Created goal "${goal.title}"`,
      kind: 'goal_created',
      taskIds: [],
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, goal },
    };
  }

  if (name === 'update_student_profile') {
    const updates: string[] = [];
    const fields = [
      ['name', 'Name'],
      ['schoolSystem', 'School system'],
      ['gradeOrYear', 'Level'],
      ['deviceSetup', 'System'],
      ['studyPreferences', 'Study style'],
    ] as const;

    for (const [key, label] of fields) {
      const val = args[key];
      if (typeof val === 'string' && val.trim()) {
        state.profile[key] = val.trim();
        if (key === 'name') {
          state.activeUserName = val.trim();
        }
        updates.push(`${label}: ${val.trim()}`);
      }
    }

    if (updates.length === 0) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: 'No profile fields provided.' },
      };
    }

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Profile calibrated (${updates.join(' · ')})`,
      kind: 'profile_updated',
      taskIds: [],
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, profile: state.profile },
    };
  }

  if (name === 'save_memory') {
    const fact = typeof args.fact === 'string' ? args.fact.trim() : '';
    if (!fact) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: 'Memory fact cannot be empty.' },
      };
    }
    const rawCat = String(args.category || 'academic').toLowerCase();
    const category: MemoryFact['category'] =
      rawCat === 'system' ||
      rawCat === 'school' ||
      rawCat === 'preference' ||
      rawCat === 'academic' ||
      rawCat === 'personal'
        ? rawCat
        : 'academic';

    const entry = addMemoryToState(state, category, fact);
    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Remembered: "${entry.fact}"`,
      kind: 'memory_saved',
      taskIds: [],
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, memory: entry },
    };
  }

  if (name === 'get_schedule_overview') {
    const targetDate =
      typeof args.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.targetDate)
        ? args.targetDate
        : null;
    const openTasks = sortTasks(
      state.tasks.filter((t) => t.status !== 'done'),
      todayKey,
    );
    const matching = targetDate
      ? openTasks.filter((t) => t.dueDate === targetDate)
      : openTasks.slice(0, 12);

    const metrics = computeDashboardMetrics(state.tasks, state.goals, todayKey);
    return {
      mutated: false,
      receipt: null,
      responsePayload: {
        todayKey,
        profile: state.profile,
        memories: state.memories.slice(0, 12),
        metrics,
        tasks: matching.map((t) => ({
          id: t.id,
          title: t.title,
          course: t.course,
          dueDate: t.dueDate,
          dueTime: t.dueTime,
          estimatedMinutes: t.estimatedMinutes,
          priority: t.priority,
        })),
        goals: state.goals.map((g) => ({
          id: g.id,
          title: g.title,
          area: g.area,
        })),
        workflows: state.workflows.map((w) => ({
          id: w.id,
          name: w.name,
          cadence: w.cadence,
          deliverableKind: w.deliverableKind,
        })),
      },
    };
  }

  if (name === 'create_agent_workflow' || name === 'create_agent') {
    const wfName = typeof args.name === 'string' ? args.name.trim() : '';
    const description = typeof args.description === 'string' ? args.description.trim() : '';
    if (!wfName || !description) {
      return {
        mutated: false,
        receipt: null,
        responsePayload: { ok: false, error: 'Workflow name and description are required.' },
      };
    }

    const rawKind = String(args.deliverableKind || 'research').toLowerCase();
    const validKinds = new Set<AgentDeliverableKind>([
      'email',
      'ppt',
      'homework',
      'spreadsheet',
      'research',
      'report',
    ]);
    const deliverableKind: AgentDeliverableKind = validKinds.has(rawKind as AgentDeliverableKind)
      ? (rawKind as AgentDeliverableKind)
      : 'research';

    const rawCadence = String(args.cadence || 'manual').toLowerCase();
    const validCadences = new Set<AgentWorkflowCadence>(['manual', 'daily', 'weekly', 'monthly']);
    const cadence: AgentWorkflowCadence = validCadences.has(rawCadence as AgentWorkflowCadence)
      ? (rawCadence as AgentWorkflowCadence)
      : 'manual';

    const sourceUrls =
      typeof args.sourceUrls === 'string'
        ? args.sourceUrls
            .split(',')
            .map((u) => u.trim())
            .filter((u) => /^https?:\/\//i.test(u))
        : [];

    const askBeforeRun = Boolean(args.askBeforeRun);

    const workflow: AgentWorkflow = {
      id: makeId('wf'),
      name: wfName,
      description,
      cadence,
      deliverableKind,
      sourceUrls,
      askBeforeRun,
      steps: [
        {
          id: makeId('step'),
          type: 'analyze_memory',
          title: 'Analyze Profile & Past Experience',
          instruction: 'Cross-reference student profile, memories, and goals.',
        },
        ...(askBeforeRun
          ? [
              {
                id: makeId('step'),
                type: 'ask_clarification' as const,
                title: 'Clarify Student Priorities',
                instruction: 'Ask targeted questions when direction needs sharpening.',
              },
            ]
          : []),
        {
          id: makeId('step'),
          type: sourceUrls.length > 0 ? 'url_extract' : 'web_search',
          title: sourceUrls.length > 0 ? 'Extract Source URLs & Search' : 'Live Web Search',
          instruction: description,
        },
        {
          id: makeId('step'),
          type: 'generate_deliverable',
          title: `Generate ${deliverableKind.toUpperCase()} Output`,
          instruction: `Produce complete ${deliverableKind} output ready for export.`,
        },
      ],
      connectorIds: state.connectors.filter((c) => c.enabled).map((c) => c.id),
      lastRunAt: null,
      nextRunDue:
        cadence === 'daily'
          ? addDaysToDateKey(todayKey, 1)
          : cadence === 'weekly'
            ? addDaysToDateKey(todayKey, 7)
            : cadence === 'monthly'
              ? addDaysToDateKey(todayKey, 30)
              : null,
      createdAt: nowIso,
    };

    state.workflows = [workflow, ...state.workflows];

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary: `Created workflow "${workflow.name}" (${workflow.cadence} · ${workflow.deliverableKind})`,
      kind: 'workflow_created',
      taskIds: [],
      createdAt: nowIso,
    };

    return {
      mutated: true,
      receipt,
      responsePayload: { ok: true, workflow },
    };
  }

  if (name === 'list_agent_workflows') {
    return {
      mutated: false,
      receipt: null,
      responsePayload: {
        workflows: state.workflows.map((w) => ({
          id: w.id,
          name: w.name,
          description: w.description,
          cadence: w.cadence,
          deliverableKind: w.deliverableKind,
          lastRunAt: w.lastRunAt,
          nextRunDue: w.nextRunDue,
        })),
        pendingRuns: state.agentRuns
          .filter((r) => r.status === 'needs_input')
          .map((r) => ({ id: r.id, title: r.title, questions: r.questions })),
        recentRuns: state.agentRuns.slice(0, 5).map((r) => ({
          id: r.id,
          title: r.title,
          status: r.status,
          deliverableKind: r.deliverableKind,
          summary: r.summary,
        })),
        connectors: state.connectors.map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          enabled: c.enabled,
        })),
      },
    };
  }

  return {
    mutated: false,
    receipt: null,
    responsePayload: { ok: false, error: `Unknown tool "${name}".` },
  };
}

export async function executeArgonToolAsync(
  name: string,
  args: Record<string, unknown>,
  state: ArgonState,
  todayKey: string = getLocalDateKey(),
): Promise<ToolExecutionResult> {
  if (name !== 'run_agent_job') {
    return executeArgonTool(name, args, state, todayKey);
  }

  const request = typeof args.request === 'string' ? args.request.trim() : '';
  const workflowQuery =
    typeof args.workflowQuery === 'string' ? args.workflowQuery.trim().toLowerCase() : '';
  const userAnswers =
    typeof args.userAnswers === 'string' && args.userAnswers.trim()
      ? args.userAnswers.trim()
      : null;

  const matchedWorkflow = workflowQuery
    ? state.workflows.find(
        (w) =>
          w.id === workflowQuery ||
          w.name.toLowerCase() === workflowQuery ||
          w.name.toLowerCase().includes(workflowQuery),
      ) ?? null
    : null;

  const rawKind = String(
    args.deliverableKind || matchedWorkflow?.deliverableKind || 'research',
  ).toLowerCase();
  const validKinds = new Set<AgentDeliverableKind>([
    'email',
    'ppt',
    'homework',
    'spreadsheet',
    'research',
    'report',
  ]);
  const deliverableKind: AgentDeliverableKind = validKinds.has(rawKind as AgentDeliverableKind)
    ? (rawKind as AgentDeliverableKind)
    : 'research';

  const pendingRun =
    userAnswers
      ? state.agentRuns.find(
          (r) =>
            r.status === 'needs_input' &&
            (!matchedWorkflow || r.workflowId === matchedWorkflow.id),
        )
      : undefined;

  try {
    const run = await executeAgentJob({
      state,
      prompt: request || matchedWorkflow?.description || 'Execute autonomous student work.',
      deliverableKind,
      title: matchedWorkflow?.name,
      workflow: matchedWorkflow,
      userAnswers,
      askClarification:
        typeof args.askClarification === 'boolean'
          ? args.askClarification
          : matchedWorkflow?.askBeforeRun,
      existingRunId: pendingRun?.id,
      todayKey,
    });

    const receipt: ActionReceipt = {
      id: makeId('rcpt'),
      summary:
        run.status === 'needs_input'
          ? `Agent needs clarification for "${run.title}"`
          : `Completed ${run.deliverableKind.toUpperCase()} work: "${run.title}"`,
      kind: 'agent_executed',
      taskIds: [],
      createdAt: new Date().toISOString(),
    };

    return {
      mutated: true,
      receipt,
      responsePayload: {
        ok: true,
        runId: run.id,
        status: run.status,
        title: run.title,
        deliverableKind: run.deliverableKind,
        summary: run.summary,
        questions: run.questions,
        hasEmailDraft: Boolean(run.emailDraft),
        slidesCount: run.slides?.length ?? 0,
        spreadsheetRows: run.spreadsheet?.rows.length ?? 0,
        sourcesCount: run.sources.length,
        dispatchedConnectors: run.dispatchedConnectors,
      },
    };
  } catch (err) {
    return {
      mutated: false,
      receipt: null,
      responsePayload: {
        ok: false,
        error: err instanceof Error ? err.message : 'Agent execution failed.',
      },
    };
  }
}

