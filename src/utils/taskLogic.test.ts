import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedState } from '../data/seedData';
import type { Goal, Task } from '../types/argon';
import {
  addDaysToDateKey,
  applySmartPrioritization,
  computeBalancedSchedule,
  computeCalendarTimeline,
  computeDashboardMetrics,
  computeGoalProgress,
  computeProactiveInsights,
  computeWeeklyLoad,
  filterAndSortTasks,
  formatRelativeDue,
  normalizeExtractedTasks,
} from './taskLogic';

const TODAY = '2026-11-26';

function buildFixture(): { goals: Goal[]; tasks: Task[] } {
  const yesterday = addDaysToDateKey(TODAY, -1);
  const tomorrow = addDaysToDateKey(TODAY, 1);
  const inTwoDays = addDaysToDateKey(TODAY, 2);
  const inThreeDays = addDaysToDateKey(TODAY, 3);
  const inFiveDays = addDaysToDateKey(TODAY, 5);
  const nowIso = `${TODAY}T09:00:00.000Z`;

  const goals: Goal[] = [
    {
      id: 'goal-gpa',
      title: 'Maintain 3.85+ Semester GPA',
      area: 'Academics',
      targetDate: addDaysToDateKey(TODAY, 24),
      description: 'Stay ahead on problem sets and exams.',
      createdAt: nowIso,
    },
    {
      id: 'goal-research',
      title: 'Complete Systems Capstone Prototype',
      area: 'Research',
      targetDate: addDaysToDateKey(TODAY, 18),
      description: 'Ship benchmark suite.',
      createdAt: nowIso,
    },
    {
      id: 'goal-internship',
      title: 'Summer Software Engineering Applications',
      area: 'Career',
      targetDate: addDaysToDateKey(TODAY, 30),
      description: 'Practice technical rounds.',
      createdAt: nowIso,
    },
  ];

  const tasks: Task[] = [
    {
      id: 'task-1',
      title: 'Finish Linear Algebra Problem Set 6',
      notes: '',
      course: 'MATH 240',
      goalId: 'goal-gpa',
      dueDate: TODAY,
      dueTime: '17:00',
      estimatedMinutes: 60,
      priority: 'high',
      status: 'todo',
      source: 'manual',
      createdAt: nowIso,
      completedAt: null,
    },
    {
      id: 'task-2',
      title: 'Draft Distributed Cache Benchmark Results',
      notes: '',
      course: 'CS 410',
      goalId: 'goal-research',
      dueDate: TODAY,
      dueTime: '20:00',
      estimatedMinutes: 45,
      priority: 'high',
      status: 'in_progress',
      source: 'voice',
      createdAt: nowIso,
      completedAt: null,
    },
    {
      id: 'task-3',
      title: 'Review Organic Chemistry Spectroscopy Notes',
      notes: '',
      course: 'CHEM 202',
      goalId: 'goal-gpa',
      dueDate: tomorrow,
      dueTime: '14:00',
      estimatedMinutes: 40,
      priority: 'medium',
      status: 'todo',
      source: 'manual',
      createdAt: nowIso,
      completedAt: null,
    },
    {
      id: 'task-4',
      title: 'Solve 2 Graph Traversal Practice Problems',
      notes: '',
      course: 'Career Prep',
      goalId: 'goal-internship',
      dueDate: tomorrow,
      dueTime: '19:30',
      estimatedMinutes: 50,
      priority: 'medium',
      status: 'todo',
      source: 'device',
      createdAt: nowIso,
      completedAt: null,
    },
    {
      id: 'task-5',
      title: 'Submit Operating Systems Lab 3 Checkpoint',
      notes: '',
      course: 'CS 320',
      goalId: 'goal-gpa',
      dueDate: inTwoDays,
      dueTime: '16:00',
      estimatedMinutes: 90,
      priority: 'high',
      status: 'todo',
      source: 'manual',
      createdAt: nowIso,
      completedAt: null,
    },
    {
      id: 'task-6',
      title: 'Update Resume Metrics & GitHub Pinned Repos',
      notes: '',
      course: 'Career Prep',
      goalId: 'goal-internship',
      dueDate: inThreeDays,
      dueTime: '11:00',
      estimatedMinutes: 35,
      priority: 'low',
      status: 'todo',
      source: 'manual',
      createdAt: nowIso,
      completedAt: null,
    },
    {
      id: 'task-7',
      title: 'Read Ethics in Computing Paper (Ch. 4)',
      notes: '',
      course: 'PHIL 180',
      goalId: 'goal-gpa',
      dueDate: inFiveDays,
      dueTime: '10:00',
      estimatedMinutes: 30,
      priority: 'low',
      status: 'todo',
      source: 'manual',
      createdAt: nowIso,
      completedAt: null,
    },
    {
      id: 'task-8',
      title: 'Submit Linear Algebra Reading Quiz',
      notes: '',
      course: 'MATH 240',
      goalId: 'goal-gpa',
      dueDate: yesterday,
      dueTime: '23:59',
      estimatedMinutes: 20,
      priority: 'medium',
      status: 'done',
      source: 'manual',
      createdAt: nowIso,
      completedAt: `${TODAY}T08:15:00.000Z`,
    },
    {
      id: 'task-9',
      title: 'Email Lab Partner About Microbenchmark Script',
      notes: '',
      course: 'CS 410',
      goalId: 'goal-research',
      dueDate: TODAY,
      dueTime: '11:00',
      estimatedMinutes: 15,
      priority: 'medium',
      status: 'done',
      source: 'voice',
      createdAt: nowIso,
      completedAt: `${TODAY}T08:40:00.000Z`,
    },
  ];

  return { goals, tasks };
}

