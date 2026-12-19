import type { LineId } from "./lines";

export const FPS = 60;
export const BPM = 120;
export const BEAT = 60 / BPM;

export const SCENES = [
  ["hook", 16],
  ["reveal", 14],
  ["networth", 20],
  ["ask", 38],
  ["call", 85],
  ["artifact", 42],
  ["wealth", 16],
  ["privacy", 33],
  ["wall", 16],
  ["install", 14],
  ["end", 24],
] as const;

export type SceneName = (typeof SCENES)[number][0];

export const START = {} as Record<SceneName, number>;
let at = 0;
for (const [name, beats] of SCENES) { START[name] = at; at += beats; }
export const TOTAL_BEATS = at;

export const HOOK = { typeFrom: 0.5, typeTo: 3.2, slams: [4, 5, 6, 7], windowsFrom: 8, implode: 11.5, question: 12.5 };
export const REVEAL = { vo: 1.5, word: 1.6, tagline: 4.1, chip: 9, dive: 12.4, end: 14 };
export const NETWORTH = { count: [1, 5] as const, chart: [2, 6.5] as const, delta: 5.2, build: 7, vo: 7.6, caption: 8.6, out: 18 };
export const ASK = {
  title: 0, intro: 1.8, type: [2, 4.6] as const, send: 4.7, tools: [5.6, 6.3, 7], toolsDone: [6.6, 7.3, 8], answer: [8.2, 11] as const,
  card: 11.5, cursor: 12.6, click: 14.2, toast: 14.4, vo: 15,
  type2: [23.5, 25.1] as const, send2: 25.2, order: 26, vo2: 26.6, out: 36.5,
};
export const CALL = {
  intro: 0.4, tap: 4, ring: [4.6, 6.6] as const, connect: 7.2,
  q1: 8, ack: 14.6, q2: 17.4, q3: 23.4, tasks: [14.2, 22.8, 31.1],
  japan: 31.8, groceries: 44, subs: 54.6, thanks: 68.4, hangup: 71, map: 71.1, vo: 72.2, out: 83.5,
};
export const CALL_DONE = [CALL.groceries, CALL.subs, CALL.japan];
export const ARTIFACT = {
  title: 0, intro: 1.8, type: [2, 4.8] as const, build: [5.2, 8.6] as const, vo: 5.6, reveal: 8.8, tour: [9.4, 15.2] as const,
  prompt2: 15.4, type2: [16, 18.2] as const, build2: [18.4, 19.6] as const, reveal2: 19.8, radarVo: 20.2, toggle: 25.4,
  pin: 30.4, land: 32.2, vo2: 31, out: 40.5,
};
export const WEALTH = { holdings: 0.5, vo: 0.8, plan: 8, vo2: 8.3, out: 15 };
export const PRIVACY = { intro: 0.3, laptop: 3.5, vo: 4, threats: 5, blocks: [6.5, 7.25, 8], allowed: 11, stamps: [16, 18.5, 21, 24.2], together: 26.5, riser: [29, 33] as const };
export const WALL_STEP = 0.5;
export const INSTALL = { steps: [0.5, 2, 2.9], vo: 0.5, bar: [3.5, 7] as const, lines: [7.5, 8.5, 9.5], out: 13.4 };
export const END = { logo: 0.25, vo: 1.5, word: 1.5, tagline: 2.4, tagline2: 3.5, cta: 5.2, footer: 6 };

export const WALL_WORDS = [
  "Bank sync", "CSV & Excel imports", "Undo everything", "Budgets", "Recurring bills", "Goals",
  "Cash forecast", "Scalable Capital", "Voice calls", "Artifacts", "Home widgets", "Agent reviews",
  "Shared spending", "Multi-currency", "Phone access", "Ctrl K",
];

const at0 = (scene: SceneName, beat: number) => START[scene] + beat;

