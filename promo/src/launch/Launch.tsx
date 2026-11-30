import type { ComponentType } from "react";
import { AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Grain, Vignette } from "./fx";
import { VoiceTrack } from "./voice";
import { c } from "./theme";
import { BEAT, SCENES, START, type SceneName } from "./timeline";
import { Hook, Reveal } from "./scenes/Opening";
import { NetWorth } from "./scenes/NetWorth";
import { Ask } from "./scenes/Ask";
import { Call } from "./scenes/Call";
import { Artifact } from "./scenes/Artifact";
import { Wealth } from "./scenes/Wealth";
import { Privacy } from "./scenes/Privacy";
import { Wall } from "./scenes/Wall";
import { Install, End } from "./scenes/Closing";

const VIEWS: Record<SceneName, ComponentType> = { hook: Hook, reveal: Reveal, networth: NetWorth, ask: Ask, call: Call, artifact: Artifact, wealth: Wealth, privacy: Privacy, wall: Wall, install: Install, end: End };

function Pulse({ children }: { children: React.ReactNode }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const beats = frame / fps / BEAT;
  const on = (beats >= START.networth && beats < START.call) || (beats >= START.artifact && beats < START.privacy) || (beats >= START.wall && beats < START.end);
  return <AbsoluteFill style={{ transform: `scale(${on ? 1 + 0.006 * Math.exp(-(beats % 1) * 7) : 1})` }}>{children}</AbsoluteFill>;
}

export function Launch({ withAudio = true }: { withAudio?: boolean }) {
  const { fps } = useVideoConfig();
  const frames = (beats: number) => Math.round(beats * BEAT * fps);
  return <AbsoluteFill style={{ background: c.ink }}>
    <Pulse>
      {SCENES.map(([name, beats]) => {
        const View = VIEWS[name];
        return <Sequence key={name} from={frames(START[name])} durationInFrames={frames(beats)} name={name}><View /></Sequence>;
      })}
    </Pulse>
    <Vignette strength={0.6} />
    <Grain opacity={0.06} />
    {withAudio && <Audio src={staticFile("moneo-launch-track.wav")} />}
    {withAudio && <VoiceTrack />}
  </AbsoluteFill>;
}