test('createSeedState starts with a clean empty workspace and Fenrir voice', () => {
  const seed = createSeedState(TODAY);
  assert.equal(seed.tasks.length, 0);
  assert.equal(seed.goals.length, 0);
  assert.equal(seed.captures.length, 0);
  assert.equal(seed.conversations.length, 0);
  assert.equal(seed.voicePreference, 'Fenrir');
  assert.ok(seed.dailyBrief !== null);
});

test('addDaysToDateKey advances across month boundaries accurately', () => {
  assert.equal(addDaysToDateKey('2026-11-29', 3), '2026-12-02');
  assert.equal(addDaysToDateKey('2026-11-26', -1), '2026-11-25');
});

test('computeDashboardMetrics aggregates due today, completed, and remaining minutes', () => {
  const fixture = buildFixture();
  const metrics = computeDashboardMetrics(fixture.tasks, fixture.goals, TODAY);

  assert.equal(metrics.dueTodayCount, 2);
  assert.equal(metrics.overdueCount, 0);
  assert.equal(metrics.openCount, 7);
  assert.equal(metrics.completedThisWeekCount, 2);
  assert.equal(metrics.remainingMinutesToday, 105);
  assert.equal(metrics.totalRemainingMinutes, 350);
  assert.ok(metrics.averageGoalProgress > 0 && metrics.averageGoalProgress <= 100);
});

test('computeGoalProgress computes completion percentage and open minutes', () => {
  const fixture = buildFixture();
  const gpaGoal = fixture.goals.find((g) => g.id === 'goal-gpa')!;
  const progress = computeGoalProgress(gpaGoal, fixture.tasks);

  assert.equal(progress.totalTasks, 5);
  assert.equal(progress.completedTasks, 1);
  assert.equal(progress.openTasks, 4);
  assert.equal(progress.remainingMinutes, 220);
  assert.equal(progress.percentComplete, 20);
});

test('computeWeeklyLoad returns 7 consecutive days starting from today', () => {
  const fixture = buildFixture();
  const load = computeWeeklyLoad(fixture.tasks, TODAY);

  assert.equal(load.length, 7);
  assert.equal(load[0].dateKey, TODAY);
  assert.equal(load[0].dayLabel, 'Today');
  assert.equal(load[0].taskCount, 2);
  assert.equal(load[0].totalMinutes, 105);
  assert.equal(load[1].taskCount, 2);
});

test('filterAndSortTasks filters by search, status, and due bucket and puts open tasks first', () => {
  const fixture = buildFixture();
  const activeOnly = filterAndSortTasks(
    fixture.tasks,
    { search: '', status: 'active', course: 'all', goalId: 'all', dueBucket: 'all' },
    TODAY,
  );
  assert.equal(activeOnly.length, 7);
  assert.equal(activeOnly.every((t) => t.status !== 'done'), true);

  const searchMatches = filterAndSortTasks(
    fixture.tasks,
    { search: 'linear algebra', status: 'all', course: 'all', goalId: 'all', dueBucket: 'all' },
    TODAY,
  );
  assert.equal(searchMatches.length, 2);
  assert.equal(searchMatches[0].status, 'todo');
  assert.equal(searchMatches[1].status, 'done');
});

