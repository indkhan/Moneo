import { Composition } from "remotion";
import { Launch } from "./launch/Launch";
import { BEAT, FPS, TOTAL_BEATS } from "./launch/timeline";

export const Root = () => <Composition id="MoneoLaunch" component={Launch} durationInFrames={Math.round(TOTAL_BEATS * BEAT * FPS)} fps={FPS} width={1920} height={1080} defaultProps={{ withAudio: true }} />;
