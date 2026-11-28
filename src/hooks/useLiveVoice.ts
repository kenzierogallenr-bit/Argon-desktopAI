import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionReceipt, ArgonState } from '../types/argon';
import {
  createUltronOutputBus,
  readAnalyserLevel,
  type UltronBus,
} from '../utils/ultronAudio';

export type LiveSessionState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

function downsampleFloat32(
  buffer: Float32Array,
  inputRate: number,
  targetRate: number,
): Float32Array {
  if (inputRate === targetRate || inputRate <= targetRate) {
    return buffer;
  }
  const ratio = inputRate / targetRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function pcmFloat32ToBase64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

interface UseLiveVoiceOptions {
  onStateSync: (state: ArgonState) => void;
}

export function useLiveVoice({ onStateSync }: UseLiveVoiceOptions) {
  const [liveState, setLiveState] = useState<LiveSessionState>('idle');
  const [liveError, setLiveError] = useState<string | null>(null);
  const [userTranscript, setUserTranscript] = useState('');
  const [argonTranscript, setArgonTranscript] = useState('');
  const [liveReceipts, setLiveReceipts] = useState<ActionReceipt[]>([]);
  const [audioLevel, setAudioLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const mutedRef = useRef(false);
  const startSessionRef = useRef<() => Promise<void>>(async () => {});
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const inputAnalyserRef = useRef<AnalyserNode | null>(null);
  const ultronBusRef = useRef<UltronBus | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const onStateSyncRef = useRef(onStateSync);
  const levelRafRef = useRef<number>(0);

  useEffect(() => {
    onStateSyncRef.current = onStateSync;
  }, [onStateSync]);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already-stopped source
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const stopSession = useCallback(() => {
    cancelAnimationFrame(levelRafRef.current);
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    setAudioLevel(0);
    stopPlaybackQueue();

    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }

    if (ultronBusRef.current) {
      ultronBusRef.current.dispose();
      ultronBusRef.current = null;
    }

    inputAnalyserRef.current = null;

    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }

    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }

    if (wsRef.current) {
      if (
        wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING
      ) {
        wsRef.current.close();
      }
      wsRef.current = null;
    }

    setLiveState('idle');
  }, [stopPlaybackQueue]);

  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  const playPcm24kChunk = useCallback((base64Audio: string) => {
    const ctx = outputCtxRef.current;
    const bus = ultronBusRef.current;
    if (!ctx || !bus || mutedRef.current) return;

    const float32 = base64ToFloat32(base64Audio);
    if (float32.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(bus.input);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    setLiveState('speaking');
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0 && wsRef.current) {
        setLiveState((prev) => (prev === 'speaking' ? 'listening' : prev));
      }
    };
  }, []);

  const startSession = useCallback(async () => {
    if (wsRef.current) {
      stopSession();
      return;
    }

    setLiveError(null);
    setUserTranscript('');
    setArgonTranscript('');
    setLiveReceipts([]);
    reconnectAttemptRef.current = 0;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setLiveError(
        'Microphone access is unavailable in this browser. Enable microphone permissions to speak with Argon.',
      );
      setLiveState('error');
      return;
    }

    setLiveState('connecting');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
    } catch {
      setLiveError(
        'Microphone permission was denied or no microphone was detected. Allow mic access to speak with Argon.',
      );
      reconnectAttemptRef.current = 5;
      setLiveState('error');
      return;
    }

    try {
      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      if (inputCtx.state === 'suspended') await inputCtx.resume();
      if (outputCtx.state === 'suspended') await outputCtx.resume();

      const inputAnalyser = inputCtx.createAnalyser();
      inputAnalyser.fftSize = 128;
      inputAnalyser.smoothingTimeConstant = 0.75;
      inputAnalyserRef.current = inputAnalyser;

      const ultronBus = createUltronOutputBus(outputCtx);
      ultronBusRef.current = ultronBus;
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;

      const pumpLevel = () => {
        if (!wsRef.current) return;
        const outLvl = readAnalyserLevel(ultronBusRef.current?.analyser ?? null);
        const inLvl = readAnalyserLevel(inputAnalyserRef.current);
        setAudioLevel(Math.max(outLvl, inLvl * 0.85));
        levelRafRef.current = requestAnimationFrame(pumpLevel);
      };
      levelRafRef.current = requestAnimationFrame(pumpLevel);

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (ev) => {
          if (ws.readyState !== WebSocket.OPEN || mutedRef.current) return;
          const rawSamples = ev.inputBuffer.getChannelData(0);
          const samples16k = downsampleFloat32(
            rawSamples,
            inputCtx.sampleRate,
            16000,
          );
          const base64 = pcmFloat32ToBase64(samples16k);
          ws.send(JSON.stringify({ audio: base64 }));
        };

        source.connect(inputAnalyser);
        inputAnalyser.connect(processor);
        processor.connect(inputCtx.destination);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as {
            type: string;
            data?: string;
            text?: string;
            status?: 'listening' | 'thinking';
            state?: ArgonState;
            receipts?: ActionReceipt[];
            error?: string;
          };

          if (msg.type === 'ready') {
            reconnectAttemptRef.current = 0;
            setLiveState('listening');
          } else if (msg.type === 'audio' && msg.data) {
            playPcm24kChunk(msg.data);
          } else if (msg.type === 'interrupted') {
            stopPlaybackQueue();
            setLiveState('listening');
          } else if (msg.type === 'inputTranscript' && msg.text !== undefined) {
            setUserTranscript(msg.text);
          } else if (msg.type === 'outputTranscript' && msg.text !== undefined) {
            setArgonTranscript(msg.text);
          } else if (msg.type === 'status' && msg.status) {
            if (activeSourcesRef.current.size === 0) {
              setLiveState(msg.status);
            }
          } else if (msg.type === 'stateSync' && msg.state) {
            onStateSyncRef.current(msg.state);
            if (msg.receipts) {
              setLiveReceipts(msg.receipts);
            }
          } else if (msg.type === 'error') {
            setLiveError(msg.error || 'Live voice connection error.');
            reconnectAttemptRef.current = 5;
            stopSession();
            setLiveState('error');
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onerror = () => {
        setLiveError('Unable to reach the Argon live voice service.');
        reconnectAttemptRef.current = 5;
        stopSession();
        setLiveState('error');
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        stopSession();
        if (reconnectAttemptRef.current < 5) {
          reconnectAttemptRef.current += 1;
          reconnectTimerRef.current = window.setTimeout(() => {
            reconnectTimerRef.current = null;
            void startSessionRef.current();
          }, 1500);
        }
      };
    } catch (err) {
      setLiveError(
        err instanceof Error ? err.message : 'Unable to start live voice session.',
      );
      reconnectAttemptRef.current = 5;
      stopSession();
      setLiveState('error');
    }
  }, [playPcm24kChunk, stopPlaybackQueue, stopSession]);

  startSessionRef.current = startSession;

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (next) stopPlaybackQueue();
      return next;
    });
  }, [stopPlaybackQueue]);

  return {
    liveState,
    liveError,
    userTranscript,
    argonTranscript,
    liveReceipts,
    audioLevel,
    isMuted,
    toggleMute,
    isLiveActive:
      liveState === 'connecting' ||
      liveState === 'listening' ||
      liveState === 'thinking' ||
      liveState === 'speaking',
    startSession,
    stopSession,
    clearLiveError: () => setLiveError(null),
  };
}
