import React from 'react';
import { ArrowRight, Mic } from 'lucide-react';
import type { Goal, Task } from '../types/argon';
import {
  computeGoalProgress,
  formatDuration,
  formatShortDate,
} from '../utils/taskLogic';

interface GoalsViewProps {
  goals: Goal[];
  tasks: Task[];
  onViewGoalTasks: (goalId: string) => void;
  onSpeakToArgon: () => void;
}

export function GoalsView({
  goals,
  tasks,
  onViewGoalTasks,
  onSpeakToArgon,
}: GoalsViewProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#2A2029] bg-[#111622] px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            Semester & Personal Goals
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Tell Argon what outcomes you are targeting so daily study tasks link cleanly to your goals.
          </p>
        </div>
        <button
          type="button"
          onClick={onSpeakToArgon}
          className="inline-flex items-center gap-2 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#DC2626] whitespace-nowrap shrink-0"
        >
          <Mic className="h-3.5 w-3.5" />
          Speak to Argon
        </button>
      </div>

      {goals.length === 0 ? (
        <div className="rounded-xl border border-[#2A2029] bg-[#111622] px-6 py-14 text-center">
          <p className="text-sm font-medium text-[#F1F5F9]">No goals defined yet</p>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Say something like &ldquo;Set a goal to ace Linear Algebra this semester&rdquo; to Argon.
          </p>
          <button
            type="button"
            onClick={onSpeakToArgon}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626]"
          >
            <Mic className="h-3.5 w-3.5" />
            Tell Argon a Goal
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {goals.map((goal) => {
            const progress = computeGoalProgress(goal, tasks);
            const openLinked = tasks
              .filter((t) => t.goalId === goal.id && t.status !== 'done')
              .slice(0, 3);

            return (
              <article
                key={goal.id}
                className="flex flex-col justify-between rounded-xl border border-[#2A2029] bg-[#111622] p-6"
              >
                <div>
                  <div>
                    <p className="text-xs font-medium text-[#94A3B8]">
                      {goal.area}
                      {goal.targetDate
                        ? ` · Target ${formatShortDate(goal.targetDate)}`
                        : ''}
                    </p>
                    <h3 className="mt-1 text-base font-semibold text-[#F1F5F9]">
                      {goal.title}
                    </h3>
                  </div>

                  {goal.description && (
                    <p className="mt-2.5 text-sm leading-relaxed text-[#CBD5E1]">
                      {goal.description}
                    </p>
                  )}

                  <div className="mt-5">
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="tabular-nums text-[#94A3B8]">
                        {progress.completedTasks} of {progress.totalTasks} tasks complete
                      </span>
                      <span className="font-semibold tabular-nums text-[#F1F5F9]">
                        {progress.percentComplete}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#1E2738]">
                      <div
                        className="h-full rounded-full bg-[#EF4444] transition-all"
                        style={{ width: `${progress.percentComplete}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-xs tabular-nums text-[#64748B]">
                      {formatDuration(progress.remainingMinutes)} of remaining work
                    </p>
                  </div>

                  {openLinked.length > 0 && (
                    <div className="mt-5 border-t border-[#2A2029] pt-3.5">
                      <p className="text-xs font-medium text-[#94A3B8]">Next steps</p>
                      <ul className="mt-2 space-y-1.5">
                        {openLinked.map((task) => (
                          <li key={task.id} className="truncate text-xs text-[#CBD5E1]">
                            {task.course} — {task.title}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="mt-6 flex items-center justify-end border-t border-[#2A2029] pt-4">
                  <button
                    type="button"
                    onClick={() => onViewGoalTasks(goal.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] whitespace-nowrap shrink-0"
                  >
                    View Linked Tasks
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
