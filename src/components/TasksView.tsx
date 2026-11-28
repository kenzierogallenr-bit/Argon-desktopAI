import React from 'react';
import { Check, Mic, Trash2 } from 'lucide-react';
import type { Goal, Task, TaskFilterOptions } from '../types/argon';
import {
  filterAndSortTasks,
  formatDuration,
  formatRelativeDue,
} from '../utils/taskLogic';

interface TasksViewProps {
  tasks: Task[];
  goals: Goal[];
  courses: string[];
  todayKey: string;
  filter: TaskFilterOptions;
  onFilterChange: (next: TaskFilterOptions) => void;
  onToggleTask: (task: Task) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onSpeakToArgon: () => void;
}

export function TasksView({
  tasks,
  goals,
  courses,
  todayKey,
  filter,
  onFilterChange,
  onToggleTask,
  onDeleteTask,
  onSpeakToArgon,
}: TasksViewProps) {
  const filteredTasks = filterAndSortTasks(tasks, filter, todayKey);
  const goalMap = new Map(goals.map((g) => [g.id, g]));

  function clearFilters() {
    onFilterChange({
      search: '',
      status: 'active',
      course: 'all',
      goalId: 'all',
      dueBucket: 'all',
    });
  }

  const hasCustomFilters =
    filter.status !== 'active' ||
    filter.course !== 'all' ||
    filter.goalId !== 'all' ||
    filter.dueBucket !== 'all';

  return (
    <div className="space-y-5">
      {/* Filter Toolbar (Voice-Only Task List — Zero Text Inputs) */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#2A2029] bg-[#111622] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Task status filter"
            className="flex items-center gap-1 rounded-lg border border-[#2A2029] bg-[#0D121C] p-1"
          >
            {(
              [
                { key: 'active', label: 'Active' },
                { key: 'all', label: 'All' },
                { key: 'done', label: 'Completed' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => onFilterChange({ ...filter, status: opt.key })}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter.status === opt.key
                    ? 'bg-[#1C2538] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-[#64748B]">
            Add, edit, or reschedule items by speaking to Argon.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by course"
            value={filter.course}
            onChange={(e) => onFilterChange({ ...filter, course: e.target.value })}
            className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs font-medium text-[#E2E8F0]"
          >
            <option value="all">All Courses</option>
            {courses.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by goal"
            value={filter.goalId}
            onChange={(e) => onFilterChange({ ...filter, goalId: e.target.value })}
            className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs font-medium text-[#E2E8F0]"
          >
            <option value="all">All Goals</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
            <option value="none">Unlinked Tasks</option>
          </select>

          <select
            aria-label="Filter by due window"
            value={filter.dueBucket}
            onChange={(e) =>
              onFilterChange({
                ...filter,
                dueBucket: e.target.value as TaskFilterOptions['dueBucket'],
              })
            }
            className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs font-medium text-[#E2E8F0]"
          >
            <option value="all">All Dates</option>
            <option value="today">Due Today</option>
            <option value="upcoming">Upcoming</option>
            <option value="overdue">Overdue</option>
          </select>

          {hasCustomFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-medium text-[#F87171] hover:underline whitespace-nowrap shrink-0"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Unified Task Table Container */}
      <div className="overflow-hidden rounded-xl border border-[#2A2029] bg-[#111622]">
        {filteredTasks.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-[#F1F5F9]">
              No matching tasks found
            </p>
            <p className="mt-1 text-xs text-[#94A3B8]">
              {hasCustomFilters
                ? 'Try adjusting or resetting your active filters.'
                : 'Speak to Argon to log assignments, upcoming tests, or study sessions.'}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              {hasCustomFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-lg border border-[#33262F] bg-[#161D2C] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#1C2538]"
                >
                  Clear Filters
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onSpeakToArgon}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626]"
                >
                  <Mic className="h-3.5 w-3.5" />
                  Speak to Argon
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#2A2029] bg-[#0D121C] text-xs font-medium text-[#94A3B8]">
                  <th className="w-12 py-2.5 pl-6 pr-2">Done</th>
                  <th className="py-2.5 pr-4">Task & Course</th>
                  <th className="hidden py-2.5 pr-4 md:table-cell">Goal</th>
                  <th className="py-2.5 pr-4">Due</th>
                  <th className="hidden py-2.5 pr-4 text-right sm:table-cell">Time</th>
                  <th className="hidden py-2.5 pr-4 sm:table-cell">Priority</th>
                  <th className="py-2.5 pl-2 pr-6 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2029]">
                {filteredTasks.map((task) => {
                  const isDone = task.status === 'done';
                  const due = formatRelativeDue(task.dueDate, task.dueTime, todayKey);
                  const goal = task.goalId ? goalMap.get(task.goalId) : undefined;

                  return (
                    <tr
                      key={task.id}
                      className="transition-colors hover:bg-[#161D2C]"
                    >
                      <td className="py-3 pl-6 pr-2 align-top">
                        <button
                          type="button"
                          onClick={() => onToggleTask(task)}
                          aria-label={
                            isDone
                              ? `Mark "${task.title}" incomplete`
                              : `Mark "${task.title}" complete`
                          }
                          className={`mt-0.5 flex h-5 w-5 items-center justify-center rounded border transition-colors focus-visible:outline-2 focus-visible:outline-[#EF4444] ${
                            isDone
                              ? 'border-[#EF4444] bg-[#EF4444] text-white'
                              : 'border-[#334155] bg-[#0D121C] text-transparent hover:border-[#F87171]'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </td>

                      <td className="py-3 pr-4 align-top">
                        <p
                          className={`text-sm font-medium ${
                            isDone ? 'text-[#64748B] line-through' : 'text-[#F1F5F9]'
                          }`}
                        >
                          {task.title}
                        </p>
                        <p className="mt-0.5 text-xs text-[#94A3B8]">
                          {task.course}
                          {task.source === 'voice'
                            ? ' · Captured via voice'
                            : task.source === 'device'
                              ? ' · Captured via device'
                              : ''}
                        </p>
                      </td>

                      <td className="hidden py-3 pr-4 align-top text-xs text-[#94A3B8] md:table-cell">
                        {goal ? goal.title : '—'}
                      </td>

                      <td
                        className={`py-3 pr-4 align-top text-xs tabular-nums whitespace-nowrap ${
                          isDone
                            ? 'text-[#64748B]'
                            : due.isOverdue
                              ? 'font-medium text-rose-400'
                              : due.isToday
                                ? 'font-medium text-[#F87171]'
                                : 'text-[#94A3B8]'
                        }`}
                      >
                        {due.label}
                      </td>

                      <td className="hidden py-3 pr-4 align-top text-right text-xs tabular-nums text-[#94A3B8] whitespace-nowrap sm:table-cell">
                        {formatDuration(task.estimatedMinutes)}
                      </td>

                      <td className="hidden py-3 pr-4 align-top text-xs whitespace-nowrap sm:table-cell">
                        <span
                          className={
                            isDone
                              ? 'text-[#64748B]'
                              : task.priority === 'high'
                                ? 'font-medium text-amber-400'
                                : 'text-[#94A3B8]'
                          }
                        >
                          {task.priority === 'high'
                            ? 'High'
                            : task.priority === 'medium'
                              ? 'Medium'
                              : 'Low'}
                        </span>
                      </td>

                      <td className="py-2.5 pl-2 pr-6 text-right align-top">
                        <button
                          type="button"
                          onClick={() => onDeleteTask(task.id)}
                          aria-label={`Delete "${task.title}"`}
                          className="rounded-md p-1.5 text-[#94A3B8] transition-colors hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
