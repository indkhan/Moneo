import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { BEAT, CUES, SECTIONS, START, TOTAL_BEATS, VOICE_CUES } from "../src/launch/timeline.ts";
const voice: Record<string, { seconds: number }> = JSON.parse(readFileSync("src/launch/voice.json", "utf8"));

const RATE = 44100;
const LENGTH = Math.ceil((TOTAL_BEATS * BEAT + 1) * RATE);
const left = new Float32Array(LENGTH), right = new Float32Array(LENGTH);
const sendL = new Float32Array(LENGTH), sendR = new Float32Array(LENGTH);
const midi = (note: number) => 440 * 2 ** ((note - 69) / 12);
const sec = (beats: number) => beats * BEAT;
let seed = 99;
const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
const saw = (phase: number) => 2 * (phase - Math.floor(phase + 0.5));
const tri = (phase: number) => 1 - 4 * Math.abs(phase - Math.floor(phase + 0.5));

function add(at: number, length: number, make: (time: number) => number, gain = 1, pan = 0, send = 0) {
  const start = Math.round(at * RATE), count = Math.round(length * RATE);
  const gl = gain * Math.min(1, 1 - pan), gr = gain * Math.min(1, 1 + pan);
  for (let i = 0; i < count; i++) {
    const index = start + i;
    if (index < 0) continue;
    if (index >= LENGTH) break;
    const value = make(i / RATE);
    left[index] += value * gl; right[index] += value * gr;
    if (send) { sendL[index] += value * gl * send; sendR[index] += value * gr * send; }
  }
}

const kick = (at: number, gain: number) => add(at, 0.32, time => Math.tanh(2.6 * Math.sin(2 * Math.PI * (46 * time + 34 * (1 - Math.exp(-time * 30))))) * Math.exp(-time * 9), gain);
const sub = (at: number, gain: number) => add(at, 0.5, time => Math.sin(2 * Math.PI * (40 * time + 10 * (1 - Math.exp(-time * 18)))) * Math.exp(-time * 6) * Math.min(1, time * 200), gain);
const hat = (at: number, gain: number, pan: number, decay = 90) => { let l2 = 0; add(at, 0.08, time => { const n = noise(), high = n - l2; l2 = n; return high * Math.exp(-time * decay); }, gain, pan); };
const clap = (at: number, gain: number, send = 0.25) => { let lp = 0; add(at, 0.22, time => { const n = noise(); lp += (n - lp) * 0.45; const bursts = time < 0.03 ? (Math.floor(time * 300) % 2 ? 1 : 0.4) : 1; return (n - lp) * Math.exp(-time * 22) * bursts; }, gain, 0, send); };
function bass(at: number, note: number, length: number, gain: number) {
  let lp = 0;
  add(at, length, time => { const f = midi(note); lp += (saw(f * time) * 0.7 + Math.sin(2 * Math.PI * f * time) * 0.8 - lp) * (0.08 + 0.25 * Math.exp(-time * 20)); return lp * Math.min(1, time * 400, (length - time) * 200); }, gain);
}
function pluck(at: number, note: number, gain: number, pan: number, send = 0.45) {
  let lp = 0;
  add(at, 0.45, time => { const f = midi(note); lp += (saw(f * time) * 0.6 + saw(f * 1.004 * time) * 0.4 - lp) * (0.04 + 0.6 * Math.exp(-time * 16)); return lp * Math.min(1, time * 600) * Math.exp(-time * 8); }, gain, pan, send);
}
function stab(at: number, notes: number[], gain: number) {
  notes.forEach((note, voice) => { let lp = 0; add(at, 0.3, time => { const f = midi(note); lp += (saw(f * time) + saw(f * 1.008 * time) - lp) * (0.06 + 0.35 * Math.exp(-time * 18)); return lp * Math.min(1, time * 500) * Math.exp(-time * 10); }, gain, voice % 2 ? 0.45 : -0.45, 0.35); });
}
function pad(at: number, length: number, notes: number[], gain: number, bright = 0.035) {
  notes.forEach((note, voice) => {
    let lp = 0;
    add(at, length + 0.3, time => { const f = midi(note); lp += (saw(f * time) + saw(f * 1.006 * time) + tri(f * 0.5 * time) * 0.5 - lp) * bright; return lp * Math.min(1, time * 3, (length + 0.3 - time) * 4); }, gain, voice % 2 ? 0.4 : -0.4, 0.3);
  });
}
function bell(at: number, note: number, gain: number, pan = 0) {
  add(at, 2.2, time => { const f = midi(note); return (Math.sin(2 * Math.PI * f * time + 1.6 * Math.sin(2 * Math.PI * f * 3.5 * time) * Math.exp(-time * 4)) ) * Math.exp(-time * 2.2); }, gain, pan, 0.6);
}
function riser(from: number, to: number, gain: number) {
  let lp = 0; const length = to - from;
  add(from, length, time => { const p = time / length; lp += (noise() - lp) * (0.01 + p * p * 0.7); return lp * p * p * 1.4; }, gain, 0, 0.3);
  add(from, length, time => { const p = time / length; return saw((200 + 1400 * p * p) * time) * 0.12 * p * p; }, gain * 0.5, 0, 0.3);
}
const snareRoll = (end: number, beats: number, gain: number) => { const steps = beats * 4; for (let s = 0; s < steps; s++) { const p = s / steps; const rate = p > 0.5 ? 2 : 1; for (let r = 0; r < rate; r++) clap(end - sec(beats) + sec(s / 4) + sec(r / 8), gain * (0.25 + p * 0.75), 0.15); } };
const whoosh = (at: number, gain: number) => { let lp = 0; add(at - 0.2, 0.45, time => { const p = time / 0.45, shape = Math.sin(Math.PI * p) ** 2; lp += (noise() - lp) * (0.03 + shape * 0.3); return lp * shape * 1.4; }, gain, 0, 0.2); };
const hit = (at: number, gain: number) => { add(at, 0.6, time => Math.tanh(2.2 * Math.sin(2 * Math.PI * (38 * time + 18 * (1 - Math.exp(-time * 22))))) * Math.exp(-time * 6), gain); let lp = 0; add(at, 0.18, time => { const n = noise(); lp += (n - lp) * 0.5; return lp * Math.exp(-time * 24); }, gain * 0.6, 0, 0.5); };
const boom = (at: number, gain: number) => { hit(at, gain); add(at, 2.6, time => Math.sin(2 * Math.PI * (30 * time + 30 * (1 - Math.exp(-time * 3)))) * Math.exp(-time * 1.6), gain * 0.8); let lp = 0; add(at, 1.8, time => { lp += (noise() - lp) * (0.02 + 0.3 * Math.exp(-time * 3)); return lp * Math.exp(-time * 2.2); }, gain * 0.7, 0, 0.8); };
const click = (at: number, gain = 0.5) => add(at, 0.03, time => (Math.sin(2 * Math.PI * 2400 * time) + noise() * 0.5) * Math.exp(-time * 200), gain);
const key = (at: number, gain: number) => { const f = 1800 + noise() * 600; add(at, 0.025, time => (noise() * 0.7 + Math.sin(2 * Math.PI * f * time) * 0.3) * Math.exp(-time * 260), gain, noise() * 0.3); };
const tick = (at: number, gain: number) => add(at, 0.08, time => Math.sin(2 * Math.PI * 1320 * time) * Math.exp(-time * 60), gain, 0, 0.3);
function chime(at: number, gain = 0.2) { [86, 93, 98].forEach((note, i) => bell(at + i * 0.07, note, gain * (1 - i * 0.2), i % 2 ? 0.3 : -0.3)); }

