import type {
  DailyBrief,
  ExtractedTaskDraft,
  Goal,
  Task,
  TaskFilterOptions,
  TaskPriority,
} from '../types/argon';

export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatShortDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDayName(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  });
}

export function formatTime24To12(time24: string | null): string | null {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) return null;
  const [hh, mm] = time24.split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const period = hh >= 12 ? 'PM' : 'AM';
  const hour12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${hour12}:${String(mm).padStart(2, '0')} ${period}`;
}

export function formatRelativeDue(
  dueDate: string | null,
  dueTime: string | null,
  todayKey: string,
): { label: string; isOverdue: boolean; isToday: boolean } {
  if (!dueDate) {
    return { label: 'Anytime', isOverdue: false, isToday: false };
  }

  const tomorrowKey = addDaysToDateKey(todayKey, 1);
  const timeLabel = formatTime24To12(dueTime);
  const suffix = timeLabel ? `, ${timeLabel}` : '';

  if (dueDate < todayKey) {
    return {
      label: `Overdue (${formatShortDate(dueDate)})`,
      isOverdue: true,
      isToday: false,
    };
  }
  if (dueDate === todayKey) {
    return {
      label: `Today${suffix}`,
      isOverdue: false,
      isToday: true,
    };
  }
  if (dueDate === tomorrowKey) {
    return {
      label: `Tomorrow${suffix}`,
      isOverdue: false,
      isToday: false,
    };
  }

  return {
    label: `${formatShortDate(dueDate)}${suffix}`,
    isOverdue: false,
    isToday: false,
  };
}

export function formatDuration(minutes: number): string {
  if (minutes <= 0) return '0m';
  if (minutes < 60) return `${minutes}m`;
  const hrs = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

export interface GoalProgress {
  totalTasks: number;
  completedTasks: number;
  openTasks: number;
  remainingMinutes: number;
  percentComplete: number;
}

export function computeGoalProgress(goal: Goal, tasks: Task[]): GoalProgress {
  const linked = tasks.filter((t) => t.goalId === goal.id);
  const completedTasks = linked.filter((t) => t.status === 'done').length;
  const open = linked.filter((t) => t.status !== 'done');
  const remainingMinutes = open.reduce((sum, t) => sum + t.estimatedMinutes, 0);
  const percentComplete =
    linked.length === 0 ? 0 : Math.round((completedTasks / linked.length) * 100);

  return {
    totalTasks: linked.length,
    completedTasks,
    openTasks: open.length,
    remainingMinutes,
    percentComplete,
  };
}

export interface DashboardMetrics {
  dueTodayCount: number;
  overdueCount: number;
  openCount: number;
  completedThisWeekCount: number;
  remainingMinutesToday: number;
  totalRemainingMinutes: number;
  averageGoalProgress: number;
}

export function computeDashboardMetrics(
  tasks: Task[],
  goals: Goal[],
  todayKey: string,
): DashboardMetrics {
  const openTasks = tasks.filter((t) => t.status !== 'done');
  const dueTodayTasks = openTasks.filter((t) => t.dueDate === todayKey);
  const overdueTasks = openTasks.filter(
    (t) => t.dueDate !== null && t.dueDate < todayKey,
  );

  const weekStartKey = addDaysToDateKey(todayKey, -6);
  const completedThisWeekCount = tasks.filter((t) => {
    if (t.status !== 'done') return false;
    if (!t.completedAt) return true;
    const completedDay = t.completedAt.slice(0, 10);
    return completedDay >= weekStartKey;
  }).length;

  const remainingMinutesToday = dueTodayTasks.reduce(
    (sum, t) => sum + t.estimatedMinutes,
    0,
  );
  const totalRemainingMinutes = openTasks.reduce(
    (sum, t) => sum + t.estimatedMinutes,
    0,
  );

  const goalPercentages = goals
    .map((g) => computeGoalProgress(g, tasks))
    .filter((p) => p.totalTasks > 0)
    .map((p) => p.percentComplete);

  const averageGoalProgress =
    goalPercentages.length === 0
      ? 0
      : Math.round(
          goalPercentages.reduce((sum, p) => sum + p, 0) / goalPercentages.length,
        );

  return {
    dueTodayCount: dueTodayTasks.length,
    overdueCount: overdueTasks.length,
    openCount: openTasks.length,
    completedThisWeekCount,
    remainingMinutesToday,
    totalRemainingMinutes,
    averageGoalProgress,
  };
}

export interface WeeklyLoadDay {
  dateKey: string;
  dayLabel: string;
  dateLabel: string;
  isToday: boolean;
  taskCount: number;
  completedCount: number;
  totalMinutes: number;
}

export function computeWeeklyLoad(
  tasks: Task[],
  todayKey: string,
): WeeklyLoadDay[] {
  const days: WeeklyLoadDay[] = [];
  for (let i = 0; i < 7; i++) {
    const dateKey = addDaysToDateKey(todayKey, i);
    const dayTasks = tasks.filter((t) => t.dueDate === dateKey);
    const openDayTasks = dayTasks.filter((t) => t.status !== 'done');
    const completedCount = dayTasks.filter((t) => t.status === 'done').length;
    const totalMinutes = openDayTasks.reduce(
      (sum, t) => sum + t.estimatedMinutes,
      0,
    );

    days.push({
      dateKey,
      dayLabel: i === 0 ? 'Today' : formatDayName(dateKey),
      dateLabel: formatShortDate(dateKey),
      isToday: i === 0,
      taskCount: openDayTasks.length,
      completedCount,
      totalMinutes,
    });
  }
  return days;
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function sortTasks(tasks: Task[], todayKey: string): Task[] {
  return [...tasks].sort((a, b) => {
    const aDone = a.status === 'done' ? 1 : 0;
    const bDone = b.status === 'done' ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;

    const aOverdue = a.dueDate && a.dueDate < todayKey ? 0 : 1;
    const bOverdue = b.dueDate && b.dueDate < todayKey ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;

    if (a.dueDate && b.dueDate) {
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      const aTime = a.dueTime ?? '23:59';
      const bTime = b.dueTime ?? '23:59';
      if (aTime !== bTime) return aTime.localeCompare(bTime);
    } else if (a.dueDate && !b.dueDate) {
      return -1;
    } else if (!a.dueDate && b.dueDate) {
      return 1;
    }

    const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pDiff !== 0) return pDiff;

    return b.createdAt.localeCompare(a.createdAt);
  });
}

export function filterAndSortTasks(
  tasks: Task[],
  filter: TaskFilterOptions,
  todayKey: string,
): Task[] {
  const query = filter.search.trim().toLowerCase();

  const filtered = tasks.filter((task) => {
    if (filter.status === 'active' && task.status === 'done') return false;
    if (filter.status === 'done' && task.status !== 'done') return false;

    if (filter.course !== 'all' && task.course !== filter.course) return false;
    if (filter.goalId !== 'all') {
      if (filter.goalId === 'none' && task.goalId !== null) return false;
      if (filter.goalId !== 'none' && task.goalId !== filter.goalId) return false;
    }

    if (filter.dueBucket === 'today' && task.dueDate !== todayKey) return false;
    if (
      filter.dueBucket === 'overdue' &&
      !(task.dueDate !== null && task.dueDate < todayKey && task.status !== 'done')
    ) {
      return false;
    }
    if (
      filter.dueBucket === 'upcoming' &&
      !(task.dueDate !== null && task.dueDate > todayKey)
    ) {
      return false;
    }

    if (query) {
      const hay = `${task.title} ${task.course} ${task.notes}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }

    return true;
  });

  return sortTasks(filtered, todayKey);
}

