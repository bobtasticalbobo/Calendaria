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

export function click(kind: ClickKind) {
  try {
    navigator.vibrate?.(kind === "flip" ? 12 : 6);
  } catch {
    // Not every web view lets pages vibrate.
  }
  if (!soundOn()) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    // A soft wooden tock: a short triangle tone dropping in pitch, kept quiet and dull.
    const t = audio.currentTime;
    const flip = kind === "flip";
    const pitch = (flip ? 520 : kind === "key" ? 760 : 900) * (0.97 + Math.random() * 0.06);
    const tone = audio.createOscillator();
    tone.type = "triangle";
    tone.frequency.setValueAtTime(pitch, t);
    tone.frequency.exponentialRampToValueAtTime(pitch * 0.55, t + 0.05);
    const filter = audio.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1800;
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(flip ? 0.09 : 0.07, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (flip ? 0.07 : 0.05));
    tone.connect(filter).connect(gain).connect(audio.destination);
    tone.start(t);
    tone.stop(t + 0.09);
  } catch {
    // No audio device: stay quiet.
  }
}
