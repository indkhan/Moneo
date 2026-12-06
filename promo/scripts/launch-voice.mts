import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { KokoroTTS } from "kokoro-js";
import { pipeline } from "@huggingface/transformers";
import { LINES, VOICES, type LineId } from "../src/launch/lines.ts";

mkdirSync("public/voice", { recursive: true });
const timingFile = "src/launch/voice.json";
type Timing = { text: string; voice: string; seconds: number; words: { word: string; start: number; end: number }[]; level: number[] };
const timing: Record<string, Timing> = existsSync(timingFile) ? JSON.parse(readFileSync(timingFile, "utf8")) : {};

const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "fp32", device: "cpu" });
const listen = await pipeline("automatic-speech-recognition", "onnx-community/whisper-base_timestamped", { dtype: "fp32" });

function trimSilence(samples: Float32Array, rate: number) {
  const loud = (i: number) => Math.abs(samples[i]) > 0.01;
  let a = 0, b = samples.length - 1;
  while (a < b && !loud(a)) a++;
  while (b > a && !loud(b)) b--;
  return samples.slice(Math.max(0, a - rate * 0.03), Math.min(samples.length, b + rate * 0.08));
}

function wav(samples: Float32Array, rate: number) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32000), i * 2));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVEfmt ", 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function resample(samples: Float32Array, from: number, to: number) {
  const out = new Float32Array(Math.floor(samples.length * to / from));
  for (let i = 0; i < out.length; i++) { const x = i * from / to, j = Math.floor(x), f = x - j; out[i] = (samples[j] ?? 0) * (1 - f) + (samples[j + 1] ?? 0) * f; }
  return out;
}

for (const [id, line] of Object.entries(LINES) as [LineId, (typeof LINES)[LineId]][]) {
  const { voice, speed } = VOICES[line.who];
  if (existsSync(`public/voice/${id}.wav`) && timing[id]?.text === line.text && timing[id]?.voice === voice) continue;
  const audio = await tts.generate(line.text, { voice: voice as never, speed });
  const samples = trimSilence(audio.audio as Float32Array, audio.sampling_rate);
  writeFileSync(`public/voice/${id}.wav`, wav(samples, audio.sampling_rate));
  const heard = await listen(resample(samples, audio.sampling_rate, 16000), { return_timestamps: "word" }) as { chunks: { text: string; timestamp: [number, number | null] }[] };
  const seconds = samples.length / audio.sampling_rate;
  const words = heard.chunks.map(chunk => ({ word: chunk.text.trim(), start: chunk.timestamp[0], end: chunk.timestamp[1] ?? seconds }));
  timing[id] = { text: line.text, voice, seconds, words, level: [] };
  console.log(`${id}: ${seconds.toFixed(2)}s · ${words.map(w => w.word).join(" ")}`);
  writeFileSync(timingFile, JSON.stringify(timing, null, 1));
}

const FRAME = 1 / 60;
for (const id of Object.keys(LINES)) {
  const file = readFileSync(`public/voice/${id}.wav`);
  const rate = file.readUInt32LE(24), count = (file.length - 44) / 2, step = Math.round(rate * FRAME);
  const level: number[] = [];
  for (let start = 0; start < count; start += step) {
    let sum = 0;
    for (let i = start; i < Math.min(count, start + step); i++) { const v = file.readInt16LE(44 + i * 2) / 32768; sum += v * v; }
    level.push(Math.round(Math.min(1, Math.sqrt(sum / step) * 5) * 100) / 100);
  }
  timing[id].level = level;
}
writeFileSync(timingFile, JSON.stringify(timing));
console.log("levels written");