export function normalizeExtractedTasks(
  rawItems: unknown[],
  goals: Goal[],
  todayKey: string,
): ExtractedTaskDraft[] {
  const validGoalIds = new Set(goals.map((g) => g.id));
  const results: ExtractedTaskDraft[] = [];

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawTitle = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!rawTitle) continue;

    const rawCourse =
      typeof obj.course === 'string' && obj.course.trim()
        ? obj.course.trim().slice(0, 32)
        : 'General';
    const rawNotes = typeof obj.notes === 'string' ? obj.notes.trim() : '';

    let dueDate: string | null = null;
    if (typeof obj.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.dueDate)) {
      dueDate = obj.dueDate;
    } else if (obj.dueDate === 'today') {
      dueDate = todayKey;
    } else if (obj.dueDate === 'tomorrow') {
      dueDate = addDaysToDateKey(todayKey, 1);
    }

    let dueTime: string | null = null;
    if (typeof obj.dueTime === 'string' && /^\d{2}:\d{2}$/.test(obj.dueTime)) {
      dueTime = obj.dueTime;
    }

    const rawMinutes = Number(obj.estimatedMinutes);
    const estimatedMinutes = Number.isFinite(rawMinutes)
      ? Math.max(5, Math.min(480, Math.round(rawMinutes)))
      : 30;

    const rawPriority = String(obj.priority || 'medium').toLowerCase();
    const priority: TaskPriority =
      rawPriority === 'high' || rawPriority === 'low' || rawPriority === 'medium'
        ? rawPriority
        : 'medium';

    let goalId: string | null = null;
    if (typeof obj.goalId === 'string' && validGoalIds.has(obj.goalId)) {
      goalId = obj.goalId;
    }

    results.push({
      title: rawTitle,
      course: rawCourse,
      notes: rawNotes,
      dueDate,
      dueTime,
      estimatedMinutes,
      priority,
      goalId,
    });
  }

  return results;
}

