/**
 * Short mechanical sounds and phone vibrations for the notebook rolodex.
 * Made on the fly with Web Audio, so there are no sound files to ship.
 */

export type ClickKind = "flip" | "key" | "detent";

const SOUND_KEY = "notes.rolodexSound";

export function soundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, String(on));
  } catch {
    // Only a convenience.
  }
}

let audio: AudioContext | null = null;
let noise: AudioBuffer | null = null;

/** A few milliseconds of white noise, made once and reused for every click. */
function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noise && noise.sampleRate === ctx.sampleRate) return noise;
  const length = Math.ceil(ctx.sampleRate * 0.03);
  noise = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return noise;
}

/**
 * One burst of band-passed noise with a near-instant attack and a fast decay.
 * No oscillator, so there is no pitch: it reads as a tick, not a note.
 */
function burst(ctx: AudioContext, at: number, freq: number, q: number, level: number, decay: number) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = freq;
  band.Q.value = q;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + 0.0008);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  src.connect(band).connect(gain).connect(ctx.destination);
  src.start(at, Math.random() * 0.015);
  src.stop(at + decay + 0.005);
}

export function click(kind: ClickKind) {
  try {
    navigator.vibrate?.(kind === "flip" ? 8 : 5);
  } catch {
    // Not every web view lets pages vibrate.
  }
  if (!soundOn()) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    // A small, dry mechanical tick, like a detent on a hardware knob: a crisp high
    // snap with a faint low "body" under it. Kept short (under 15 ms) and quiet.
    const t = audio.currentTime + 0.002;
    const vary = 0.94 + Math.random() * 0.12;
    if (kind === "flip") {
      burst(audio, t, 4200 * vary, 1.6, 0.05, 0.012);
      burst(audio, t, 1300 * vary, 1.2, 0.025, 0.018);
    } else {
      burst(audio, t, 5200 * vary, 1.8, 0.035, 0.008);
    }
  } catch {
    // No audio device: stay quiet.
  }
}
