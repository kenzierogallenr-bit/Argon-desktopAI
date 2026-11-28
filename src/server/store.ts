import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createEmptyProfile, createSeedState } from '../data/seedData';
import type {
  ArgonState,
  LocalUserSummary,
  MemoryFact,
  StudentProfile,
  UndoSnapshot,
} from '../types/argon';
import { computeProactiveInsights, getLocalDateKey } from '../utils/taskLogic';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'argon-db.json');

type UserWorkspaceData = Omit<ArgonState, 'activeUserId' | 'activeUserName' | 'users'>;

interface StoredUserRecord {
  id: string;
  name: string;
  createdAt: string;
  workspace: UserWorkspaceData;
}

interface MultiUserDatabase {
  activeUserId: string;
  users: Record<string, StoredUserRecord>;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function normalizeWorkspace(
  raw: Partial<UserWorkspaceData> | undefined,
  todayKey: string,
): UserWorkspaceData {
  const base = createSeedState(todayKey);
  const tasks = Array.isArray(raw?.tasks) ? raw.tasks : [];
  const goals = Array.isArray(raw?.goals) ? raw.goals : [];
  const profile: StudentProfile = {
    ...createEmptyProfile(),
    ...(raw?.profile ?? {}),
  };

  return {
    profile,
    memories: Array.isArray(raw?.memories) ? raw.memories : [],
    tasks,
    goals,
    captures: Array.isArray(raw?.captures) ? raw.captures : [],
    deviceToken:
      typeof raw?.deviceToken === 'string' && raw.deviceToken.trim()
        ? raw.deviceToken
        : base.deviceToken,
    aiPlan: raw?.aiPlan ?? null,
    voicePreference: 'Fenrir',
    conversations: Array.isArray(raw?.conversations) ? raw.conversations : [],
    undoSnapshots: Array.isArray(raw?.undoSnapshots) ? raw.undoSnapshots : [],
    dailyBrief:
      raw?.dailyBrief ?? computeProactiveInsights(tasks, goals, todayKey),
    workflows: Array.isArray(raw?.workflows) ? raw.workflows : [],
    agentRuns: Array.isArray(raw?.agentRuns)
      ? raw.agentRuns.map((run) => {
          if (run.status !== 'running') return run;
          const ageMs = Date.now() - new Date(run.createdAt).getTime();
          if (!Number.isFinite(ageMs) || ageMs < 10 * 60 * 1000) return run;
          return {
            ...run,
            status: 'error' as const,
            errorMessage: 'Run interrupted by a server restart.',
            completedAt: new Date().toISOString(),
          };
        })
      : [],
    connectors: Array.isArray(raw?.connectors) ? raw.connectors : [],
  };
}

function loadDatabase(): MultiUserDatabase {
  ensureDataDir();
  const todayKey = getLocalDateKey();

  if (!fs.existsSync(DB_FILE)) {
    const seed = createSeedState(todayKey);
    const { activeUserId, activeUserName, users, ...workspace } = seed;
    const db: MultiUserDatabase = {
      activeUserId,
      users: {
        [activeUserId]: {
          id: activeUserId,
          name: activeUserName,
          createdAt: users[0].createdAt,
          workspace,
        },
      },
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf-8');
    return db;
  }

  try {
    const rawText = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(rawText) as Record<string, unknown>;

    // Migrate legacy single-user format cleanly
    if (!parsed.users || typeof parsed.users !== 'object' || Array.isArray(parsed.users)) {
      const workspace = normalizeWorkspace(parsed as Partial<UserWorkspaceData>, todayKey);
      const createdAt = new Date().toISOString();
      const db: MultiUserDatabase = {
        activeUserId: 'user-default',
        users: {
          'user-default': {
            id: 'user-default',
            name: workspace.profile.name || 'Student',
            createdAt,
            workspace,
          },
        },
      };
      fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf-8');
      return db;
    }

    const rawUsers = parsed.users as Record<string, Partial<StoredUserRecord>>;
    const normalizedUsers: Record<string, StoredUserRecord> = {};
    for (const [uid, rec] of Object.entries(rawUsers)) {
      if (!rec || typeof rec !== 'object') continue;
      normalizedUsers[uid] = {
        id: rec.id || uid,
        name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : 'Student',
        createdAt: rec.createdAt || new Date().toISOString(),
        workspace: normalizeWorkspace(rec.workspace, todayKey),
      };
    }

    const keys = Object.keys(normalizedUsers);
    if (keys.length === 0) {
      const seed = createSeedState(todayKey);
      const { activeUserId, activeUserName, users, ...workspace } = seed;
      const freshDb: MultiUserDatabase = {
        activeUserId,
        users: {
          [activeUserId]: {
            id: activeUserId,
            name: activeUserName,
            createdAt: users[0].createdAt,
            workspace,
          },
        },
      };
      fs.writeFileSync(DB_FILE, JSON.stringify(freshDb, null, 2), 'utf-8');
      return freshDb;
    }

    const activeUserId =
      typeof parsed.activeUserId === 'string' && normalizedUsers[parsed.activeUserId]
        ? parsed.activeUserId
        : keys[0];

    return {
      activeUserId,
      users: normalizedUsers,
    };
  } catch {
    const seed = createSeedState(todayKey);
    const { activeUserId, activeUserName, users, ...workspace } = seed;
    const fallbackDb: MultiUserDatabase = {
      activeUserId,
      users: {
        [activeUserId]: {
          id: activeUserId,
          name: activeUserName,
          createdAt: users[0].createdAt,
          workspace,
        },
      },
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(fallbackDb, null, 2), 'utf-8');
    return fallbackDb;
  }
}

function saveDatabase(db: MultiUserDatabase) {
  ensureDataDir();
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf-8');
}

function projectState(db: MultiUserDatabase): ArgonState {
  const active = db.users[db.activeUserId] || Object.values(db.users)[0];
  const userSummaries: LocalUserSummary[] = Object.values(db.users).map((u) => ({
    id: u.id,
    name: u.name,
    createdAt: u.createdAt,
  }));

  return {
    activeUserId: active.id,
    activeUserName: active.name,
    users: userSummaries,
    ...active.workspace,
  };
}

export function loadState(): ArgonState {
  const db = loadDatabase();
  return projectState(db);
}

export function saveState(state: ArgonState) {
  const db = loadDatabase();
  const targetId = db.users[state.activeUserId] ? state.activeUserId : db.activeUserId;
  const existing = db.users[targetId];
  const { activeUserId: _a, activeUserName, users: _u, ...workspace } = state;

  db.users[targetId] = {
    id: targetId,
    name: state.profile.name || activeUserName || existing?.name || 'Student',
    createdAt: existing?.createdAt || new Date().toISOString(),
    workspace: {
      ...workspace,
      voicePreference: 'Fenrir',
    },
  };
  saveDatabase(db);
}

export function switchLocalUser(userId: string): ArgonState {
  const db = loadDatabase();
  if (!db.users[userId]) {
    throw new Error('Local user profile not found.');
  }
  db.activeUserId = userId;
  saveDatabase(db);
  return projectState(db);
}

export function createLocalUser(name: string): ArgonState {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Profile name is required.');
  }
  const db = loadDatabase();
  const newId = `user-${crypto.randomBytes(4).toString('hex')}`;
  const todayKey = getLocalDateKey();
  const seed = createSeedState(todayKey, newId, trimmed);
  const { activeUserId: _a, activeUserName: _n, users, ...workspace } = seed;
  workspace.profile.name = trimmed;

  db.users[newId] = {
    id: newId,
    name: trimmed,
    createdAt: users[0].createdAt,
    workspace,
  };
  db.activeUserId = newId;
  saveDatabase(db);
  return projectState(db);
}

export function deleteLocalUser(userId: string): ArgonState {
  const db = loadDatabase();
  const ids = Object.keys(db.users);
  if (ids.length <= 1) {
    throw new Error('At least one local user profile is required.');
  }
  if (!db.users[userId]) {
    throw new Error('Local user profile not found.');
  }
  delete db.users[userId];
  if (db.activeUserId === userId) {
    db.activeUserId = Object.keys(db.users)[0];
  }
  saveDatabase(db);
  return projectState(db);
}

export function deleteMemoryFact(memoryId: string): ArgonState {
  const state = loadState();
  state.memories = state.memories.filter((m) => m.id !== memoryId);
  saveState(state);
  return state;
}

export function updateProfileData(patch: Partial<StudentProfile>): ArgonState {
  const state = loadState();
  state.profile = {
    ...state.profile,
    ...patch,
  };
  if (patch.name) {
    state.activeUserName = patch.name;
  }
  saveState(state);
  return state;
}

export function clearActiveUserData(scope: 'memories' | 'all'): ArgonState {
  const state = loadState();
  if (scope === 'memories') {
    state.memories = [];
    state.profile = {
      ...createEmptyProfile(),
      name: state.activeUserName !== 'Student' ? state.activeUserName : null,
    };
    saveState(state);
    return state;
  }

  const todayKey = getLocalDateKey();
  const fresh = createSeedState(todayKey, state.activeUserId, state.activeUserName);
  fresh.users = state.users;
  if (state.activeUserName !== 'Student') {
    fresh.profile.name = state.activeUserName;
  }
  saveState(fresh);
  return loadState();
}

export function addMemoryToState(
  state: ArgonState,
  category: MemoryFact['category'],
  fact: string,
): MemoryFact {
  const clean = fact.trim();
  const existing = state.memories.find(
    (m) => m.fact.toLowerCase() === clean.toLowerCase(),
  );
  if (existing) {
    return existing;
  }
  const entry: MemoryFact = {
    id: `mem-${crypto.randomBytes(4).toString('hex')}`,
    category,
    fact: clean,
    createdAt: new Date().toISOString(),
  };
  state.memories = [entry, ...state.memories].slice(0, 60);
  return entry;
}

export function pushUndoSnapshot(state: ArgonState, label: string): UndoSnapshot {
  const snapshot: UndoSnapshot = {
    id: `undo-${crypto.randomBytes(4).toString('hex')}`,
    label,
    tasks: JSON.parse(JSON.stringify(state.tasks)),
    goals: JSON.parse(JSON.stringify(state.goals)),
    profile: JSON.parse(JSON.stringify(state.profile)),
    memories: JSON.parse(JSON.stringify(state.memories)),
    createdAt: new Date().toISOString(),
  };
  state.undoSnapshots = [snapshot, ...state.undoSnapshots].slice(0, 8);
  return snapshot;
}

export function applyUndoSnapshot(
  state: ArgonState,
  snapshotId?: string,
): { restored: UndoSnapshot | null; state: ArgonState } {
  const idx = snapshotId
    ? state.undoSnapshots.findIndex((s) => s.id === snapshotId)
    : 0;
  if (idx === -1 || state.undoSnapshots.length === 0) {
    return { restored: null, state };
  }

  const [snapshot] = state.undoSnapshots.splice(idx, 1);
  state.tasks = snapshot.tasks;
  state.goals = snapshot.goals;
  if (snapshot.profile) {
    state.profile = snapshot.profile;
  }
  if (snapshot.memories) {
    state.memories = snapshot.memories;
  }
  state.dailyBrief = computeProactiveInsights(
    state.tasks,
    state.goals,
    getLocalDateKey(),
  );
  return { restored: snapshot, state };
}
