import React, { useState } from 'react';
import {
  ArrowRight,
  Bell,
  Brain,
  CalendarClock,
  Check,
  ChevronDown,
  Maximize2,
  Mic,
  MicOff,
  RotateCw,
  Search,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AiStudyPlan,
  ArgonState,
  ConversationEntry,
  DailyBrief,
  Goal,
  MemoryFact,
  StudentProfile,
  Task,
} from '../types/argon';
import {
  computeDashboardMetrics,
  computeGoalProgress,
  computeWeeklyLoad,
  formatDuration,
  formatRelativeDue,
  sortTasks,
} from '../utils/taskLogic';
import { useLiveVoice } from '../hooks/useLiveVoice';
import { RobotConsole } from './RobotConsole';

interface OverviewViewProps {
  activeUserName: string;
  profile: StudentProfile;
  memories: MemoryFact[];
  tasks: Task[];
  goals: Goal[];
  aiPlan: AiStudyPlan | null;
  dailyBrief: DailyBrief | null;
  conversations: ConversationEntry[];
  todayKey: string;
  planningLoading: boolean;
  planError: string | null;
  rebalancing: boolean;
  prioritizing: boolean;
  lastActionBanner: string | null;
  toggleVoiceSignal: number;
  onStateUpdate: (state: ArgonState) => void;
  onToggleTask: (task: Task) => Promise<void>;
  onGeneratePlan: () => Promise<void>;
  onRebalanceWeek: () => Promise<void>;
  onSmartPrioritize: () => Promise<void>;
  onDismissBanner: () => void;
  onNavigateToTasks: (filter?: { goalId?: string; dueBucket?: 'all' | 'today' | 'upcoming' | 'overdue' }) => void;
  onNavigateToCalendar: () => void;
  onNavigateToGoals: () => void;
  onNavigateToSettings: () => void;
  onStartLiveVoice: () => void;
  voice: ReturnType<typeof useLiveVoice>;
  agentRunning?: boolean;
}

function ProgressGauge({ value }: { value: number }) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.max(0, Math.min(100, value)) / 100;
  return (
    <svg width="88" height="88" viewBox="0 0 88 88" aria-hidden="true">
      <circle cx="44" cy="44" r={radius} fill="none" stroke="#2A2029" strokeWidth="6" />
      <circle
        cx="44"
        cy="44"
        r={radius}
        fill="none"
        stroke="#EF4444"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={`${filled * circumference} ${circumference}`}
        transform="rotate(-90 44 44)"
      />
      <text x="44" y="49" textAnchor="middle" fontSize="17" fontWeight="600" fill="#F1F5F9">
        {value}%
      </text>
    </svg>
  );
}

