import type { ArgonState, StudentProfile } from '../types/argon';
import { computeProactiveInsights, getLocalDateKey } from '../utils/taskLogic';

export function createEmptyProfile(): StudentProfile {
  return {
    name: null,
    schoolSystem: null,
    gradeOrYear: null,
    deviceSetup: null,
    studyPreferences: null,
  };
}

export function createSeedState(
  todayKey: string = getLocalDateKey(),
  userId: string = 'user-default',
  userName: string = 'Student',
): ArgonState {
  const createdAt = new Date().toISOString();
  const dailyBrief = computeProactiveInsights([], [], todayKey);

  return {
    activeUserId: userId,
    activeUserName: userName,
    users: [{ id: userId, name: userName, createdAt }],
    profile: createEmptyProfile(),
    memories: [],
    tasks: [],
    goals: [],
    captures: [],
    deviceToken: 'arg_dev_local_9f4b2c',
    aiPlan: null,
    voicePreference: 'Fenrir',
    conversations: [],
    undoSnapshots: [],
    dailyBrief,
    workflows: [],
    agentRuns: [],
    connectors: [],
  };
}
