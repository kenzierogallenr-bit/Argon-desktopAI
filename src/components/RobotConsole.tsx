import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Mic,
  MicOff,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { speakBriefApi } from '../api/client';
import { useLiveVoice } from '../hooks/useLiveVoice';
import type {
  ArgonState,
  ConversationEntry,
  DailyBrief,
  StudentProfile,
} from '../types/argon';
import { playWavThroughUltronFilter } from '../utils/ultronAudio';
import { UltronCoreCanvas } from './UltronCoreCanvas';

interface RobotConsoleProps {
  activeUserName: string;
  profile: StudentProfile;
  memoryCount: number;
  dailyBrief: DailyBrief | null;
  conversations: ConversationEntry[];
  onStateUpdate: (state: ArgonState) => void;
  onOpenSettings: () => void;
  toggleVoiceSignal: number;
  voice: ReturnType<typeof useLiveVoice>;
  working?: boolean;
}

export function RobotConsole({
  activeUserName,
  profile,
  memoryCount,
  dailyBrief,
  conversations,
  onStateUpdate,
  onOpenSettings,
  toggleVoiceSignal,
  voice,
  working = false,
}: RobotConsoleProps) {
  const {
    liveState,
    liveError,
    userTranscript,
    argonTranscript,
    liveReceipts,
    audioLevel,
    isLiveActive,
    isMuted,
    toggleMute,
    startSession,
    stopSession,
    clearLiveError,
  } = voice;

  const [briefSpeaking, setBriefSpeaking] = useState(false);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefAudioLevel, setBriefAudioLevel] = useState(0);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [coreSize, setCoreSize] = useState(236);
  const [agentChipOpen, setAgentChipOpen] = useState(true);

  useEffect(() => {
    const update = () =>
      setCoreSize(window.innerWidth >= 1280 ? 456 : window.innerWidth >= 1024 ? 340 : 236);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const briefPlaybackRef = useRef<{ stop: () => void } | null>(null);
  const lastToggleSignalRef = useRef(toggleVoiceSignal);

  useEffect(() => {
    if (toggleVoiceSignal !== lastToggleSignalRef.current) {
      lastToggleSignalRef.current = toggleVoiceSignal;
      if (briefPlaybackRef.current) {
        briefPlaybackRef.current.stop();
        briefPlaybackRef.current = null;
        setBriefSpeaking(false);
        setBriefAudioLevel(0);
      }
      startSession();
    }
  }, [toggleVoiceSignal, startSession]);

  useEffect(() => {
    return () => {
      if (briefPlaybackRef.current) {
        briefPlaybackRef.current.stop();
        briefPlaybackRef.current = null;
      }
    };
  }, []);

  // If the browser already trusts this app with the mic, keep Argon live from startup.
  useEffect(() => {
    let cancelled = false;
    async function maybeAutoStart() {
      if (!navigator.permissions?.query) return;
      try {
        const status = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (!cancelled && status.state === 'granted') {
          void startSession();
        }
      } catch {
        // Permission API unsupported — start manually.
      }
    }
    void maybeAutoStart();
    return () => {
      cancelled = true;
    };
  }, [startSession]);

  function stopBriefPlayback() {
    if (briefPlaybackRef.current) {
      briefPlaybackRef.current.stop();
      briefPlaybackRef.current = null;
    }
    setBriefSpeaking(false);
    setBriefAudioLevel(0);
  }

  function handleToggleLive() {
    stopBriefPlayback();
    if (isLiveActive) {
      stopSession();
    } else {
      startSession();
    }
  }

  async function handleHearBrief() {
    if (briefSpeaking) {
      stopBriefPlayback();
      return;
    }
    if (isLiveActive) {
      stopSession();
    }

    const text =
      dailyBrief?.spokenSummary ||
      'Systems online. I am here — tell me what is on your mind, or what you want built.';
    setBriefError(null);
    setBriefLoading(true);
    try {
      const { audioBase64 } = await speakBriefApi(text, 'Fenrir');
      const playback = await playWavThroughUltronFilter(
        audioBase64,
        (lvl) => setBriefAudioLevel(lvl),
        () => {
          setBriefSpeaking(false);
          setBriefAudioLevel(0);
          briefPlaybackRef.current = null;
        },
      );
      briefPlaybackRef.current = playback;
      setBriefSpeaking(true);
    } catch (err) {
      setBriefSpeaking(false);
      setBriefAudioLevel(0);
      setBriefError(
        err instanceof Error ? err.message : 'Unable to synthesize voice brief.',
      );
    } finally {
      setBriefLoading(false);
    }
  }

  const combinedLevel = briefSpeaking ? briefAudioLevel : audioLevel;
  const isUncalibrated = !profile.deviceSetup && !profile.schoolSystem;
  const hasTranscript = Boolean(userTranscript || argonTranscript || liveReceipts.length > 0);

  return (
    <section aria-label="Argon Robot Voice Interface" className="relative">
      {/* Strong bloom behind the free-floating core */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[12%] h-[640px] w-[640px] -translate-x-1/2 rounded-full opacity-80 blur-[110px]"
        style={{
          background:
            'radial-gradient(circle, rgba(239,68,68,0.26) 0%, rgba(239,68,68,0.08) 42%, transparent 70%)',
        }}
      />

      <div className="relative flex flex-col items-center px-3 pb-14 pt-4 sm:px-6">
        {/* The globe replacement, centered */}
        <div className="relative">
          <UltronCoreCanvas
            liveState={liveState}
            briefing={briefSpeaking}
            audioLevel={combinedLevel}
            working={working}
            size={coreSize}
            onToggleLive={handleToggleLive}
          />

          {/* Floating chip rail along the lower edge of the core */}
          <div className="pointer-events-none absolute -bottom-3 left-1/2 flex w-[112%] -translate-x-1/2 items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleLive}
              className="pointer-events-auto min-w-0 flex-1 truncate rounded-md border border-[#33262F]/80 bg-[#090C12]/88 h-7 px-2.5 text-left text-[10px] leading-none text-[#94A3B8] backdrop-blur-sm hover:border-rose-500/40 hover:text-[#CBD5E1]"
            >
              Ask Argon anything...
            </button>
            {agentChipOpen && (
              <span className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#33262F]/80 bg-[#090C12]/88 px-2 h-7 text-[10px] leading-none text-[#CBD5E1] backdrop-blur-sm">
                My agent
                <button
                  type="button"
                  onClick={() => setAgentChipOpen(false)}
                  aria-label="Dismiss agent chip"
                  className="text-[#64748B] hover:text-[#F1F5F9]"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            )}
            <span className="hidden shrink-0 items-center gap-1.5 rounded-md border border-[#33262F]/80 bg-[#090C12]/88 px-2 h-7 text-[10px] leading-none text-[#94A3B8] backdrop-blur-sm lg:inline-flex">
              <Bot className="h-3 w-3 text-[#F87171]" />
              AI Companion
            </span>
          </div>
        </div>

        {/* Compact controls under the core */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleToggleLive}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium transition-colors ${
              isLiveActive
                ? 'border border-rose-500/40 bg-rose-500/15 text-rose-200'
                : 'bg-[#EF4444] text-white hover:bg-[#DC2626]'
            }`}
          >
            {isLiveActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            {isLiveActive ? 'End Voice' : 'Speak to Argon'}
          </button>
          <button
            type="button"
            onClick={handleHearBrief}
            disabled={briefLoading}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#33262F] bg-[#111622]/90 px-3 py-1.5 text-[11px] text-[#CBD5E1] hover:border-[#EF4444]/50 disabled:opacity-50"
          >
            {briefSpeaking ? (
              <Square className="h-3 w-3 text-rose-400" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-[#F87171]" />
            )}
            {briefSpeaking ? 'Stop Audio' : briefLoading ? 'Synthesizing...' : 'Hear Brief'}
          </button>
          <button
            type="button"
            onClick={toggleMute}
            aria-pressed={isMuted}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] transition-colors ${
              isMuted
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                : 'border-[#33262F] bg-[#111622]/90 text-[#CBD5E1]'
            }`}
          >
            {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            {isMuted ? 'Unmute' : 'Mute'}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#33262F] bg-[#111622]/90 px-2.5 py-1.5 text-[11px] text-[#CBD5E1] hover:border-[#EF4444]/50"
          >
            Memory ({memoryCount})
          </button>
        </div>

        {(liveError || briefError) && (
          <div className="mt-3 flex items-start justify-between gap-3 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
            <span>{liveError || briefError}</span>
            <button
              type="button"
              onClick={() => {
                clearLiveError();
                setBriefError(null);
              }}
              aria-label="Dismiss voice notice"
              className="rounded p-0.5 hover:bg-rose-500/20"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {hasTranscript && (
          <div className="mt-3 w-full max-w-xl space-y-2 rounded-lg border border-[#2A2029] bg-[#111622]/85 p-3 backdrop-blur-sm">
            {userTranscript && (
              <p className="text-[11px] leading-relaxed text-[#94A3B8]">
                <span className="font-mono font-medium text-[#F87171]">YOU:</span> {userTranscript}
              </p>
            )}
            {argonTranscript && (
              <p className="text-[11px] leading-relaxed text-[#E2E8F0]">
                <span className="font-mono font-medium text-rose-400">ARGON:</span> {argonTranscript}
              </p>
            )}
            {liveReceipts.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {liveReceipts.map((r) => (
                  <li
                    key={r.id}
                    className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300"
                  >
                    <CheckCircle2 className="h-2.5 w-2.5 shrink-0" />
                    {r.summary}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!isLiveActive && !hasTranscript && (
          <div className="mt-3 max-w-xl rounded-md border border-[#2A2029] bg-[#111622]/70 px-3 py-2 text-center text-[10px] text-[#64748B]">
            {isUncalibrated
              ? 'First conversation — or just say whatever is on your mind.'
              : 'Speak naturally. Argon listens across every view.'}
          </div>
        )}
      </div>
    </section>
  );
}