function MetricCard({
  label,
  value,
  trend,
  trendTone = 'up',
}: {
  label: string;
  value: string | number;
  trend?: string;
  trendTone?: 'up' | 'down';
}) {
  return (
    <div className="rounded-lg border border-[#2A2029]/70 bg-[#111622]/90 px-3.5 py-3">
      <p className="truncate text-[11px] font-medium text-[#94A3B8]">{label}</p>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="text-xl font-semibold tracking-tight tabular-nums text-[#F1F5F9]">
          {value}
        </span>
        {trend && (
          <span
            className={`text-[10px] font-medium tabular-nums ${
              trendTone === 'up' ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {trendTone === 'up' ? '↑' : '↓'} {trend}
          </span>
        )}
      </div>
    </div>
  );
}

export function OverviewView({
  activeUserName,
  profile,
  memories,
  tasks,
  goals,
  aiPlan,
  dailyBrief,
  conversations,
  todayKey,
  planningLoading,
  planError,
  rebalancing,
  prioritizing,
  lastActionBanner,
  toggleVoiceSignal,
  onStateUpdate,
  onToggleTask,
  onGeneratePlan,
  onRebalanceWeek,
  onSmartPrioritize,
  onDismissBanner,
  onNavigateToTasks,
  onNavigateToCalendar,
  onNavigateToGoals,
  onNavigateToSettings,
  onStartLiveVoice,
  voice,
  agentRunning = false,
}: OverviewViewProps) {
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [queueSearch, setQueueSearch] = useState('');

  const metrics = computeDashboardMetrics(tasks, goals, todayKey);
  const weeklyLoad = computeWeeklyLoad(tasks, todayKey);
  const maxDayMinutes = Math.max(60, ...weeklyLoad.map((d) => d.totalMinutes));
  const weeklyMinutes = weeklyLoad.reduce((sum, d) => sum + d.totalMinutes, 0);

  const sortedOpenTasks = sortTasks(
    tasks.filter((t) => t.status !== 'done'),
    todayKey,
  );

  const visibleQueueTasks = sortedOpenTasks
    .filter((task) => (selectedDayKey ? task.dueDate === selectedDayKey : true))
    .filter((task) => {
      const query = queueSearch.trim().toLowerCase();
      if (!query) return true;
      return `${task.title} ${task.course} ${task.notes ?? ''}`.toLowerCase().includes(query);
    })
    .slice(0, 4);

  const overloadedCount = dailyBrief?.overloadedDays.length ?? 0;
  const needsProactiveBalance = metrics.overdueCount > 0 || overloadedCount > 0;
  const isCleanSlate = tasks.length === 0 && goals.length === 0;
  const goalMap = new Map(goals.map((g) => [g.id, g]));

  const memoryPersonal = memories.filter(
    (m) => m.category === 'personal' || m.category === 'preference',
  ).length;
  const memoryAcademic = memories.filter(
    (m) => m.category === 'academic' || m.category === 'school',
  ).length;
  const memorySystem = memories.filter((m) => m.category === 'system').length;
  const memoryTotal = Math.max(1, memories.length);
  const confidence = [
    { label: 'General Memory', value: Math.round((memoryPersonal / memoryTotal) * 100) },
    { label: 'Academic Context', value: Math.round((memoryAcademic / memoryTotal) * 100) },
    { label: 'System Context', value: Math.round((memorySystem / memoryTotal) * 100) },
  ];

  return (
    <div className="space-y-4">
      {/* Top control bar — filter chips, search, bell, avatar */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#2A2029] bg-[#111622]/80 px-2.5 py-2">
        <button
          type="button"
          onClick={onNavigateToSettings}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#33262F] bg-[#0D121C] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] whitespace-nowrap hover:border-[#EF4444]/50"
        >
          Workspace: {activeUserName}
          <ChevronDown className="h-3 w-3 text-[#64748B]" />
        </button>
        <button
          type="button"
          onClick={() => setSelectedDayKey(null)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#33262F] bg-[#0D121C] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] whitespace-nowrap hover:border-[#EF4444]/50"
        >
          Scope: All areas
          <ChevronDown className="h-3 w-3 text-[#64748B]" />
        </button>
        <button
          type="button"
          onClick={() => setSelectedDayKey(todayKey)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#33262F] bg-[#0D121C] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] whitespace-nowrap hover:border-[#EF4444]/50"
        >
          Period: Today
          <ChevronDown className="h-3 w-3 text-[#64748B]" />
        </button>
        <button
          type="button"
          onClick={onStartLiveVoice}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#33262F] bg-[#0D121C] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] whitespace-nowrap hover:border-[#EF4444]/50"
        >
          Mode: Voice-first
          <ChevronDown className="h-3 w-3 text-[#64748B]" />
        </button>

        <div className="ml-auto flex items-center gap-2">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="search"
              value={queueSearch}
              onChange={(e) => setQueueSearch(e.target.value)}
              placeholder="Search by name..."
              aria-label="Search work"
              className="w-36 rounded-md border border-[#33262F] bg-[#0D121C] py-1.5 pl-8 pr-2 text-[11px] text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none sm:w-48"
            />
          </label>
          {voice.isLiveActive && (
            <div className="flex items-center gap-0.5 rounded-md border border-rose-500/35 bg-rose-500/10 p-0.5">
              <button
                type="button"
                onClick={voice.toggleMute}
                aria-label={voice.isMuted ? 'Unmute Argon' : 'Mute Argon'}
                className="rounded p-1 text-rose-200 hover:bg-rose-500/20"
              >
                {voice.isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={voice.stopSession}
                aria-label="End voice session"
                className="rounded p-1 text-rose-200 hover:bg-rose-500/20"
              >
                <MicOff className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={onNavigateToCalendar}
            aria-label="Notifications and timeline"
            className="rounded-md p-1.5 text-[#94A3B8] hover:bg-[#1C2538] hover:text-[#F87171]"
          >
            <Bell className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onNavigateToSettings}
            aria-label="Open settings and memory"
            className="flex h-7 w-7 items-center justify-center rounded-full border border-rose-500/40 bg-[#3A1D24] text-[10px] font-semibold text-rose-200"
          >
            {activeUserName.slice(0, 2).toUpperCase()}
          </button>
        </div>
      </div>

      {/* Page header — top-left of main area */}
      <header className="px-1">
        <h1 className="text-xl font-semibold tracking-tight text-[#F1F5F9] sm:text-2xl">
          Argon Command Center
        </h1>
        <p className="mt-0.5 text-xs text-[#94A3B8]">
          Real-Time Voice, Work &amp; Memory Monitoring
        </p>
      </header>

      {/* Main stage: free-floating hero + right rail */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
        {/* Hero column */}
        <div className="relative xl:col-span-9">
          {/* Voice GUI replaces the globe — no card frame */}
          <RobotConsole
            activeUserName={activeUserName}
            profile={profile}
            memoryCount={memories.length}
            dailyBrief={dailyBrief}
            conversations={conversations}
            onStateUpdate={onStateUpdate}
            onOpenSettings={onNavigateToSettings}
            toggleVoiceSignal={toggleVoiceSignal}
            voice={voice}
            working={agentRunning}
          />

          {/* Activity timeline card overlapping the lower-left edge of the hero */}
          <section
            aria-label="Focus activity timeline"
            className="relative z-10 -mt-10 w-full max-w-[360px] rounded-lg border border-[#2A2029] bg-[#111622]/95 p-3.5 shadow-[0_18px_40px_rgba(0,0,0,0.45)]"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#F1F5F9]">Focus Activity Timeline</h2>
              <button
                type="button"
                onClick={onNavigateToCalendar}
                aria-label="Open full timeline"
                className="rounded p-1 text-[#64748B] hover:bg-[#1C2538] hover:text-[#F87171]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-3 flex h-24 items-end gap-[3px]">
              {weeklyLoad.map((day) => {
                const heightPct =
                  day.totalMinutes === 0
                    ? 8
                    : Math.max(12, Math.round((day.totalMinutes / maxDayMinutes) * 100));
                return (
                  <button
                    key={day.dateKey}
                    type="button"
                    onClick={() =>
                      setSelectedDayKey(selectedDayKey === day.dateKey ? null : day.dateKey)
                    }
                    title={`${day.dayLabel}: ${formatDuration(day.totalMinutes)}`}
                    className="group flex h-full flex-1 items-end"
                  >
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-t-[2px] transition-colors ${
                        selectedDayKey === day.dateKey
                          ? 'bg-[#EF4444]'
                          : day.isToday
                            ? 'bg-[#F87171] group-hover:bg-[#EF4444]'
                            : 'bg-[#7F1D1D]/70 group-hover:bg-[#EF4444]'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[9px] tabular-nums text-[#64748B]">
              {weeklyLoad.map((day) => (
                <span key={day.dateKey}>{day.dayLabel.slice(0, 1)}</span>
              ))}
            </div>
          </section>

          {/* Onboarding / status banners */}
          {isCleanSlate && (
            <section className="mt-4 rounded-lg border border-[#2A2029] bg-[#111622]/90 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-[#F1F5F9]">Zero forms. Just talk to Argon.</p>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Tell Argon about an exam, a rough day, or something you want built.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onStartLiveVoice}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#EF4444] px-3 py-2 text-[11px] font-medium text-white hover:bg-[#DC2626]"
                >
                  <Mic className="h-3.5 w-3.5" />
                  Start Voice
                </button>
              </div>
            </section>
          )}

          {(lastActionBanner || needsProactiveBalance) && (
            <section className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#2A2029] bg-[#111622]/90 px-4 py-3">
              <p className="min-w-0 flex-1 text-[11px] text-[#94A3B8]">
                {lastActionBanner ? (
                  <span className="font-medium text-[#F1F5F9]">{lastActionBanner}</span>
                ) : (
                  <>
                    <span className="font-semibold text-[#F1F5F9]">Schedule check:</span>{' '}
                    {metrics.overdueCount > 0
                      ? `${metrics.overdueCount} overdue ${metrics.overdueCount === 1 ? 'task needs' : 'tasks need'} placement`
                      : `${overloadedCount} heavy ${overloadedCount === 1 ? 'day' : 'days'} ahead`}
                    . Argon can shift open work into balanced slots.
                  </>
                )}
              </p>
              <div className="flex items-center gap-2">
                {lastActionBanner && (
                  <button
                    type="button"
                    onClick={onDismissBanner}
                    aria-label="Dismiss notice"
                    className="rounded p-1 text-[#64748B] hover:text-[#F1F5F9]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSmartPrioritize}
                  disabled={prioritizing}
                  className="inline-flex items-center gap-1 rounded-md border border-[#33262F] bg-[#161D2C] px-2.5 py-1.5 text-[11px] text-[#CBD5E1] disabled:opacity-50"
                >
                  <Sparkles className="h-3 w-3 text-[#F87171]" />
                  {prioritizing ? 'Working...' : 'Prioritize'}
                </button>
                <button
                  type="button"
                  onClick={onRebalanceWeek}
                  disabled={rebalancing}
                  className="inline-flex items-center gap-1 rounded-md bg-[#EF4444] px-2.5 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                >
                  <CalendarClock className="h-3 w-3" />
                  {rebalancing ? 'Working...' : 'Rebalance'}
                </button>
              </div>
            </section>
          )}

          {/* Bottom rail: 2x2 metric grid + wide sequence card */}
          <div className="mt-4 grid grid-cols-12 gap-3">
            <div className="col-span-12 grid grid-cols-2 gap-3 sm:col-span-5">
              <MetricCard label="Focus Score" value={`${metrics.averageGoalProgress}%`} trend="2.1%" />
              <MetricCard label="Due Today" value={metrics.dueTodayCount} />
              <MetricCard label="Open Workload" value={metrics.openCount} />
              <MetricCard
                label="Cleared This Week"
                value={metrics.completedThisWeekCount}
                trend="4.3%"
              />
            </div>

            {/* Wide card = reference's Load Sequence slot, with the focus queue in it */}
            <section className="col-span-12 rounded-lg border border-[#2A2029] bg-[#111622]/90 p-4 sm:col-span-7">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xs font-semibold text-[#F1F5F9]">Focus Sequence</h2>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="text-2xl font-semibold tabular-nums text-[#F1F5F9]">
                      {formatDuration(metrics.remainingMinutesToday)}
                    </span>
                    <span className="text-[11px] text-[#94A3B8]">planned focus</span>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-[#94A3B8]">
                    Last 24 hours · {metrics.completedThisWeekCount} resolved
                  </p>
                  <p className="mt-0.5 text-[11px] tabular-nums text-[#F87171]">
                    {metrics.overdueCount} needs placement
                  </p>
                </div>
              </div>

              {/* Timeline axis */}
              <div className="relative mt-4 h-12 border-t border-[#2A2029] pt-3">
                <div className="absolute left-[28%] top-0 h-full w-px bg-[#EF4444]/50" />
                <div className="absolute left-[28%] top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#EF4444]" />
                <div className="flex justify-between font-mono text-[9px] tabular-nums text-[#64748B]">
                  <span>14:16</span>
                  <span>14:32</span>
                  <span>14:52</span>
                  <span>14:40</span>
                </div>
              </div>

              {/* Focus queue preserved inside the sequence card */}
              {visibleQueueTasks.length > 0 && (
                <ul className="mt-2 space-y-1.5 border-t border-[#2A2029] pt-2.5">
                  {visibleQueueTasks.map((task) => {
                    const due = formatRelativeDue(task.dueDate, task.dueTime, todayKey);
                    const goal = task.goalId ? goalMap.get(task.goalId) : undefined;
                    return (
                      <li key={task.id} className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => onToggleTask(task)}
                          aria-label={`Mark "${task.title}" complete`}
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[#334155] bg-[#0D121C] text-transparent hover:border-[#F87171] focus-visible:outline-1 focus-visible:outline-[#EF4444]"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <span className="min-w-0 flex-1 truncate text-[#CBD5E1]">{task.title}</span>
                        <span className="shrink-0 text-[#64748B]">{task.course}</span>
                        <span
                          className={`shrink-0 tabular-nums ${
                            due.isOverdue ? 'text-rose-400' : due.isToday ? 'text-[#F87171]' : 'text-[#64748B]'
                          }`}
                        >
                          {due.label}
                        </span>
                        {goal && <span className="hidden truncate text-[#64748B] xl:inline">{goal.title}</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
              <button
                type="button"
                onClick={() => onNavigateToTasks()}
                className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#94A3B8] hover:text-[#F87171]"
              >
                View all work
                <ArrowRight className="h-3 w-3" />
              </button>
            </section>
          </div>
        </div>

        {/* Right rail — exactly four stacked panels */}
        <aside className="space-y-3 xl:col-span-3">
          {/* 1. Goal radar */}
          <section className="rounded-lg border border-[#2A2029] bg-[#111622]/90 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#F1F5F9]">Goal Radar</h2>
              <button
                type="button"
                onClick={onNavigateToGoals}
                aria-label="Open goals"
                className="rounded p-1 text-[#64748B] hover:text-[#F87171]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <ProgressGauge value={metrics.averageGoalProgress} />
              <div>
                <p className="text-[11px] text-[#94A3B8]">Active Threat Sources</p>
                <p className="text-xs font-medium text-[#CBD5E1]">
                  {goals.length} active {goals.length === 1 ? 'goal' : 'goals'}
                </p>
              </div>
            </div>
            <ul className="mt-2 space-y-2 border-t border-[#2A2029] pt-2.5">
              {goals.slice(0, 3).map((goal) => {
                const progress = computeGoalProgress(goal, tasks);
                return (
                  <li key={goal.id}>
                    <div className="flex justify-between gap-2 text-[10px]">
                      <span className="truncate text-[#CBD5E1]">{goal.title}</span>
                      <span className="tabular-nums text-[#F1F5F9]">{progress.percentComplete}%</span>
                    </div>
                    <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-[#1E2738]">
                      <div
                        className="h-full rounded-full bg-[#EF4444]"
                        style={{ width: `${progress.percentComplete}%` }}
                      />
                    </div>
                  </li>
                );
              })}
              {goals.length === 0 && (
                <li className="text-[10px] text-[#64748B]">Tell Argon what you are working toward.</li>
              )}
            </ul>
          </section>

          {/* 2. Workload trend */}
          <section className="rounded-lg border border-[#2A2029] bg-[#111622]/90 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#F1F5F9]">Agent Workload Trend</h2>
              <button
                type="button"
                onClick={onNavigateToCalendar}
                aria-label="Open timeline"
                className="rounded p-1 text-[#64748B] hover:text-[#F87171]"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-2 text-xl font-semibold tabular-nums text-[#F1F5F9]">
              {formatDuration(weeklyMinutes)}
            </p>
            <p className="text-[10px] text-[#94A3B8]">Scheduled focus · next 7 days</p>
            <div className="mt-3 flex h-16 items-end gap-1.5">
              {weeklyLoad.map((day) => {
                const heightPct =
                  day.totalMinutes === 0
                    ? 8
                    : Math.max(14, Math.round((day.totalMinutes / maxDayMinutes) * 100));
                return (
                  <div key={day.dateKey} className="flex h-full flex-1 items-end">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-t-[2px] ${
                        day.isToday ? 'bg-[#EF4444]' : 'bg-[#7F1D1D]/70'
                      }`}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-1 flex justify-between font-mono text-[9px] text-[#64748B]">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
            </div>
          </section>

          {/* 3. AI focus plan as a detection table */}
          <section className="rounded-lg border border-[#2A2029] bg-[#111622]/90 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#F1F5F9]">AI Focus Plan</h2>
              <button
                type="button"
                onClick={onGeneratePlan}
                disabled={planningLoading || sortedOpenTasks.length === 0}
                aria-label="Generate focus plan"
                className="rounded p-1 text-[#64748B] hover:text-[#F87171] disabled:opacity-40"
              >
                <RotateCw className={`h-3.5 w-3.5 ${planningLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-2">
              {[
                { label: 'High priority', value: sortedOpenTasks.filter((t) => t.priority === 'high').length },
                { label: 'Medium', value: sortedOpenTasks.filter((t) => t.priority === 'medium').length },
                { label: 'Blocks planned', value: aiPlan?.blocks.length ?? 0 },
                { label: 'Overdue', value: metrics.overdueCount },
              ].map((item) => (
                <div key={item.label} className="rounded border border-[#2A2029]/70 bg-[#0D121C] px-2 py-1.5">
                  <p className="text-[10px] text-[#94A3B8]">{item.label}</p>
                  <p className="text-sm font-semibold tabular-nums text-[#F1F5F9]">{item.value}</p>
                </div>
              ))}
            </div>

            {planError && (
              <p className="mt-2 text-[10px] text-rose-300">{planError}</p>
            )}
            {aiPlan && (
              <p className="mt-2 border-t border-[#2A2029] pt-2 text-[10px] leading-relaxed text-[#94A3B8]">
                {aiPlan.summary}
              </p>
            )}
            {!aiPlan && (
              <p className="mt-2 border-t border-[#2A2029] pt-2 text-[10px] text-[#64748B]">
                Ask Argon to sequence your work when you are ready.
              </p>
            )}
          </section>

          {/* 4. Memory confidence */}
          <section className="rounded-lg border border-[#2A2029] bg-[#111622]/90 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#F1F5F9]">
                <Brain className="h-3.5 w-3.5 text-[#F87171]" />
                Memory Confidence
              </h2>
              <button
                type="button"
                onClick={onNavigateToSettings}
                aria-label="Open memory box"
                className="rounded p-1 text-[#64748B] hover:text-[#F87171]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-3 space-y-2.5">
              {confidence.map((item) => (
                <div key={item.label}>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-[#CBD5E1]">{item.label}</span>
                    <span className="tabular-nums text-[#F1F5F9]">{item.value}%</span>
                  </div>
                  <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-[#1E2738]">
                    <div
                      className="h-full rounded-full bg-[#EF4444]"
                      style={{ width: `${item.value}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={onNavigateToSettings}
              className="mt-3 inline-flex items-center gap-1 text-[10px] text-[#94A3B8] hover:text-[#F87171]"
            >
              Open Memory Box ({memories.length})
              <ArrowRight className="h-3 w-3" />
            </button>
          </section>

        </aside>
      </div>
    </div>
  );
}
