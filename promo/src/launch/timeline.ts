export const FPS = 60;
export const BPM = 120;
export const BEAT = 60 / BPM;

export const SCENES = [
  ["hook", 16],
  ["reveal", 12],
  ["networth", 20],
  ["ask", 28],
  ["call", 20],
  ["artifact", 28],
  ["wealth", 16],
  ["privacy", 24],
  ["wall", 16],
  ["install", 12],
  ["end", 24],
] as const;

export type SceneName = (typeof SCENES)[number][0];

export const START = {} as Record<SceneName, number>;
let at = 0;
for (const [name, beats] of SCENES) { START[name] = at; at += beats; }
export const TOTAL_BEATS = at;

export const HOOK = { typeFrom: 0.5, typeTo: 3.2, slams: [4, 5, 6, 7], windowsFrom: 8, implode: 11.5, question: 12.5 };
export const REVEAL = { draw: 0, word: 1.5, tagline: 3, chip: 5, dive: 10.5 };
export const NETWORTH = { count: [1, 5] as const, chart: [2, 6.5] as const, delta: 5.2, build: 7, caption: 10.5, out: 18 };
export const ASK = {
  title: 0, type: [2, 4.6] as const, tools: [5.6, 6.3, 7], toolsDone: [6.6, 7.3, 8], answer: [8.2, 11] as const,
  card: 11.5, cursor: 12.6, click: 14.2, toast: 14.4, caption: 15.4,
  type2: [18, 19.6] as const, order: 20.6, caption2: 23, out: 26.5,
};
export const CALL = { phone: 0.5, words: [1.5, 6.5] as const, tasks: [4, 4.6, 5.2], done: [8.5, 10.5, 12.5], caption: 14.5, out: 18.5 };
export const ARTIFACT = {
  title: 0, type: [2, 4.8] as const, build: [5.2, 9.2] as const, reveal: 9.4, tour: [10, 18] as const,
  pin: 18.5, land: 20.2, caption: 21.5, out: 26.5,
};
export const WEALTH = { holdings: 0.5, plan: 8, out: 15 };
export const PRIVACY = { intro: 0, laptop: 2.5, threats: 6, blocks: [7.5, 8.25, 9], allowed: 10.5, stamps: [14, 15, 16, 17], together: 18.5, riser: [20, 24] as const };
export const WALL_STEP = 0.5;
export const INSTALL = { steps: [0.5, 1.5, 2.5], bar: [3, 6.5] as const, lines: [7, 8, 9] };
export const END = { logo: 0.25, word: 1.5, tagline: 2.5, cta: 4, footer: 5 };

export const WALL_WORDS = [
  "Bank sync", "CSV & Excel imports", "Undo everything", "Budgets", "Recurring bills", "Goals",
  "Cash forecast", "Scalable Capital", "Voice calls", "Artifacts", "Home widgets", "Agent reviews",
  "Shared spending", "Multi-currency", "Phone access", "Ctrl K",
];

const at0 = (scene: SceneName, beat: number) => START[scene] + beat;

export const CUES = {
  hits: [
    ...HOOK.slams.map(b => at0("hook", b)),
    at0("reveal", 0),
    at0("networth", NETWORTH.build),
    at0("ask", ASK.title), at0("ask", ASK.card), at0("ask", ASK.order),
    at0("call", 0), at0("artifact", 0), at0("artifact", ARTIFACT.reveal), at0("artifact", ARTIFACT.land),
    at0("wealth", 0), at0("wealth", WEALTH.plan),
    ...PRIVACY.stamps.map(b => at0("privacy", b)),
    ...WALL_WORDS.map((_, i) => at0("wall", i * WALL_STEP)).filter((_, i) => i % 2 === 0), at0("wall", WALL_WORDS.length * WALL_STEP),
    at0("install", 0), at0("end", 0),
  ],
  booms: [at0("reveal", 0), at0("artifact", ARTIFACT.reveal), at0("wall", 0), at0("end", 0)],
  whooshes: [
    at0("hook", HOOK.implode), at0("reveal", REVEAL.dive), at0("networth", NETWORTH.out), at0("ask", ASK.out),
    at0("call", CALL.out), at0("artifact", ARTIFACT.pin), at0("artifact", ARTIFACT.out), at0("wealth", WEALTH.plan - 0.3),
    at0("wealth", WEALTH.out), at0("install", 11.5),
  ],
  clicks: [at0("ask", ASK.click), at0("artifact", ARTIFACT.pin)],
  chimes: [at0("ask", ASK.toast), ...CALL.done.map(b => at0("call", b)), at0("artifact", ARTIFACT.land), at0("install", INSTALL.bar[1])],
  typing: [
    [at0("hook", HOOK.typeFrom), at0("hook", HOOK.typeTo)],
    [at0("ask", ASK.type[0]), at0("ask", ASK.type[1])],
    [at0("ask", ASK.type2[0]), at0("ask", ASK.type2[1])],
    [at0("artifact", ARTIFACT.type[0]), at0("artifact", ARTIFACT.type[1])],
  ] as [number, number][],
  ticks: [...ASK.tools.map(b => at0("ask", b)), ...ASK.toolsDone.map(b => at0("ask", b)), ...PRIVACY.blocks.map(b => at0("privacy", b))],
  risers: [
    [at0("hook", 12), at0("reveal", 0)],
    [at0("artifact", ARTIFACT.build[0]), at0("artifact", ARTIFACT.reveal)],
    [at0("privacy", PRIVACY.riser[0]), at0("wall", 0)],
    [at0("install", 8), at0("end", 0)],
  ] as [number, number][],
  stamps: PRIVACY.stamps.map(b => at0("privacy", b)),
};

export const SECTIONS = {
  intro: [0, START.reveal],
  reveal: [START.reveal, START.networth],
  groove: [START.networth, START.privacy],
  breakdown: [START.privacy, START.wall],
  drop: [START.wall, START.end],
  outro: [START.end, TOTAL_BEATS],
} as const;