const CHORDS = [[50, 57, 62, 65], [46, 53, 58, 62], [53, 57, 60, 65], [48, 55, 60, 64]];
const ROOTS = [38, 34, 41, 36];
const inSection = (beat: number, [a, b]: readonly [number, number]) => beat >= a && beat < b;
type Mix = { kick: number; clap: number; hat: number; bass: number; arp: number; pad: number; stab: number; sub: number };
const silent: Mix = { kick: 0, clap: 0, hat: 0, bass: 0, arp: 0, pad: 0, stab: 0, sub: 0 };
function mixAt(beat: number): Mix {
  if (inSection(beat, SECTIONS.intro)) return { ...silent, pad: beat < 12 ? 0.5 : 0.8, sub: beat >= 4 && beat < 12 ? 1 : 0, hat: beat >= 8 && beat < 11.5 ? 0.6 : 0 };
  if (inSection(beat, SECTIONS.reveal)) return { ...silent, pad: 1.1, arp: 0.7 };
  if (inSection(beat, SECTIONS.groove)) return { kick: 1, clap: 1, hat: 1, bass: 1, arp: 0.9, pad: 0.6, stab: 0.7, sub: 0 };
  if (inSection(beat, SECTIONS.call)) {
    const local = beat - START.call;
    if (local < 8) return { ...silent, pad: 0.7 };
    if (local < 31.8) return { ...silent, pad: 0.6, arp: 0.4 };
    if (local < 70) return { kick: 0.55, clap: 0, hat: 0.6, bass: 0.55, arp: 0.6, pad: 0.5, stab: 0, sub: 0 };
    return { ...silent, pad: 0.9, arp: 0.7, hat: 0.4 };
  }
  if ((beat >= START.artifact + 5.2 && beat < START.artifact + 8.8) || (beat >= START.artifact + 18.4 && beat < START.artifact + 19.8)) return { ...silent, pad: 0.6, arp: 1, hat: 0.8 };
  if (inSection(beat, SECTIONS.groove2)) return { kick: 1, clap: 1, hat: 1, bass: 1, arp: 1, pad: 0.6, stab: 0.8, sub: 0 };
  if (inSection(beat, SECTIONS.breakdown)) {
    if (beat >= START.privacy + 29) return { ...silent, pad: 0.6, arp: 1.1, hat: 1 };
    return { ...silent, pad: 1, arp: beat >= START.privacy + 5 ? 0.5 : 0, sub: beat >= START.privacy + 3 && beat < START.privacy + 15 ? 0.7 : 0 };
  }
  if (inSection(beat, SECTIONS.drop)) {
    const install = beat >= START.install;
    if (install && beat >= START.install + 10) return { ...silent, pad: 0.8, arp: 0.9, hat: 0.8 };
    return { kick: 1.1, clap: 1.1, hat: 1.3, bass: 1.1, arp: 1.1, pad: 0.7, stab: install ? 0.6 : 1.2, sub: 0 };
  }
  return silent;
}

