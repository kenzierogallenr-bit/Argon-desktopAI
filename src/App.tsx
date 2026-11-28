import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  CalendarDays,
  CheckSquare,
  Cpu,
  Menu,
  Mic,
  MicOff,
  SlidersHorizontal,
  Target,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  deleteTask,
  fetchState,
  generateAiPlan,
  rebalanceScheduleApi,
  smartPrioritizeApi,
  updateTask,
} from './api/client';
import { AgentsView } from './components/AgentsView';
import { CalendarView } from './components/CalendarView';
import { GoalsView } from './components/GoalsView';
import { useLiveVoice } from './hooks/useLiveVoice';
import { OverviewView } from './components/OverviewView';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import type { ArgonState, Task, TaskFilterOptions } from './types/argon';
import { getLocalDateKey } from './utils/taskLogic';

type NavSection = 'overview' | 'calendar' | 'tasks' | 'goals' | 'agents' | 'settings';

const NAV_ITEMS: {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'overview', label: 'Argon Core', icon: Cpu },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'goals', label: 'Goals', icon: Target },
  { id: 'agents', label: 'Agents & Workflows', icon: Bot },
  { id: 'settings', label: 'Settings & Memory', icon: SlidersHorizontal },
];

export default function App() {
  const [state, setState] = useState<ArgonState | null>(null);
  const voice = useLiveVoice({ onStateSync: setState });
  const agentRunning = state?.agentRuns.some((run) => run.status === 'running') ?? false;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [taskFilter, setTaskFilter] = useState<TaskFilterOptions>({
    search: '',
    status: 'active',
    course: 'all',
    goalId: 'all',
    dueBucket: 'all',
  });

  const [planningLoading, setPlanningLoading] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [rebalancing, setRebalancing] = useState(false);
  const [prioritizing, setPrioritizing] = useState(false);
  const [lastActionBanner, setLastActionBanner] = useState<string | null>(null);
  const [toggleVoiceSignal, setToggleVoiceSignal] = useState(0);

  const todayKey = useMemo(() => getLocalDateKey(), []);
  const formattedToday = useMemo(() => {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });
  }, []);

  useEffect(() => {
    let mounted = true;
    fetchState()
      .then((initial) => {
        if (!mounted) return;
        setState(initial);
        setLoading(false);
      })
      .catch((err) => {
        if (!mounted) return;
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load Argon workspace.',
        );
        setLoading(false);
      });

    const events = new EventSource('/api/events');
    events.addEventListener('state', (ev) => {
      try {
        const nextState = JSON.parse((ev as MessageEvent).data) as ArgonState;
        if (mounted) {
          setState(nextState);
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });

    return () => {
      mounted = false;
      events.close();
    };
  }, []);

  useEffect(() => {
    function handleShortcut(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key.toLowerCase() === 'v') {
        e.preventDefault();
        setToggleVoiceSignal((c) => c + 1);
      }
    }

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const courses = useMemo(() => {
    if (!state) return [];
    const unique = new Set(state.tasks.map((t) => t.course).filter(Boolean));
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [state]);

  const openTaskCount = useMemo(() => {
    if (!state) return 0;
    return state.tasks.filter((t) => t.status !== 'done').length;
  }, [state]);

  function triggerVoiceFromAnywhere() {
    setMobileNavOpen(false);
    setToggleVoiceSignal((c) => c + 1);
  }

  async function handleToggleTask(task: Task) {
    setActionError(null);
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    try {
      const res = await updateTask(task.id, { status: nextStatus });
      setState(res.state);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update task.');
    }
  }

  async function handleDeleteTask(id: string) {
    setActionError(null);
    try {
      const res = await deleteTask(id);
      setState(res.state);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete task.');
    }
  }

  async function handleGeneratePlan() {
    setPlanningLoading(true);
    setPlanError(null);
    try {
      const res = await generateAiPlan();
      setState(res.state);
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : 'Unable to generate focus plan.',
      );
    } finally {
      setPlanningLoading(false);
    }
  }

  async function handleRebalanceWeek() {
    setRebalancing(true);
    setActionError(null);
    try {
      const res = await rebalanceScheduleApi();
      setState(res.state);
      setLastActionBanner(
        res.moves.length === 0
          ? 'Your week is already balanced across available slots.'
          : `Rescheduled ${res.moves.length} ${res.moves.length === 1 ? 'task' : 'tasks'} into balanced afternoon slots.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to rebalance week.');
    } finally {
      setRebalancing(false);
    }
  }

  async function handleSmartPrioritize() {
    setPrioritizing(true);
    setActionError(null);
    try {
      const res = await smartPrioritizeApi();
      setState(res.state);
      setLastActionBanner(
        res.changedCount === 0
          ? 'All task priorities already match upcoming deadlines.'
          : `Updated priority levels on ${res.changedCount} ${res.changedCount === 1 ? 'task' : 'tasks'} based on urgency.`,
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to prioritize tasks.',
      );
    } finally {
      setPrioritizing(false);
    }
  }

  function navigateToTasks(opts?: {
    goalId?: string;
    dueBucket?: 'all' | 'today' | 'upcoming' | 'overdue';
  }) {
    setTaskFilter({
      search: '',
      status: 'active',
      course: 'all',
      goalId: opts?.goalId ?? 'all',
      dueBucket: opts?.dueBucket ?? 'all',
    });
    setActiveNav('tasks');
    setMobileNavOpen(false);
  }

  const pageTitle =
    activeNav === 'overview'
      ? 'Argon Core'
      : activeNav === 'calendar'
        ? 'Calendar & Timeline'
        : activeNav === 'tasks'
          ? 'Tasks'
          : activeNav === 'goals'
            ? 'Goals'
            : activeNav === 'agents'
              ? 'Agents & Workflows'
              : 'Settings & Memory';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0D121C] px-2.5 py-5">
      <div>
        {/* Bright 2x2 grid mark, like the reference sidebar logo */}
        <div className="flex items-center justify-between px-1 pb-7">
          <button
            type="button"
            onClick={() => {
              setActiveNav('overview');
              setMobileNavOpen(false);
            }}
            aria-label="Argon home"
            title="Argon"
            className="grid grid-cols-2 gap-[3px] rounded-md p-1"
          >
            {[0, 1, 2, 3].map((cell) => (
              <span
                key={cell}
                className="h-[7px] w-[7px] rounded-[1.5px] bg-[#EF4444] shadow-[0_0_8px_rgba(239,68,68,0.55)]"
              />
            ))}
          </button>
          <span className="font-display text-base font-bold tracking-tight text-[#F1F5F9] lg:hidden">
            Argon
          </span>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-lg p-1 text-[#94A3B8] hover:bg-[#161D2C] hover:text-[#F1F5F9] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Icon-only nav on desktop, labeled on the mobile drawer */}
        <nav aria-label="Primary workspace navigation" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveNav(item.id);
                  setMobileNavOpen(false);
                }}
                aria-label={item.label}
                title={item.label}
                aria-current={isActive ? 'page' : undefined}
                className={`flex w-full items-center justify-center gap-2.5 rounded-lg px-2 py-2.5 text-sm font-medium transition-colors lg:justify-center ${
                  isActive
                    ? 'bg-[#3A1D24] text-[#F87171]'
                    : 'text-[#64748B] hover:bg-[#161D2C] hover:text-[#F1F5F9]'
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span className="lg:hidden">{item.label}</span>
                {item.id === 'tasks' && openTaskCount > 0 && (
                  <span className="hidden text-xs tabular-nums text-[#64748B] lg:inline">
                    {openTaskCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom utility cluster */}
      <div className="space-y-1 border-t border-[#2A2029] pt-4">
        <button
          type="button"
          onClick={triggerVoiceFromAnywhere}
          aria-label="Toggle voice"
          title="Toggle voice (V)"
          className="flex w-full items-center justify-center rounded-lg px-2 py-2.5 text-[#64748B] transition-colors hover:bg-[#161D2C] hover:text-[#F87171]"
        >
          <Mic className="h-[18px] w-[18px]" />
          <span className="ml-2 lg:hidden">Voice</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveNav('settings');
            setMobileNavOpen(false);
          }}
          aria-label="Settings and memory"
          title="Settings & Memory"
          className="flex w-full items-center justify-center rounded-lg px-2 py-2.5 text-[#64748B] transition-colors hover:bg-[#161D2C] hover:text-[#F87171]"
        >
          <SlidersHorizontal className="h-[18px] w-[18px]" />
          <span className="ml-2 lg:hidden">Settings</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="relative min-h-screen bg-[radial-gradient(circle_at_18%_0%,#152e38_0%,#0b1118_42%,#05080c_100%)] p-3 text-[#F1F5F9] sm:p-6">
      <span className="absolute right-6 top-1 text-[11px] font-medium tracking-wide text-white/75 sm:right-8 sm:top-2">
        Argon Workspace
      </span>
      <span className="absolute bottom-1 left-5 text-[11px] font-medium tracking-wide text-white/75 sm:bottom-2 sm:left-8">
        ARGON
      </span>

      <div className="mx-auto flex min-h-[calc(100vh-24px)] max-w-[1680px] overflow-hidden rounded-2xl border border-[#2A2029] bg-[#090C12] shadow-[0_30px_80px_rgba(0,0,0,0.55)] sm:min-h-[calc(100vh-48px)]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-[64px] shrink-0 border-r border-[#2A2029] bg-[#0D121C] lg:block">
        <div className="sticky top-0 h-screen overflow-y-auto">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-[260px] border-r border-[#2A2029] bg-[#0D121C] lg:hidden">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Workspace Bar */}
        <header className={`${activeNav === 'overview' ? 'lg:hidden ' : ''}sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-[#2A2029] bg-[#090C12]/90 px-4 backdrop-blur-md sm:px-8`}>
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-[#94A3B8] hover:bg-[#161D2C] hover:text-[#F1F5F9] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-baseline gap-3 min-w-0">
              <h1 className="truncate text-lg font-semibold text-[#F1F5F9]">
                {pageTitle}
              </h1>
              <span className="hidden text-xs tabular-nums text-[#64748B] sm:inline whitespace-nowrap">
                {formattedToday}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 sm:gap-2.5">
            {state && (
              <button
                type="button"
                onClick={() => {
                  setActiveNav('settings');
                  setMobileNavOpen(false);
                }}
                aria-label="Switch local user or configure memory"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#33262F] bg-[#111622] px-2.5 py-2 text-xs font-medium text-[#CBD5E1] transition-colors hover:bg-[#161D2C] whitespace-nowrap shrink-0 sm:px-3"
              >
                <User className="h-3.5 w-3.5 text-[#94A3B8]" />
                <span className="max-w-[96px] truncate">{state.activeUserName}</span>
              </button>
            )}

            {voice.isLiveActive ? (
              <div className="flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-1.5 py-1 shrink-0">
                <span className="hidden px-1 font-mono text-[10px] uppercase tracking-wider text-rose-300 md:inline">
                  {voice.isMuted ? 'Muted' : voice.liveState}
                </span>
                <button
                  type="button"
                  onClick={voice.toggleMute}
                  aria-label={voice.isMuted ? 'Unmute Argon' : 'Mute Argon'}
                  className="rounded-md p-1.5 text-rose-200 hover:bg-rose-500/20"
                >
                  {voice.isMuted ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={voice.stopSession}
                  aria-label="End voice session"
                  className="rounded-md p-1.5 text-rose-200 hover:bg-rose-500/20"
                >
                  <MicOff className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={triggerVoiceFromAnywhere}
                aria-label="Speak to Argon"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#DC2626] whitespace-nowrap shrink-0 sm:px-4"
              >
                <Mic className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Speak to Argon</span>
                <span className="sm:hidden">Speak</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport Content */}
        <main className="mx-auto w-full max-w-[1680px] flex-1 p-4 sm:p-6">
          {actionError && (
            <div className="mb-5 flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                aria-label="Dismiss error"
                className="rounded p-1 hover:bg-rose-500/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-6" aria-busy="true" aria-label="Loading workspace">
              <div className="h-64 animate-pulse rounded-2xl border border-[#2A2029] bg-[#111622]" />
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="h-72 animate-pulse rounded-xl border border-[#2A2029] bg-[#111622] lg:col-span-7" />
                <div className="h-72 animate-pulse rounded-xl border border-[#2A2029] bg-[#111622] lg:col-span-5" />
              </div>
            </div>
          ) : loadError || !state ? (
            <div className="rounded-xl border border-rose-500/30 bg-[#111622] p-8 text-center">
              <p className="text-sm font-medium text-rose-300">
                {loadError || 'Unable to load Argon state.'}
              </p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-4 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626]"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              <div className={activeNav === 'overview' ? undefined : 'hidden'}>
                <OverviewView
                  activeUserName={state.activeUserName}
                  profile={state.profile}
                  memories={state.memories}
                  tasks={state.tasks}
                  goals={state.goals}
                  aiPlan={state.aiPlan}
                  dailyBrief={state.dailyBrief}
                  conversations={state.conversations}
                  todayKey={todayKey}
                  planningLoading={planningLoading}
                  planError={planError}
                  rebalancing={rebalancing}
                  prioritizing={prioritizing}
                  lastActionBanner={lastActionBanner}
                  toggleVoiceSignal={toggleVoiceSignal}
                  onStateUpdate={setState}
                  onToggleTask={handleToggleTask}
                  onGeneratePlan={handleGeneratePlan}
                  onRebalanceWeek={handleRebalanceWeek}
                  onSmartPrioritize={handleSmartPrioritize}
                  onDismissBanner={() => setLastActionBanner(null)}
                  onNavigateToTasks={navigateToTasks}
                  onNavigateToCalendar={() => setActiveNav('calendar')}
                  onNavigateToGoals={() => setActiveNav('goals')}
                  onNavigateToSettings={() => setActiveNav('settings')}
                  onStartLiveVoice={triggerVoiceFromAnywhere}
                  voice={voice}
                  agentRunning={agentRunning}
                />
              </div>

              {activeNav === 'calendar' && (
                <CalendarView
                  tasks={state.tasks}
                  todayKey={todayKey}
                  rebalancing={rebalancing}
                  prioritizing={prioritizing}
                  onToggleTask={handleToggleTask}
                  onRebalanceWeek={handleRebalanceWeek}
                  onSmartPrioritize={handleSmartPrioritize}
                />
              )}

              {activeNav === 'tasks' && (
                <TasksView
                  tasks={state.tasks}
                  goals={state.goals}
                  courses={courses}
                  todayKey={todayKey}
                  filter={taskFilter}
                  onFilterChange={setTaskFilter}
                  onToggleTask={handleToggleTask}
                  onDeleteTask={handleDeleteTask}
                  onSpeakToArgon={triggerVoiceFromAnywhere}
                />
              )}

              {activeNav === 'goals' && (
                <GoalsView
                  goals={state.goals}
                  tasks={state.tasks}
                  onViewGoalTasks={(goalId) => navigateToTasks({ goalId })}
                  onSpeakToArgon={triggerVoiceFromAnywhere}
                />
              )}

              {activeNav === 'agents' && (
                <AgentsView
                  state={state}
                  onStateUpdate={setState}
                  onSpeakToArgon={triggerVoiceFromAnywhere}
                />
              )}

              {activeNav === 'settings' && (
                <SettingsView state={state} onStateUpdate={setState} />
              )}
            </>
          )}
        </main>
      </div>
      </div>
    </div>
  );
}
