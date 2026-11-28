/**
 * Studio Web Audio DSP chain that preserves natural human phrasing, cadence, and wit
 * while imbuing Argon's voice with Ultron's cold metallic titanium vocal resonance.
 */

export interface UltronBus {
  input: GainNode;
  analyser: AnalyserNode;
  dispose: () => void;
}

export function createUltronOutputBus(ctx: AudioContext): UltronBus {
  const input = ctx.createGain();
  input.gain.value = 1.0;

  // Voice shaping: trim low mud, boost crisp metallic consonant presence
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 85;

  const mudCut = ctx.createBiquadFilter();
  mudCut.type = 'peaking';
  mudCut.frequency.value = 360;
  mudCut.Q.value = 1.1;
  mudCut.gain.value = -2.8;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 2150;
  presence.Q.value = 1.3;
  presence.gain.value = 3.8;

  // Dry voice keeps human clarity
  const dryGain = ctx.createGain();
  dryGain.gain.value = 0.72;

  // Dual short comb-resonators produce Ultron's titanium chassis timbre
  const delayA = ctx.createDelay(0.1);
  delayA.delayTime.value = 0.0068;
  const fbA = ctx.createGain();
  fbA.gain.value = 0.34;
  const wetGainA = ctx.createGain();
  wetGainA.gain.value = 0.24;

  const delayB = ctx.createDelay(0.1);
  delayB.delayTime.value = 0.0114;
  const fbB = ctx.createGain();
  fbB.gain.value = 0.26;
  const wetGainB = ctx.createGain();
  wetGainB.gain.value = 0.16;

  // Subtle metallic ring-modulation shimmer (6% blend so speech stays crystal clear)
  const modGain = ctx.createGain();
  modGain.gain.value = 0.06;
  const ringOsc = ctx.createOscillator();
  ringOsc.type = 'sine';
  ringOsc.frequency.value = 138;
  const ringDepth = ctx.createGain();
  ringDepth.gain.value = 0.055;
  ringOsc.connect(ringDepth);
  ringDepth.connect(modGain.gain);
  ringOsc.start();

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 12;
  compressor.ratio.value = 4.2;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.14;

  const master = ctx.createGain();
  master.gain.value = 1.12;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.75;

  input.connect(highpass);
  highpass.connect(mudCut);
  mudCut.connect(presence);

  // Dry route
  presence.connect(dryGain);
  dryGain.connect(compressor);

  // Metallic comb A
  presence.connect(delayA);
  delayA.connect(fbA);
  fbA.connect(delayA);
  delayA.connect(wetGainA);
  wetGainA.connect(compressor);

  // Metallic comb B
  presence.connect(delayB);
  delayB.connect(fbB);
  fbB.connect(delayB);
  delayB.connect(wetGainB);
  wetGainB.connect(compressor);

  // Subtle harmonic ring shimmer
  presence.connect(modGain);
  modGain.connect(compressor);

  compressor.connect(master);
  master.connect(analyser);
  analyser.connect(ctx.destination);

  return {
    input,
    analyser,
    dispose: () => {
      try {
        ringOsc.stop();
        ringOsc.disconnect();
      } catch {
        // Ignore if already stopped
      }
      input.disconnect();
      analyser.disconnect();
    },
  };
}

export function readAnalyserLevel(analyser: AnalyserNode | null): number {
  if (!analyser) return 0;
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i];
  }
  const avg = data.length > 0 ? sum / data.length : 0;
  return Math.min(1, avg / 95);
}

export async function playWavThroughUltronFilter(
  base64Wav: string,
  onLevel?: (level: number) => void,
  onEnded?: () => void,
): Promise<{ stop: () => void }> {
  const binary = atob(base64Wav);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const ctx = new AudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const bus = createUltronOutputBus(ctx);
  const audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(bus.input);

  let rafId = 0;
  let stopped = false;

  const tick = () => {
    if (stopped) return;
    if (onLevel) {
      onLevel(readAnalyserLevel(bus.analyser));
    }
    rafId = requestAnimationFrame(tick);
  };

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(rafId);
    if (onLevel) onLevel(0);
    try {
      source.stop();
    } catch {
      // Ignore already ended
    }
    bus.dispose();
    ctx.close().catch(() => {});
  };

  source.onended = () => {
    cleanup();
    if (onEnded) onEnded();
  };

  source.start(0);
  rafId = requestAnimationFrame(tick);

  return {
    stop: cleanup,
  };
}
