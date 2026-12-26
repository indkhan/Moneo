import { z } from "zod";

type Source = NodeJS.ProcessEnv;

const DEFAULT_PORT = 3000;
const DEFAULT_ENABLE_BANKING_API_URL = "https://api.enablebanking.com";
const DEFAULT_SCALABLE_MCP_ORIGIN = "https://mcp.scalable.capital";

const clean = (value: string | undefined) => value?.trim() || undefined;
const read = (name: string, env: Source = process.env) => clean(env[name]);

const publicAppUrl = () => clean(process.env.NEXT_PUBLIC_APP_URL);

function parse<Schema extends z.ZodType>(name: string, schema: Schema, value: string | undefined): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`${name} is invalid: ${result.error.issues[0]?.message ?? "unreadable value"}`);
  return result.data;
}

const portError = { error: "must be a whole number from 1 to 65535" };
const portSchema = z.coerce.number(portError).int(portError).min(1, portError).max(65535, portError).default(DEFAULT_PORT);
const urlSchema = z.string({ error: "must be set" }).url({ error: "must be a valid URL" });

export const appPort = (env: Source = process.env) => parse("PORT", portSchema, read("PORT", env));
export const loopbackUrl = (env: Source = process.env) => `http://127.0.0.1:${appPort(env)}`;
export const appUrl = () => parse("NEXT_PUBLIC_APP_URL", urlSchema.default(`http://localhost:${appPort()}`), publicAppUrl());

const serverSchema = z.object({
  OPENAI_API_KEY: z.string().min(1).optional(),
  NEXT_PUBLIC_APP_URL: z.string().default(appUrl),
});

export type Env = z.infer<typeof serverSchema>;

export function getEnv(): Env {
  return serverSchema.parse({
    OPENAI_API_KEY: read("OPENAI_API_KEY"),
    NEXT_PUBLIC_APP_URL: publicAppUrl(),
  });
}

export const databaseUrl = () => read("DATABASE_URL");
export const hasDatabase = () => Boolean(databaseUrl());
export const qaMockAi = () => read("MONEO_QA_MOCK_AI") === "1" && /@(localhost|127\.0\.0\.1):54522\//.test(databaseUrl() ?? "");
const bankTokenKeySchema = z.string({ error: "must be set" }).transform(value => Buffer.from(value, "base64")).refine(bytes => bytes.length === 32, { error: "must be 32 bytes, base64 encoded" });

export const hasBankTokenKey = () => Boolean(read("BANK_TOKEN_ENCRYPTION_KEY"));
export const bankTokenKey = () => parse("BANK_TOKEN_ENCRYPTION_KEY", bankTokenKeySchema, read("BANK_TOKEN_ENCRYPTION_KEY"));

export const cronSecret = (env: Source = process.env) => read("CRON_SECRET", env);

export const ownerEmail = () => read("MONEO_OWNER_EMAIL");
export const ownerIdEnv = () => read("MONEO_OWNER_ID");
export const schemaVersion = () => read("MONEO_SCHEMA_VERSION");

export const dataDir = () => read("MONEO_DATA_DIR") ?? `${process.cwd()}/.data`;

export const appDir = () => read("MONEO_APP_DIR") ?? process.cwd();

export const filesDir = () => read("MONEO_FILES_DIR") ?? `${dataDir()}/files`;

export const moneoVersion = () => clean(process.env.MONEO_VERSION);

export const isDesktopRuntime = () => read("MONEO_DESKTOP") === "1";
export const isDesktopPreview = () => isDesktopRuntime() && read("MONEO_DESKTOP_PREVIEW") === "1";
export const desktopBridgeUrl = () => isDesktopRuntime() && read("MONEO_DESKTOP_BRIDGE") ? parse("MONEO_DESKTOP_BRIDGE", urlSchema, read("MONEO_DESKTOP_BRIDGE")) : undefined;

export const enableBankingApiUrl = () => parse("ENABLE_BANKING_API_URL", urlSchema.default(DEFAULT_ENABLE_BANKING_API_URL), read("ENABLE_BANKING_API_URL"));
export const scalableMcpOrigin = () => parse("SCALABLE_MCP_ORIGIN", urlSchema.default(DEFAULT_SCALABLE_MCP_ORIGIN), read("SCALABLE_MCP_ORIGIN"));

export type ServiceKeyVariable = "OPENAI_API_KEY" | "OPENROUTER_API_KEY" | "ENABLE_BANKING_APP_ID" | "ENABLE_BANKING_PRIVATE_KEY";
export const serviceKeyFromEnv = (variable: ServiceKeyVariable) => read(variable);

export type SetupVariable = "DATABASE_URL" | "MONEO_OWNER_EMAIL" | "BANK_TOKEN_ENCRYPTION_KEY" | "CRON_SECRET";
export const isSetupVariableSet = (variable: SetupVariable) => Boolean(read(variable));

export const childProcessEnv = (): NodeJS.ProcessEnv => ({ ...process.env });
export const agyPath = () => read("MONEO_AGY_PATH");
export const executableDirs = () => [read("LOCALAPPDATA") && `${read("LOCALAPPDATA")}/agy/bin`, ...(read("PATH") ?? read("Path") ?? "").split(process.platform === "win32" ? ";" : ":")].filter((dir): dir is string => Boolean(dir));