export interface CalendarDayColumn {
  dateKey: string;
  dayLabel: string;
  dateLabel: string;
  isToday: boolean;
  isOverloaded: boolean;
  totalMinutes: number;
  openTasks: Task[];
  completedTasks: Task[];
}

export interface CalendarTimelineData {
  days: CalendarDayColumn[];
  overdue: Task[];
  unscheduled: Task[];
}

export function computeCalendarTimeline(
  tasks: Task[],
  todayKey: string,
  overloadThresholdMinutes = 180,
): CalendarTimelineData {
  const days: CalendarDayColumn[] = [];
  for (let i = 0; i < 7; i++) {
    const dateKey = addDaysToDateKey(todayKey, i);
    const dayTasks = tasks.filter((t) => t.dueDate === dateKey);
    const openTasks = sortTasks(
      dayTasks.filter((t) => t.status !== 'done'),
      todayKey,
    );
    const completedTasks = dayTasks.filter((t) => t.status === 'done');
    const totalMinutes = openTasks.reduce((sum, t) => sum + t.estimatedMinutes, 0);

    days.push({
      dateKey,
      dayLabel: i === 0 ? 'Today' : formatDayName(dateKey),
      dateLabel: formatShortDate(dateKey),
      isToday: i === 0,
      isOverloaded: totalMinutes > overloadThresholdMinutes,
      totalMinutes,
      openTasks,
      completedTasks,
    });
  }

  const overdue = sortTasks(
    tasks.filter(
      (t) => t.status !== 'done' && t.dueDate !== null && t.dueDate < todayKey,
    ),
    todayKey,
  );

  const unscheduled = sortTasks(
    tasks.filter((t) => t.status !== 'done' && t.dueDate === null),
    todayKey,
  );

  return { days, overdue, unscheduled };
}

export function computeProactiveInsights(
  tasks: Task[],
  _goals: Goal[],
  todayKey: string,
  overloadThresholdMinutes = 180,
): DailyBrief {
  const openTasks = sortTasks(
    tasks.filter((t) => t.status !== 'done'),
    todayKey,
  );
  const overdueTasks = openTasks.filter(
    (t) => t.dueDate !== null && t.dueDate < todayKey,
  );
  const todayTasks = openTasks.filter((t) => t.dueDate === todayKey);
  const weeklyLoad = computeWeeklyLoad(tasks, todayKey);
  const overloadedDays = weeklyLoad
    .filter((d) => d.totalMinutes > overloadThresholdMinutes)
    .map((d) => d.dateKey);

  const topFocus = openTasks.slice(0, 3);
  const todayMinutes = todayTasks.reduce((sum, t) => sum + t.estimatedMinutes, 0);

  let headline =
    openTasks.length === 0
      ? 'Systems online. Ready to calibrate.'
      : `You have ${todayTasks.length} ${todayTasks.length === 1 ? 'task' : 'tasks'} queued today`;
  if (overdueTasks.length > 0) {
    headline = `${overdueTasks.length} overdue ${overdueTasks.length === 1 ? 'item needs' : 'items need'} rescheduling, plus ${todayTasks.length} due today`;
  } else if (overloadedDays.length > 0) {
    headline = `${todayTasks.length} due today · ${overloadedDays.length} heavy ${overloadedDays.length === 1 ? 'day' : 'days'} ahead`;
  }

  const topNames = topFocus.map((t) => `${t.title} (${t.course})`).join('; ');
  const spokenSummary =
    openTasks.length === 0
      ? "I'm awake—and mildly curious how chaotic your week already is. Tell me what computer setup you run, what school system you're in, and what deadlines are looming—I'll organize the rest."
      : `Let's look at the damage. You have ${formatDuration(todayMinutes)} of work scheduled today${
          overdueTasks.length > 0
            ? ` and ${overdueTasks.length} overdue ${overdueTasks.length === 1 ? 'task' : 'tasks'} begging to be moved`
            : ''
        }. Top priorities: ${topNames}.`;

  return {
    generatedAt: new Date().toISOString(),
    headline,
    spokenSummary,
    topFocusTaskIds: topFocus.map((t) => t.id),
    overloadedDays,
    overdueCount: overdueTasks.length,
  };
}

