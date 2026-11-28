import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  clearUserDataApi,
  createLocalUserApi,
  deleteLocalUserApi,
  deleteMemoryApi,
  rotateDeviceToken,
  switchLocalUserApi,
  updateProfileApi,
} from '../api/client';
import type { ArgonState, StudentProfile } from '../types/argon';

interface SettingsViewProps {
  state: ArgonState;
  onStateUpdate: (state: ArgonState) => void;
}

export function SettingsView({ state, onStateUpdate }: SettingsViewProps) {
  const [newUserName, setNewUserName] = useState('');
  const [userBusy, setUserBusy] = useState(false);

  const [profileForm, setProfileForm] = useState<StudentProfile>({
    name: state.profile.name ?? '',
    deviceSetup: state.profile.deviceSetup ?? '',
    schoolSystem: state.profile.schoolSystem ?? '',
    gradeOrYear: state.profile.gradeOrYear ?? '',
    studyPreferences: state.profile.studyPreferences ?? '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSavedNotice, setProfileSavedNotice] = useState(false);

  const [confirmClearScope, setConfirmClearScope] = useState<'memories' | 'all' | null>(
    null,
  );
  const [clearing, setClearing] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    setProfileForm({
      name: state.profile.name ?? '',
      deviceSetup: state.profile.deviceSetup ?? '',
      schoolSystem: state.profile.schoolSystem ?? '',
      gradeOrYear: state.profile.gradeOrYear ?? '',
      studyPreferences: state.profile.studyPreferences ?? '',
    });
  }, [state.activeUserId, state.profile]);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/capture/device`
      : '/api/capture/device';

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newUserName.trim();
    if (!trimmed) return;
    setUserBusy(true);
    setStatusError(null);
    try {
      const res = await createLocalUserApi(trimmed);
      onStateUpdate(res.state);
      setNewUserName('');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to create local user.');
    } finally {
      setUserBusy(false);
    }
  }

  async function handleSwitchUser(userId: string) {
    if (userId === state.activeUserId) return;
    setUserBusy(true);
    setStatusError(null);
    try {
      const res = await switchLocalUserApi(userId);
      onStateUpdate(res.state);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to switch user.');
    } finally {
      setUserBusy(false);
    }
  }

  async function handleDeleteUser(userId: string) {
    setUserBusy(true);
    setStatusError(null);
    try {
      const res = await deleteLocalUserApi(userId);
      onStateUpdate(res.state);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to remove local user.');
    } finally {
      setUserBusy(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileSavedNotice(false);
    setStatusError(null);
    try {
      const res = await updateProfileApi({
        name: profileForm.name?.trim() || null,
        deviceSetup: profileForm.deviceSetup?.trim() || null,
        schoolSystem: profileForm.schoolSystem?.trim() || null,
        gradeOrYear: profileForm.gradeOrYear?.trim() || null,
        studyPreferences: profileForm.studyPreferences?.trim() || null,
      });
      onStateUpdate(res.state);
      setProfileSavedNotice(true);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to save calibration.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleDeleteMemory(id: string) {
    setStatusError(null);
    try {
      const res = await deleteMemoryApi(id);
      onStateUpdate(res.state);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to delete memory.');
    }
  }

  async function handleClearData(scope: 'memories' | 'all') {
    setClearing(true);
    setStatusError(null);
    try {
      const res = await clearUserDataApi(scope);
      onStateUpdate(res.state);
      setConfirmClearScope(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to clear user data.');
    } finally {
      setClearing(false);
    }
  }

  async function handleRotateKey() {
    setRotatingKey(true);
    setStatusError(null);
    try {
      const res = await rotateDeviceToken();
      onStateUpdate(res.state);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to rotate device key.');
    } finally {
      setRotatingKey(false);
    }
  }

  async function handleCopyKey() {
    try {
      await navigator.clipboard.writeText(state.deviceToken);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  function handleExportJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      user: state.activeUserName,
      profile: state.profile,
      memories: state.memories,
      tasks: state.tasks,
      goals: state.goals,
      conversations: state.conversations,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `argon-${state.activeUserName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {statusError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {statusError}
        </div>
      )}

      {/* Section 1: Local User Profiles */}
      <section
        aria-label="Local User Profiles"
        className="rounded-xl border border-[#2A2029] bg-[#111622] p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2A2029] pb-4">
          <div className="flex items-center gap-2.5">
            <Users className="h-4 w-4 text-[#F87171]" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">Local Users</h2>
              <p className="text-xs text-[#94A3B8]">
                Each local profile maintains its own tasks, goals, system calibration, and Argon memory.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {state.users.map((user) => {
            const isActive = user.id === state.activeUserId;
            return (
              <div
                key={user.id}
                className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3 ${
                  isActive
                    ? 'border-[#EF4444]/60 bg-[#162033]'
                    : 'border-[#2A2029] bg-[#0D121C]'
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#F1F5F9]">
                    {user.name}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    {isActive ? 'Active profile' : 'Local profile'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isActive && (
                    <button
                      type="button"
                      disabled={userBusy}
                      onClick={() => handleSwitchUser(user.id)}
                      className="rounded-md border border-[#33262F] bg-[#161D2C] px-2.5 py-1 text-xs font-medium text-[#E2E8F0] hover:bg-[#1C2538] disabled:opacity-50"
                    >
                      Switch
                    </button>
                  )}
                  {state.users.length > 1 && (
                    <button
                      type="button"
                      disabled={userBusy}
                      onClick={() => handleDeleteUser(user.id)}
                      aria-label={`Delete local user ${user.name}`}
                      className="rounded-md p-1.5 text-[#94A3B8] hover:bg-rose-500/15 hover:text-rose-400 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <form onSubmit={handleCreateUser} className="mt-4 flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={newUserName}
            onChange={(e) => setNewUserName(e.target.value)}
            placeholder="New local user name..."
            aria-label="New local user name"
            className="min-w-[200px] flex-1 max-w-xs rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
          />
          <button
            type="submit"
            disabled={userBusy || !newUserName.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add User
          </button>
        </form>
      </section>

      {/* Section 2: System & School Calibration */}
      <section
        aria-label="System and School Calibration"
        className="rounded-xl border border-[#2A2029] bg-[#111622] p-6"
      >
        <div className="border-b border-[#2A2029] pb-4">
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            System & School Calibration
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Argon updates these automatically when you speak about your hardware, OS, or academic system. Edit overrides below.
          </p>
        </div>

        <form onSubmit={handleSaveProfile} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="cal-name"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              Student Name
            </label>
            <input
              id="cal-name"
              type="text"
              value={profileForm.name ?? ''}
              onChange={(e) =>
                setProfileForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g. Alex"
              className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="cal-device"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              Computer / OS System
            </label>
            <input
              id="cal-device"
              type="text"
              value={profileForm.deviceSetup ?? ''}
              onChange={(e) =>
                setProfileForm((prev) => ({ ...prev, deviceSetup: e.target.value }))
              }
              placeholder="e.g. MacBook Pro (macOS) + iPad"
              className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="cal-school"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              School / Grading System
            </label>
            <input
              id="cal-school"
              type="text"
              value={profileForm.schoolSystem ?? ''}
              onChange={(e) =>
                setProfileForm((prev) => ({ ...prev, schoolSystem: e.target.value }))
              }
              placeholder="e.g. US Semester GPA, IB Diploma, A-Levels, Quarter System"
              className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="cal-grade"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              Grade / Academic Year
            </label>
            <input
              id="cal-grade"
              type="text"
              value={profileForm.gradeOrYear ?? ''}
              onChange={(e) =>
                setProfileForm((prev) => ({ ...prev, gradeOrYear: e.target.value }))
              }
              placeholder="e.g. Junior CS Undergrad, Grade 11"
              className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="cal-prefs"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              Study Rhythm & Preferences
            </label>
            <input
              id="cal-prefs"
              type="text"
              value={profileForm.studyPreferences ?? ''}
              onChange={(e) =>
                setProfileForm((prev) => ({
                  ...prev,
                  studyPreferences: e.target.value,
                }))
              }
              placeholder="e.g. Deep math blocks after 7 PM, 45-min sprints"
              className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-3 sm:col-span-2">
            <button
              type="submit"
              disabled={savingProfile}
              className="rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50"
            >
              {savingProfile ? 'Saving...' : 'Save Calibration'}
            </button>
            {profileSavedNotice && (
              <span className="text-xs font-medium text-emerald-400">
                Calibration saved for {state.activeUserName}.
              </span>
            )}
          </div>
        </form>
      </section>

      {/* Section 3: Saved AI Memory */}
      <section
        aria-label="Saved AI Memory"
        className="rounded-xl border border-[#2A2029] bg-[#111622] p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A2029] pb-4">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              Saved Argon Memory ({state.memories.length})
            </h2>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Persistent facts Argon recalls across voice sessions for {state.activeUserName}.
            </p>
          </div>
          {state.memories.length > 0 && (
            <div className="flex items-center gap-2">
              {confirmClearScope === 'memories' ? (
                <>
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={() => handleClearData('memories')}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    {clearing ? 'Clearing...' : 'Confirm Wipe'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearScope(null)}
                    className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs text-[#CBD5E1]"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearScope('memories')}
                  className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1C2538]"
                >
                  Clear Memories
                </button>
              )}
            </div>
          )}
        </div>

        {state.memories.length === 0 ? (
          <p className="py-8 text-center text-xs text-[#64748B]">
            No memories saved for {state.activeUserName} yet. Mention your device setup, classes, or habits when talking to Argon.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-[#2A2029]">
            {state.memories.map((mem) => (
              <li
                key={mem.id}
                className="flex items-start justify-between gap-3 py-3"
              >
                <div className="min-w-0 flex-1">
                  <span className="inline-block rounded border border-[#33262F] bg-[#0D121C] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#F87171]">
                    {mem.category}
                  </span>
                  <p className="mt-1 text-sm text-[#E2E8F0]">{mem.fact}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteMemory(mem.id)}
                  aria-label={`Delete memory "${mem.fact}"`}
                  className="rounded-md p-1.5 text-[#94A3B8] hover:bg-rose-500/15 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Section 4: Data Controls & Background Hardware Voice Bridge */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section
          aria-label="Workspace Data Controls"
          className="rounded-xl border border-[#2A2029] bg-[#111622] p-6"
        >
          <h2 className="text-base font-semibold text-[#F1F5F9]">Data Management</h2>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Export {state.activeUserName}&apos;s tasks, goals, and memories as JSON or reset this local workspace.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#33262F] bg-[#161D2C] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#1C2538]"
            >
              <Download className="h-3.5 w-3.5 text-[#F87171]" />
              Export JSON
            </button>

            {confirmClearScope === 'all' ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => handleClearData('all')}
                  className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  {clearing ? 'Resetting...' : 'Confirm Full Reset'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearScope(null)}
                  className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-2 text-xs text-[#CBD5E1]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearScope('all')}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
              >
                Reset User Data
              </button>
            )}
          </div>
        </section>

        <section
          aria-label="External Voice Device Webhook"
          className="rounded-xl border border-[#2A2029] bg-[#111622] p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                Background Voice Bridge
              </h2>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Send hands-free audio or transcripts from shortcuts, wearables, or desktop listeners directly to Argon.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRotateKey}
              disabled={rotatingKey}
              className="inline-flex items-center gap-1 rounded-lg border border-[#33262F] bg-[#161D2C] px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1C2538] disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`h-3 w-3 ${rotatingKey ? 'animate-spin' : ''}`} />
              Rotate Key
            </button>
          </div>

          <div className="mt-4 space-y-2.5 text-xs">
            <div className="rounded-lg border border-[#2A2029] bg-[#0D121C] px-3 py-2">
              <p className="text-[11px] text-[#64748B]">Endpoint</p>
              <p className="mt-0.5 truncate font-mono text-[#E2E8F0]">
                POST {webhookUrl}
              </p>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#2A2029] bg-[#0D121C] px-3 py-2">
              <div className="min-w-0">
                <p className="text-[11px] text-[#64748B]">Header: x-argon-device-key</p>
                <p className="mt-0.5 truncate font-mono text-[#E2E8F0]">
                  {state.deviceToken}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyKey}
                aria-label="Copy device key"
                className="rounded-md p-1.5 text-[#94A3B8] hover:bg-[#1C2538] hover:text-[#F1F5F9]"
              >
                {copiedKey ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