const pulses: number[] = [];
const END_MUSIC = START.end;
for (let bar = 0; bar * 4 < END_MUSIC; bar++) {
  const barBeat = bar * 4, chord = CHORDS[bar % 4], root = ROOTS[bar % 4];
  const m0 = mixAt(barBeat);
  if (m0.pad) pad(sec(barBeat), sec(4), chord, 0.014 * m0.pad);
  for (let step = 0; step < 16; step++) {
    const beat = barBeat + step / 4, at = sec(beat), m = mixAt(beat);
    if (beat >= END_MUSIC) break;
    if (step % 4 === 0 && m.kick) { kick(at, 0.7 * m.kick); pulses.push(at); }
    if (step % 8 === 0 && m.sub) sub(at, 0.55 * m.sub);
    if (step % 8 === 4 && m.sub) sub(at + 0.12, 0.3 * m.sub);
    if (step % 8 === 4 && m.clap) clap(at, 0.24 * m.clap);
    if (step % 4 === 2 && m.hat) hat(at, 0.16 * m.hat, step % 8 === 2 ? -0.25 : 0.25);
    if (step % 2 === 1 && m.hat) hat(at, 0.06 * m.hat, 0.35, 140);
    if (step % 4 !== 0 && m.bass) bass(at, root + (step % 8 === 7 ? 12 : 0), sec(0.22), 0.24 * m.bass);
    if ([3, 6, 10, 14].includes(step) && m.stab) stab(at, chord.map(note => note + 12), 0.028 * m.stab);
    if (m.arp) {
      const pattern = [0, 2, 3, 1, 2, 3, 1, 3, 0, 3, 2, 1, 3, 2, 1, 2], note = chord[pattern[step]] + 12;
      pluck(at, note, 0.05 * m.arp, step % 2 ? 0.4 : -0.4);
    }
  }
}

const envelope = new Float32Array(LENGTH).fill(1);
for (const at of pulses) {
  const first = Math.round(at * RATE), span = RATE * BEAT;
  for (let i = 0; i < span && first + i < LENGTH; i++) envelope[first + i] = Math.min(envelope[first + i], 0.45 + 0.55 * Math.min(1, i / (span * 0.75)));
}
const duck = new Float32Array(LENGTH).fill(1);
for (const cue of VOICE_CUES) {
  const from = Math.round((sec(cue.at) - 0.15) * RATE), to = Math.round((sec(cue.at) + voice[cue.id].seconds + 0.25) * RATE);
  for (let i = Math.max(0, from - RATE * 0.3); i < Math.min(LENGTH, to + RATE * 0.5); i++) {
    const edge = i < from ? (from - i) / (RATE * 0.3) : i > to ? (i - to) / (RATE * 0.5) : 0;
    duck[i] = Math.min(duck[i], 0.2 + 0.8 * Math.min(1, edge));
  }
}
for (let i = 0; i < LENGTH; i++) { const g = envelope[i] * duck[i]; left[i] *= g; right[i] *= g; sendL[i] *= g; sendR[i] *= g; }