export const VOICE_CUES: { id: LineId; at: number }[] = [
  { id: "hookAsk", at: at0("hook", HOOK.typeFrom) },
  { id: "hookTurn", at: at0("hook", HOOK.question) },
  { id: "reveal", at: at0("reveal", REVEAL.vo) },
  { id: "nwVo", at: at0("networth", NETWORTH.vo) },
  { id: "askIntro", at: at0("ask", ASK.intro) },
  { id: "askVo", at: at0("ask", ASK.vo) },
  { id: "askBuyVo", at: at0("ask", ASK.vo2) },
  { id: "callIntro", at: at0("call", CALL.intro) },
  { id: "callQ1", at: at0("call", CALL.q1) },
  { id: "callAck", at: at0("call", CALL.ack) },
  { id: "callQ2", at: at0("call", CALL.q2) },
  { id: "callQ3", at: at0("call", CALL.q3) },
  { id: "callJapan", at: at0("call", CALL.japan) },
  { id: "callGroceries", at: at0("call", CALL.groceries) },
  { id: "callSubs", at: at0("call", CALL.subs) },
  { id: "callThanks", at: at0("call", CALL.thanks) },
  { id: "callVo", at: at0("call", CALL.vo) },
  { id: "artIntro", at: at0("artifact", ARTIFACT.intro) },
  { id: "artBuild", at: at0("artifact", ARTIFACT.vo) },
  { id: "artRadar", at: at0("artifact", ARTIFACT.radarVo) },
  { id: "artPin", at: at0("artifact", ARTIFACT.vo2) },
  { id: "wealthGrow", at: at0("wealth", WEALTH.vo) },
  { id: "wealthPlan", at: at0("wealth", WEALTH.vo2) },
  { id: "privIntro", at: at0("privacy", PRIVACY.intro) },
  { id: "privBody", at: at0("privacy", PRIVACY.vo) },
  { id: "stamp1", at: at0("privacy", PRIVACY.stamps[0]) },
  { id: "stamp2", at: at0("privacy", PRIVACY.stamps[1]) },
  { id: "stamp3", at: at0("privacy", PRIVACY.stamps[2]) },
  { id: "stamp4", at: at0("privacy", PRIVACY.stamps[3]) },
  { id: "install", at: at0("install", INSTALL.vo) },
  { id: "end", at: at0("end", END.vo) },
];

export const CUES = {
  hits: [
    ...HOOK.slams.map(b => at0("hook", b)),
    at0("networth", NETWORTH.build), at0("ask", ASK.title), at0("ask", ASK.card), at0("ask", ASK.order),
    at0("call", CALL.connect), at0("artifact", 0), at0("artifact", ARTIFACT.reveal2), at0("artifact", ARTIFACT.land),
    at0("wealth", 0), at0("wealth", WEALTH.plan),
    ...WALL_WORDS.map((_, i) => at0("wall", i * WALL_STEP)).filter((_, i) => i % 2 === 0), at0("wall", WALL_WORDS.length * WALL_STEP),
    at0("install", 0),
  ],
  booms: [at0("reveal", 0), at0("artifact", ARTIFACT.reveal), at0("wall", 0), at0("end", 0)],
  whooshes: [
    at0("hook", HOOK.implode), at0("reveal", REVEAL.dive), at0("networth", NETWORTH.out), at0("ask", ASK.out),
    at0("call", CALL.map), at0("call", CALL.out), at0("artifact", ARTIFACT.prompt2), at0("artifact", ARTIFACT.pin), at0("artifact", ARTIFACT.out), at0("wealth", WEALTH.plan - 0.3),
    at0("wealth", WEALTH.out), at0("install", INSTALL.out),
  ],
  clicks: [at0("ask", ASK.click), at0("ask", ASK.send), at0("ask", ASK.send2), at0("artifact", ARTIFACT.toggle), at0("artifact", ARTIFACT.pin), at0("call", CALL.tap), at0("call", CALL.hangup)],
  chimes: [at0("ask", ASK.toast), ...CALL_DONE.map(b => at0("call", b)), at0("artifact", ARTIFACT.toggle + 0.3), at0("artifact", ARTIFACT.land), at0("install", INSTALL.bar[1])],
  typing: [[at0("hook", HOOK.typeFrom), at0("hook", HOOK.typeTo)], [at0("ask", ASK.type[0]), at0("ask", ASK.type[1])], [at0("ask", ASK.type2[0]), at0("ask", ASK.type2[1])], [at0("artifact", ARTIFACT.type[0]), at0("artifact", ARTIFACT.type[1])], [at0("artifact", ARTIFACT.type2[0]), at0("artifact", ARTIFACT.type2[1])]] as [number, number][],
  ticks: [...ASK.tools.map(b => at0("ask", b)), ...ASK.toolsDone.map(b => at0("ask", b)), ...PRIVACY.blocks.map(b => at0("privacy", b)), ...CALL.tasks.map(b => at0("call", b))],
  risers: [
    [at0("hook", 12), at0("reveal", 0)],
    [at0("artifact", ARTIFACT.build[0]), at0("artifact", ARTIFACT.reveal)],
    [at0("artifact", ARTIFACT.build2[0] - 0.4), at0("artifact", ARTIFACT.reveal2)],
    [at0("privacy", PRIVACY.riser[0]), at0("wall", 0)],
    [at0("install", 10), at0("end", 0)],
  ] as [number, number][],
  stamps: PRIVACY.stamps.map(b => at0("privacy", b)),
  ring: [at0("call", CALL.ring[0]), at0("call", CALL.ring[0] + 2)],
  connect: at0("call", CALL.connect),
  hangup: at0("call", CALL.hangup),
  street: [at0("call", 0), at0("call", CALL.out)] as [number, number],
};

export const SECTIONS = {
  intro: [0, START.reveal],
  reveal: [START.reveal, START.networth],
  groove: [START.networth, START.call],
  call: [START.call, START.artifact],
  groove2: [START.artifact, START.privacy],
  breakdown: [START.privacy, START.wall],
  drop: [START.wall, START.end],
  outro: [START.end, TOTAL_BEATS],
} as const;