test('formatRelativeDue formats today, tomorrow, overdue, and anytime labels', () => {
  assert.deepEqual(formatRelativeDue(TODAY, '17:00', TODAY), {
    label: 'Today, 5:00 PM',
    isOverdue: false,
    isToday: true,
  });
  assert.deepEqual(formatRelativeDue('2026-11-25', null, TODAY), {
    label: 'Overdue (Nov 25)',
    isOverdue: true,
    isToday: false,
  });
  assert.deepEqual(formatRelativeDue(null, null, TODAY), {
    label: 'Anytime',
    isOverdue: false,
    isToday: false,
  });
});

test('normalizeExtractedTasks validates AI JSON drafts and clamps values safely', () => {
  const fixture = buildFixture();
  const drafts = normalizeExtractedTasks(
    [
      {
        title: 'Write Biology Lab Intro',
        course: 'BIO 101',
        dueDate: 'tomorrow',
        dueTime: '18:30',
        estimatedMinutes: 900,
        priority: 'HIGH',
        goalId: 'goal-gpa',
      },
      {
        title: '',
        course: 'MATH',
      },
      {
        title: 'Quick review',
        goalId: 'non-existent-id',
        estimatedMinutes: 2,
      },
    ],
    fixture.goals,
    TODAY,
  );

  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].dueDate, '2026-11-27');
  assert.equal(drafts[0].estimatedMinutes, 480);
  assert.equal(drafts[0].priority, 'high');
  assert.equal(drafts[0].goalId, 'goal-gpa');

  assert.equal(drafts[1].goalId, null);
  assert.equal(drafts[1].estimatedMinutes, 5);
  assert.equal(drafts[1].course, 'General');
});

test('computeCalendarTimeline groups 7 rolling days and isolates overdue and unscheduled tasks', () => {
  const fixture = buildFixture();
  fixture.tasks.push(
    {
      ...fixture.tasks[0],
      id: 'overdue-1',
      title: 'Overdue Essay Outline',
      dueDate: '2026-11-24',
      status: 'todo',
    },
    {
      ...fixture.tasks[0],
      id: 'anytime-1',
      title: 'Organize Course Drive Folder',
      dueDate: null,
      status: 'todo',
    },
  );

  const timeline = computeCalendarTimeline(fixture.tasks, TODAY);
  assert.equal(timeline.days.length, 7);
  assert.equal(timeline.days[0].openTasks.length, 2);
  assert.equal(timeline.overdue.length, 1);
  assert.equal(timeline.unscheduled.length, 1);
});

test('computeBalancedSchedule moves overdue and overloaded tasks to lighter upcoming slots', () => {
  const fixture = buildFixture();
  fixture.tasks.push({
    ...fixture.tasks[0],
    id: 'overdue-1',
    title: 'Missed Physics Pre-lab',
    dueDate: '2026-11-25',
    dueTime: null,
    estimatedMinutes: 45,
    status: 'todo',
  });

  const { updatedTasks, moves } = computeBalancedSchedule(fixture.tasks, TODAY, 120);
  assert.ok(moves.length >= 1);
  const moved = updatedTasks.find((t) => t.id === 'overdue-1')!;
  assert.ok(moved.dueDate !== null && moved.dueDate >= TODAY);
  assert.ok(moved.dueTime !== null);
});

test('computeProactiveInsights and applySmartPrioritization detect urgency accurately', () => {
  const fixture = buildFixture();
  fixture.tasks[5] = { ...fixture.tasks[5], dueDate: TODAY, priority: 'low' };
  const brief = computeProactiveInsights(fixture.tasks, fixture.goals, TODAY);
  assert.ok(brief.topFocusTaskIds.length > 0);
  assert.ok(brief.spokenSummary.length > 10);

  const { updatedTasks, changedIds } = applySmartPrioritization(fixture.tasks, TODAY);
  assert.ok(changedIds.includes(fixture.tasks[5].id));
  assert.equal(updatedTasks.find((t) => t.id === fixture.tasks[5].id)?.priority, 'high');
});
