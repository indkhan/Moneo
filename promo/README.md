# Moneo launch video

A 108-second launch film for Moneo v0.5.0, made with [Remotion](https://www.remotion.dev). Every screen is redrawn in code and every figure is sample data, so nothing here comes from a real person's finances. The soundtrack is synthesized from code too, so the video carries no licensed music.

```sh
cd promo
npm ci
npm run render        # writes public/moneo-launch-track.wav, then out/moneo-launch.mp4
npm run dev           # opens Remotion Studio to scrub the timeline
npm run stills -- check 30 60 90   # renders stills at those beats to out/stills/check/
```

- `src/launch/timeline.ts` holds the timing for both picture and sound (120 BPM, counted in beats). Retiming a scene there moves its sound cues with it.
- `src/launch/data.ts` holds the sample household: balances, budgets, holdings, goals and November's spending.
- `src/launch/scenes/` holds one file per part of the film.
- `scripts/launch-audio.mts` synthesizes the score, hits, typing and whooshes from the timeline's cues.
