import React from 'react';
import { CalendarClock, Check, Sparkles } from 'lucide-react';
import type { Task } from '../types/argon';
import {
  computeCalendarTimeline,
  formatDuration,
  formatTime24To12,
} from '../utils/taskLogic';

interface CalendarViewProps {
  tasks: Task[];
  todayKey: string;
  rebalancing: boolean;
  prioritizing: boolean;
  onToggleTask: (task: Task) => Promise<void>;
  onRebalanceWeek: () => Promise<void>;
  onSmartPrioritize: () => Promise<void>;
}

export function CalendarView({
  tasks,
  todayKey,
  rebalancing,
  prioritizing,
  onToggleTask,
  onRebalanceWeek,
  onSmartPrioritize,
}: CalendarViewProps) {
  const timeline = computeCalendarTimeline(tasks, todayKey);
  const needsAttentionCount = timeline.overdue.length + timeline.unscheduled.length;

  return (
    <div className="space-y-6">
      {/* Calendar Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#2A2029] bg-[#111622] px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            7-Day Schedule & Timeline
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Chronological view of deadlines and study slots. Ask Argon by voice to reschedule any item.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onSmartPrioritize}
            disabled={prioritizing || tasks.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#33262F] bg-[#161D2C] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#1C2538] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#F87171]" />
            {prioritizing ? 'Prioritizing...' : 'Smart Prioritize'}
          </button>
          <button
            type="button"
            onClick={onRebalanceWeek}
            disabled={rebalancing || tasks.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#DC2626] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <CalendarClock className="h-3.5 w-3.5" />
            {rebalancing ? 'Rebalancing...' : 'Rebalance Week'}
          </button>
        </div>
      </div>

      {/* Overdue & Unscheduled Tray */}
      {needsAttentionCount > 0 && (
        <section
          aria-label="Overdue and unscheduled tasks"
          className="rounded-xl border border-[#2A2029] bg-[#111622]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A2029] px-6 py-3.5">
            <div>
              <h3 className="text-sm font-semibold text-[#F1F5F9]">
                Needs Placement ({needsAttentionCount})
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Overdue or anytime items — say &ldquo;Move this to Friday&rdquo; to Argon or click Rebalance Week
              </p>
            </div>
          </div>
          <ul className="divide-y divide-[#2A2029]">
            {[...timeline.overdue, ...timeline.unscheduled].map((task) => {
              const isOverdue = task.dueDate !== null && task.dueDate < todayKey;
              return (
                <li
                  key={task.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-6 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#F1F5F9]">
                      {task.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[#94A3B8]">
                      {task.course} ·{' '}
                      <span className={isOverdue ? 'font-medium text-rose-400' : ''}>
                        {isOverdue ? `Overdue (${task.dueDate})` : 'Anytime'}
                      </span>{' '}
                      · <span className="tabular-nums">{formatDuration(task.estimatedMinutes)}</span>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 7-Day Weekly Columns */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-7">
        {timeline.days.map((day) => (
          <section
            key={day.dateKey}
            aria-label={`${day.dayLabel} ${day.dateLabel}`}
            className={`flex min-h-[280px] flex-col rounded-xl border bg-[#111622] ${
              day.isToday ? 'border-[#EF4444]/60' : 'border-[#2A2029]'
            }`}
          >
            <div className="border-b border-[#2A2029] px-4 py-3">
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`text-sm font-semibold ${
                    day.isToday ? 'text-[#F87171]' : 'text-[#F1F5F9]'
                  }`}
                >
                  {day.dayLabel}
                </span>
                <span className="text-xs tabular-nums text-[#94A3B8]">
                  {day.dateLabel}
                </span>
              </div>
              <p className="mt-1 text-xs tabular-nums text-[#64748B]">
                {day.openTasks.length} open · {formatDuration(day.totalMinutes)}
                {day.isOverloaded ? ' · Heavy' : ''}
              </p>
            </div>

            <div className="flex-1 divide-y divide-[#2A2029]">
              {day.openTasks.length === 0 && day.completedTasks.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#64748B]">
                  Open slot
                </div>
              ) : (
                <>
                  {day.openTasks.map((task) => {
                    const timeStr = formatTime24To12(task.dueTime);
                    return (
                      <div key={task.id} className="px-3.5 py-3 transition-colors hover:bg-[#161D2C]">
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            onClick={() => onToggleTask(task)}
                            aria-label={`Mark "${task.title}" complete`}
                            className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[#334155] bg-[#0D121C] text-transparent hover:border-[#F87171]"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-medium tabular-nums text-[#F87171]">
                              {timeStr ?? 'Flexible'} · {formatDuration(task.estimatedMinutes)}
                            </p>
                            <p className="mt-0.5 text-xs font-medium leading-snug text-[#F1F5F9]">
                              {task.title}
                            </p>
                            <p className="mt-1 text-[11px] text-[#94A3B8]">
                              {task.course}
                              {task.priority === 'high' ? ' · High' : ''}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {day.completedTasks.map((task) => (
                    <div key={task.id} className="bg-[#0D121C]/60 px-3.5 py-2.5">
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleTask(task)}
                          aria-label={`Mark "${task.title}" incomplete`}
                          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[#EF4444] bg-[#EF4444] text-white"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <p className="text-xs text-[#64748B] line-through">
                          {task.title}
                        </p>
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
