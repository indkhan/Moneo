import { availableClaudeAccount, cancelClaudeSignIn, claudeAccount, claudeSignInState, forgetClaudeAccount, setClaudeConnected, startClaudeSignIn, submitClaudeCode } from "./claude";
import { ANTIGRAVITY_INSTALL_URL, antigravityAccount, antigravitySignInState, availableAntigravityAccount, cancelAntigravitySignIn, forgetAntigravityAccount, setAntigravityConnected, startAntigravitySignIn, submitAntigravityCode } from "./antigravity";
import type { SignInState } from "./cli-sign-in";

export type PlanAccount = { installed: boolean; signedIn: boolean; email: string | null; problem: string | null; detail: string | null };
type Plan = {
  name: string; label: string; offer: string; installUrl: string | null;
  account: () => Promise<PlanAccount>; available: () => Promise<PlanAccount>; forget: () => void; setConnected: (connected: boolean) => Promise<void>;
  start: () => Promise<SignInState>; state: () => SignInState; submit: (code: string) => void; cancel: () => void;
};

const fromClaude = async (account: Promise<Awaited<ReturnType<typeof claudeAccount>>>): Promise<PlanAccount> => { const value = await account; return { ...value, detail: value.plan }; };
const fromAntigravity = async (account: Promise<Awaited<ReturnType<typeof antigravityAccount>>>): Promise<PlanAccount> => { const { installed, signedIn, email, problem } = await account; return { installed, signedIn, email, problem, detail: null }; };

export const PLANS = {
  claude: { name: "Claude", label: "Claude plan", offer: "Pro, Max, Team or Enterprise", installUrl: null,
    account: () => fromClaude(claudeAccount()), available: () => fromClaude(availableClaudeAccount()), forget: forgetClaudeAccount, setConnected: setClaudeConnected,
    start: () => startClaudeSignIn(), state: claudeSignInState, submit: submitClaudeCode, cancel: cancelClaudeSignIn },
  antigravity: { name: "Antigravity", label: "Antigravity plan", offer: "Google AI plan, through agy", installUrl: ANTIGRAVITY_INSTALL_URL,
    account: () => fromAntigravity(antigravityAccount()), available: () => fromAntigravity(availableAntigravityAccount()), forget: forgetAntigravityAccount, setConnected: setAntigravityConnected,
    start: () => startAntigravitySignIn(), state: antigravitySignInState, submit: submitAntigravityCode, cancel: cancelAntigravitySignIn },
} satisfies Record<string, Plan>;
export type PlanSource = keyof typeof PLANS;
export const PLAN_SOURCES = Object.keys(PLANS) as PlanSource[];
export const isPlanSource = (value: unknown): value is PlanSource => typeof value === "string" && value in PLANS;
export const planAccounts = async () => Object.fromEntries(await Promise.all(PLAN_SOURCES.map(async source => [source, await PLANS[source].account()] as const))) as Record<PlanSource, PlanAccount>;
