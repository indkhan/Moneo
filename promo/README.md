# Moneo launch video

A 160-second launch film for Moneo v0.5.0, made with [Remotion](https://www.remotion.dev). Every screen is redrawn in code and every figure is sample data, so nothing here comes from a real person's finances. Everything you hear is made on this computer: the voices come from the open Kokoro text-to-speech model (with local Whisper for word timing, so captions light up as each word is spoken), and the score is synthesized from code, so the video carries no licensed audio and needs no API key.

```sh
cd promo
npm ci
npm run render        # voices (first run downloads the Kokoro and Whisper models), score, then out/moneo-launch.mp4
npm run dev           # opens Remotion Studio to scrub the timeline
npm run stills -- check 30 60 90   # renders stills at those beats to out/stills/check/
```

- `src/launch/timeline.ts` holds the timing for both picture and sound (120 BPM, counted in beats). Retiming a scene there moves its sound cues with it.
- `src/launch/data.ts` holds the sample household: balances, budgets, holdings, goals and November's spending.
- `src/launch/scenes/` holds one file per part of the film.
- `src/launch/lines.ts` holds every spoken line; `npm run voice` regenerates changed lines and their word timing in `src/launch/voice.json`.
- `scripts/launch-audio.mts` synthesizes the score, hits, typing and whooshes from the timeline's cues.
