import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import fs from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = resolve(import.meta.dirname, "..", "..");
const cache = join(root, "desktop", ".cache");
const out = join(root, "desktop", ".build");

const PLATFORMS = {
  "win-x64": { os: "win32", arch: "x64", exe: ".exe", postgres: "x86_64-pc-windows-msvc", mkcert: "windows-amd64.exe" },
  "mac-arm64": { os: "darwin", arch: "arm64", exe: "", postgres: "aarch64-apple-darwin", mkcert: "darwin-arm64" },
  "mac-x64": { os: "darwin", arch: "x64", exe: "", postgres: "x86_64-apple-darwin", mkcert: "darwin-amd64" },
  "linux-x64": { os: "linux", arch: "x64", exe: "", postgres: "x86_64-unknown-linux-gnu", mkcert: "linux-amd64" },
};

export const PINS = {
  postgres: {
    version: "17.11", release: "17.11.1", license: "PostgreSQL",
    url: target => `https://github.com/theseus-rs/postgresql-binaries/releases/download/17.11.1/postgresql-17.11.1-${target}.tar.gz`,
    sha256: {
      "win-x64": "9855f1b2a9acf127e148fbdd929ef118bfe2fc095c9358a7da74bdc02cedfc27",
      "mac-arm64": "f4b2ff0587d80b6f22bf09ec2d133a3c2949b6423318d3fed0f4ddddddf2f004",
      "mac-x64": "edb44b25cf8bffec60fa300fbe100fa4238bf2cab4f4bd98d4b7255c61780df3",
      "linux-x64": "aa8e2e97574bd789119ac01f1dddcd7a038c84e5c308d7b753018618258f0fbd",
    },
  },
  mkcert: {
    version: "v1.4.4", license: "BSD-3-Clause",
    url: asset => `https://github.com/FiloSottile/mkcert/releases/download/v1.4.4/mkcert-v1.4.4-${asset}`,
    sha256: {
      "win-x64": "d2660b50a9ed59eada480750561c96abc2ed4c9a38c6a24d93e30e0977631398",
      "mac-arm64": "c8af0df44bce04359794dad8ea28d750437411d632748049d08644ffb66a60c6",
      "mac-x64": "a32dfab51f1845d51e810db8e47dcf0e6b51ae3422426514bf5a2b8302e97d4e",
      "linux-x64": "6d31c65b03972c6dc4a14ab429f2928300518b26503f58723e532d1b0a3bbb52",
    },
  },
  vcruntime: {
    version: "14.44.35211.0",
    url: "https://download.visualstudio.microsoft.com/download/pr/e9604e21-4b79-4096-a4b3-1b63d4b55b4d/CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B/VC_redist.x64.exe",
    sha256: "cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b",
    files: {
      "vcruntime140.dll": "d5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066",
      "vcruntime140_1.dll": "1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f",
      "msvcp140.dll": "0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9",
    },
  },
};

const POSTGRES_PROGRAMS = new Set(["postgres", "initdb", "pg_ctl", "pg_dump", "pg_dumpall", "pg_restore", "psql",
  "pg_isready", "pg_controldata", "pg_resetwal", "pg_upgrade", "pg_checksums"]);

function args() {
  const platforms = [], skip = new Set();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--platform") platforms.push(...argv[++i].split(","));
    else if (argv[i] === "--skip") argv[++i].split(",").forEach(part => skip.add(part));
    else throw new Error(`Unknown argument ${argv[i]}`);
  }
  if (!platforms.length) platforms.push(hostPlatform());
  for (const platform of platforms) if (!PLATFORMS[platform]) throw new Error(`Unknown platform ${platform}; use ${Object.keys(PLATFORMS).join(", ")}`);
  return { platforms, skip };
}

function hostPlatform() {
  const name = Object.entries(PLATFORMS).find(([, p]) => p.os === process.platform && p.arch === process.arch)?.[0];
  if (!name) throw new Error(`No Moneo Desktop backend for ${process.platform}-${process.arch}`);
  return name;
}

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${commandArgs.join(" ")} exited with ${result.status}`);
}

async function sha256(file) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

async function download(url, expected, name) {
  const file = join(cache, "downloads", name);
  if (existsSync(file) && await sha256(file) === expected) return file;
  await fs.mkdir(dirname(file), { recursive: true });
  console.log(`Downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const partial = `${file}.partial`;
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
  const actual = await sha256(partial);
  if (actual !== expected) { await fs.rm(partial, { force: true }); throw new Error(`${name}: sha256 ${actual}, expected ${expected}`); }
  await fs.rename(partial, file);
  return file;
}