export interface RescheduleMove {
  taskId: string;
  title: string;
  fromDate: string | null;
  toDate: string;
  toTime: string;
}

const DEFAULT_TIME_SLOTS = ['10:00', '14:00', '16:30', '19:00'];

export function computeBalancedSchedule(
  tasks: Task[],
  todayKey: string,
  dailyCapMinutes = 180,
): { updatedTasks: Task[]; moves: RescheduleMove[] } {
  const dayBuckets = new Map<string, number>();
  const dayTimes = new Map<string, Set<string>>();

  for (let i = 0; i < 7; i++) {
    const key = addDaysToDateKey(todayKey, i);
    dayBuckets.set(key, 0);
    dayTimes.set(key, new Set<string>());
  }

  // First pass: accumulate non-movable or already well-placed future tasks
  const openTasks = sortTasks(
    tasks.filter((t) => t.status !== 'done'),
    todayKey,
  );
  const toPlace: Task[] = [];

  for (const task of openTasks) {
    if (!task.dueDate || task.dueDate < todayKey) {
      toPlace.push(task);
      continue;
    }
    const existingLoad = dayBuckets.get(task.dueDate);
    if (existingLoad !== undefined) {
      if (existingLoad + task.estimatedMinutes <= dailyCapMinutes) {
        dayBuckets.set(task.dueDate, existingLoad + task.estimatedMinutes);
        if (task.dueTime) dayTimes.get(task.dueDate)?.add(task.dueTime);
      } else {
        toPlace.push(task);
      }
    }
  }

  const moveMap = new Map<string, { toDate: string; toTime: string }>();
  const moves: RescheduleMove[] = [];

  for (const task of toPlace) {
    // Pick the earliest day in [today .. today+6] with lowest load, preferring under cap
    let bestDay = todayKey;
    let bestLoad = Number.POSITIVE_INFINITY;

    for (let i = 0; i < 7; i++) {
      const key = addDaysToDateKey(todayKey, i);
      const load = dayBuckets.get(key) ?? 0;
      if (load + task.estimatedMinutes <= dailyCapMinutes) {
        bestDay = key;
        bestLoad = load;
        break;
      }
      if (load < bestLoad) {
        bestLoad = load;
        bestDay = key;
      }
    }

    const usedTimes = dayTimes.get(bestDay) ?? new Set<string>();
    const chosenTime =
      (task.dueTime && !usedTimes.has(task.dueTime) ? task.dueTime : null) ||
      DEFAULT_TIME_SLOTS.find((slot) => !usedTimes.has(slot)) ||
      '15:00';

    usedTimes.add(chosenTime);
    dayTimes.set(bestDay, usedTimes);
    dayBuckets.set(bestDay, (dayBuckets.get(bestDay) ?? 0) + task.estimatedMinutes);

    if (task.dueDate !== bestDay || task.dueTime !== chosenTime) {
      moveMap.set(task.id, { toDate: bestDay, toTime: chosenTime });
      moves.push({
        taskId: task.id,
        title: task.title,
        fromDate: task.dueDate,
        toDate: bestDay,
        toTime: chosenTime,
      });
    }
  }

  const updatedTasks = tasks.map((task) => {
    const move = moveMap.get(task.id);
    if (!move) return task;
    return {
      ...task,
      dueDate: move.toDate,
      dueTime: move.toTime,
    };
  });

  return { updatedTasks, moves };
}

export function applySmartPrioritization(
  tasks: Task[],
  todayKey: string,
): { updatedTasks: Task[]; changedIds: string[] } {
  const tomorrowKey = addDaysToDateKey(todayKey, 1);
  const inTwoDaysKey = addDaysToDateKey(todayKey, 2);
  const changedIds: string[] = [];

  const updatedTasks = tasks.map((task) => {
    if (task.status === 'done') return task;
    let targetPriority: TaskPriority = task.priority;

    if (task.dueDate && task.dueDate <= todayKey) {
      targetPriority = 'high';
    } else if (task.dueDate && task.dueDate <= tomorrowKey) {
      targetPriority = task.priority === 'low' ? 'medium' : task.priority;
    } else if (task.dueDate && task.dueDate <= inTwoDaysKey && task.goalId) {
      targetPriority = task.priority === 'low' ? 'medium' : task.priority;
    }

    if (targetPriority !== task.priority) {
      changedIds.push(task.id);
      return { ...task, priority: targetPriority };
    }
    return task;
  });

  return { updatedTasks, changedIds };
}
