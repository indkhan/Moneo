import path from "node:path";
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";

const [label, ...rest] = process.argv.slice(2);
const beats = rest.map(Number);
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
const inputProps = { withAudio: false };
const composition = await selectComposition({ serveUrl, id: "MoneoLaunch", inputProps });
for (const beat of beats) {
  const frame = Math.round(beat * 0.5 * composition.fps);
  await renderStill({ composition, serveUrl, frame, inputProps, output: `out/stills/${label}/b${String(beat).replace(".", "_")}.jpg`, imageFormat: "jpeg", jpegQuality: 80 });
  console.log(`beat ${beat}`);
}