async function extract(archive, dest) {
  await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(dest, { recursive: true });
  if (process.platform === "win32") run(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", archive, "-C", dest]);
  else if (archive.endsWith(".zip") && process.platform === "linux") run("unzip", ["-q", archive, "-d", dest]);
  else run("tar", ["-xf", archive, "-C", dest]);
}

async function single(dir) {
  const entries = await fs.readdir(dir);
  return entries.length === 1 ? join(dir, entries[0]) : dir;
}

async function remove(path) { await fs.rm(path, { recursive: true, force: true }); }

async function size(path) {
  const stat = await fs.lstat(path);
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const entry of await fs.readdir(path)) total += await size(join(path, entry));
  return total;
}
const mb = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function postgres(platform, target) {
  const p = PLATFORMS[platform];
  const archive = await download(PINS.postgres.url(p.postgres), PINS.postgres.sha256[platform], `postgresql-${PINS.postgres.release}-${p.postgres}.tar.gz`);
  if (process.platform === "win32" && p.os !== "win32") {
    console.warn(`Skipping PostgreSQL for ${platform}: its archive (verified) has symlinks; build it on a macOS or Linux host.`);
    return;
  }
  const work = join(cache, "work", `postgres-${platform}`);
  await extract(archive, work);
  const src = await single(work);
  await remove(join(src, "include"));
  await remove(join(src, "share", "doc"));
  for (const entry of await fs.readdir(join(src, "bin"))) {
    const base = entry.replace(/\.exe$/i, "");
    const program = p.exe ? entry.toLowerCase().endsWith(".exe") : true;
    if ((program && !POSTGRES_PROGRAMS.has(base)) || /python|^DLLs$|^Lib$/i.test(entry)) await remove(join(src, "bin", entry));
  }
  for (const entry of await fs.readdir(join(src, "lib"))) {
    if (/\.(a|lib)$|^pgxs$|^pkgconfig$|python|^llvmjit|^bitcode$|libLLVM/i.test(entry)) await remove(join(src, "lib", entry));
  }
  await remove(join(target, "postgres"));
  await fs.rename(src, join(target, "postgres"));
  await remove(work);
}

async function mkcert(platform, target) {
  const p = PLATFORMS[platform];
  const file = await download(PINS.mkcert.url(p.mkcert), PINS.mkcert.sha256[platform], `mkcert-${PINS.mkcert.version}-${p.mkcert}`);
  await fs.copyFile(file, join(target, `mkcert${p.exe}`));
  await fs.chmod(join(target, `mkcert${p.exe}`), 0o755);
}

async function embeddedCabinets(file) {
  const bytes = await fs.readFile(file);
  const cabinets = [];
  for (let at = bytes.indexOf("MSCF"); at >= 0; at = bytes.indexOf("MSCF", at + 4)) {
    const length = bytes.readUInt32LE(at + 8);
    if (bytes.readUInt32LE(at + 4) !== 0 || bytes[at + 25] !== 1 || bytes[at + 24] !== 3 || length < 64 || at + length > bytes.length) continue;
    cabinets.push(bytes.subarray(at, at + length));
    at += length - 4;
  }
  return cabinets;
}

async function extractCabinet(bytes, dest) {
  await fs.mkdir(dest, { recursive: true });
  const file = `${dest}.cab`;
  await fs.writeFile(file, bytes);
  if (process.platform === "win32") run(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", file, "-C", dest]);
  else run(process.platform === "linux" ? "bsdtar" : "tar", ["-xf", file, "-C", dest]);
}

async function vcRuntime(platform, target) {
  if (PLATFORMS[platform].os !== "win32") return;
  const pin = PINS.vcruntime;
  const bundle = await download(pin.url, pin.sha256, `VC_redist.x64-${pin.version}.exe`);
  const work = join(cache, "work", "vc-redist");
  await remove(work);
  const [ux, attached] = await embeddedCabinets(bundle);
  if (!attached) throw new Error("VC_redist.x64.exe: payload container not found");
  await extractCabinet(ux, join(work, "ux"));
  const manifest = await fs.readFile(join(work, "ux", "0"), "utf8");
  const payload = name => manifest.match(new RegExp(`<Payload [^>]*FilePath="${name.replaceAll("\\", "\\\\")}"[^>]*SourcePath="([^"]+)"`))?.[1];
  const cab = payload("packages\\vcRuntimeMinimum_amd64\\cab1.cab"), license = payload("license.rtf");
  if (!cab || !license) throw new Error("VC_redist.x64.exe: runtime cabinet or license not found in the bundle manifest");
  await extractCabinet(attached, join(work, "attached"));
  await extractCabinet(await fs.readFile(join(work, "attached", cab)), join(work, "runtime"));
  const dir = join(target, "postgres", "bin");
  for (const [name, expected] of Object.entries(pin.files)) {
    const from = join(work, "runtime", `${name}_amd64`);
    const actual = await sha256(from);
    if (actual !== expected) throw new Error(`${name} from VC_redist: sha256 ${actual}, expected ${expected}`);
    await fs.copyFile(from, join(dir, name));
  }
  await fs.copyFile(join(work, "ux", license), join(dir, "VC_RUNTIME_LICENSE.rtf"));
  await remove(work);
}

async function syncSql() {
  for (const [from, to] of [[join(root, "supabase", "migrations"), join(out, "migrations")], [join(root, "desktop", "bootstrap"), join(out, "bootstrap")]]) {
    await remove(to);
    await fs.cp(from, to, { recursive: true });
  }
}

const { platforms, skip } = args();
await syncSql();
for (const platform of platforms) {
  const target = join(out, "backend", platform);
  await fs.mkdir(target, { recursive: true });
  console.log(`\n== ${platform}`);
  if (!skip.has("postgres")) await postgres(platform, target);
  if (!skip.has("mkcert")) await mkcert(platform, target);
  if (!skip.has("vcruntime")) await vcRuntime(platform, target);
  const manifest = {
    platform,
    postgres: { version: PINS.postgres.version, release: PINS.postgres.release, sha256: PINS.postgres.sha256[platform] },
    mkcert: { version: PINS.mkcert.version, sha256: PINS.mkcert.sha256[platform] },
    ...(PLATFORMS[platform].os === "win32" ? { vcruntime: { version: PINS.vcruntime.version, sha256: PINS.vcruntime.sha256 } } : {}),
  };
  await fs.writeFile(join(target, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const part of ["postgres", `mkcert${PLATFORMS[platform].exe}`])
    if (existsSync(join(target, part))) console.log(`  ${part}: ${mb(await size(join(target, part)))}`);
  console.log(`  total: ${mb(await size(target))}`);
}
