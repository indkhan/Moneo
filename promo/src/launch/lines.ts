export type Speaker = "narrator" | "you" | "call";

export const VOICES: Record<Speaker, { voice: string; speed: number }> = {
  narrator: { voice: "bf_emma", speed: 0.95 },
  call: { voice: "af_heart", speed: 1.05 },
  you: { voice: "am_michael", speed: 1.02 },
};

export const LINES = {
  hookAsk: { who: "narrator", text: "Where does your money live?" },
  hookTurn: { who: "narrator", text: "What if it lived with you?" },
  reveal: { who: "narrator", text: "This is Moneo. Personal finance that runs on your own computer." },
  nwVo: { who: "narrator", text: "Every account you have, in one number. And every change, traced to the cent." },
  askIntro: { who: "narrator", text: "Ask anything about your money, in plain words." },
  askVo: { who: "narrator", text: "It finds the answer in your own records. You decide what happens." },
  askBuyVo: { who: "narrator", text: "It can even prepare a trade on Scalable Capital. Nothing moves until you tap." },
  callIntro: { who: "narrator", text: "And when you're out, just call." },
  callQ1: { who: "you", text: "Hey, how much did I spend on groceries this month?" },
  callAck: { who: "call", text: "Sure, adding it up." },
  callQ2: { who: "you", text: "Oh, and what do my subscriptions cost a year?" },
  callQ3: { who: "you", text: "Actually, before you answer that, am I still on track for Japan?" },
  callJapan: { who: "call", text: "Japan first. You're on track. Three thousand one hundred and eighty saved, so you'll have it by April.", show: "Japan first. You're on track. €3,180 saved, so you'll have it by April." },
  callGroceries: { who: "call", text: "Back to groceries: three hundred and twelve euros forty-seven, across fourteen trips.", show: "Back to groceries: €312.47, across 14 trips." },
  callSubs: { who: "call", text: "And your subscriptions come to about five hundred euros a year. Spotify, Netflix, YouTube and iCloud.", show: "And your subscriptions come to about €500 a year. Spotify, Netflix, YouTube and iCloud." },
  callThanks: { who: "you", text: "Perfect. Thanks!" },
  callVo: { who: "narrator", text: "Call from anywhere. Your phone reaches your computer at home, over your own private network." },
  artIntro: { who: "narrator", text: "Need something Moneo doesn't have? Describe it." },
  artBuild: { who: "narrator", text: "It builds the page from your real numbers." },
  artRadar: { who: "narrator", text: "Or ask for a subscription radar, and try a what-if before you cancel anything." },
  artPin: { who: "narrator", text: "Pin them to your Home. They stay live, and they run in a sandbox with no internet." },
  wealthGrow: { who: "narrator", text: "Watch your wealth grow." },
  wealthPlan: { who: "narrator", text: "And know exactly when you'll get there." },
  privIntro: { who: "narrator", text: "Now, the part that matters." },
  privBody: { who: "narrator", text: "Everything lives on your computer. Your data only leaves for the services you connect." },
  stamp1: { who: "narrator", text: "No account." },
  stamp2: { who: "narrator", text: "No sign-up." },
  stamp3: { who: "narrator", text: "No Moneo server." },
  stamp4: { who: "narrator", text: "Open source." },
  install: { who: "narrator", text: "Download it. Open it. That's it." },
  end: { who: "narrator", text: "Moneo. Your money, on your computer." },
} satisfies Record<string, { who: Speaker; text: string; show?: string }>;

export type LineId = keyof typeof LINES;