const [streetFrom, streetTo] = CUES.street.map(sec);
let rumble = 0, hiss = 0;
add(streetFrom, streetTo - streetFrom, time => {
  const fade = Math.min(1, time / 1.5, (streetTo - streetFrom - time) / 1.5);
  rumble += (noise() - rumble) * 0.004; hiss += (noise() - hiss) * 0.08;
  const car = Math.max(0, Math.sin(time * 0.37)) ** 6 * 0.6 + Math.max(0, Math.sin(time * 0.23 + 2)) ** 8 * 0.5;
  return fade * (rumble * (2.2 + car * 3) + hiss * 0.05);
}, 0.5);
for (const step of [1.1, 2.9, 4.6]) add(streetFrom + step, 0.06, time => noise() * Math.exp(-time * 70), 0.06, -0.2);
for (const at of CUES.ring.map(sec)) add(at, 1.6, time => (Math.sin(2 * Math.PI * 440 * time) + Math.sin(2 * Math.PI * 480 * time)) * 0.5 * Math.min(1, time * 60, (1.6 - time) * 60), 0.06);
[79, 86, 91].forEach((note, i) => bell(sec(CUES.connect) + i * 0.06, note, 0.06, i % 2 ? 0.3 : -0.3));
[91, 84].forEach((note, i) => bell(sec(CUES.hangup) + i * 0.09, note, 0.06));


for (const [from, to] of CUES.typing) for (let at = sec(from); at < sec(to); at += 0.045 + Math.abs(noise()) * 0.05) key(at, 0.28);
for (const beat of CUES.ticks) tick(sec(beat), 0.12);
for (const beat of CUES.whooshes) whoosh(sec(beat), 0.32);
for (const [from, to] of CUES.risers) { riser(sec(from), sec(to), 0.45); snareRoll(sec(to), Math.min(2, (to - from) / 2), 0.12); }
for (const beat of CUES.hits) hit(sec(beat), 0.55);
for (const beat of CUES.stamps) { hit(sec(beat), 0.7); clap(sec(beat), 0.35, 0.6); }
for (const beat of CUES.booms) boom(sec(beat), 0.9);
for (const beat of CUES.clicks) { click(sec(beat), 0.7); hit(sec(beat), 0.25); }
for (const beat of CUES.chimes) chime(sec(beat), 0.07);

const finale = sec(START.end);
pad(finale, sec(20), [38, 50, 57, 62, 65, 69, 74], 0.04, 0.02);
[74, 77, 81, 86, 89].forEach((note, i) => bell(finale + sec(1.5 + i * 0.5), note, 0.07, i % 2 ? 0.35 : -0.35));
[62, 69, 74].forEach((note, i) => bell(finale + sec(8 + i * 0.75), note, 0.05, i % 2 ? -0.3 : 0.3));

const echo = Math.round(sec(0.75) * RATE), echo2 = Math.round(sec(0.5) * RATE);
const wetL = new Float32Array(LENGTH), wetR = new Float32Array(LENGTH);
for (let i = 0; i < LENGTH; i++) {
  wetL[i] = sendL[i] + (i >= echo ? wetR[i - echo] * 0.42 : 0);
  wetR[i] = sendR[i] + (i >= echo2 ? wetL[i - echo2] * 0.38 : 0);
}
const combs = [1557, 1617, 1491, 1422, 1277, 1356].map(n => ({ n, buf: new Float32Array(n), i: 0 }));
let lpVerb = 0;
for (let i = 0; i < LENGTH; i++) {
  const input = (sendL[i] + sendR[i]) * 0.5;
  let out = 0;
  for (const comb of combs) { const y = comb.buf[comb.i]; comb.buf[comb.i] = input + y * 0.8; comb.i = (comb.i + 1) % comb.n; out += y; }
  lpVerb += (out - lpVerb) * 0.3;
  left[i] += wetL[i] * 0.35 + lpVerb * 0.06;
  right[i] += wetR[i] * 0.35 + lpVerb * 0.06;
}

const data = Buffer.alloc(LENGTH * 4);
const fadeFrom = sec(TOTAL_BEATS - 2.5) * RATE;
for (let i = 0; i < LENGTH; i++) {
  const fade = i < fadeFrom ? 1 : Math.max(0, 1 - (i - fadeFrom) / (sec(2.5) * RATE));
  data.writeInt16LE(Math.round(Math.tanh(left[i] * 1.1) * fade * 30000), i * 4);
  data.writeInt16LE(Math.round(Math.tanh(right[i] * 1.1) * fade * 30000), i * 4 + 2);
}
const header = Buffer.alloc(44);
header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVEfmt ", 8); header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22); header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 4, 28);
header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(data.length, 40);
mkdirSync("public", { recursive: true });
writeFileSync("public/moneo-launch-track.wav", Buffer.concat([header, data]));
console.log(`Wrote public/moneo-launch-track.wav, ${(LENGTH / RATE).toFixed(1)}s`);
