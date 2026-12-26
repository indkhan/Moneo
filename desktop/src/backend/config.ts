import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

type Secrets = {
  POSTGRES_PASSWORD: string;
  BANK_TOKEN_ENCRYPTION_KEY: string;
  CRON_SECRET: string;
  MONEO_OWNER_EMAIL: string;
};

export type Config = {
  version: 1;
  secrets: Secrets;
  ports: { db: number };
  bootstrapped: boolean;
  schemaVersion?: string;
  services?: Record<string, string>;
  appVersion?: string;
  ownerEmail?: string;
  ownerId?: string;
};

const DEFAULT_PORTS = { db: 54332 };

const secret = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function newConfig(): Config {
  return {
    version: 1,
    secrets: {
      POSTGRES_PASSWORD: secret(24),
      BANK_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      CRON_SECRET: secret(),
      MONEO_OWNER_EMAIL: "owner@moneo.local",
    },
    ports: { ...DEFAULT_PORTS },
    bootstrapped: false,
    ownerId: randomUUID(),
  };
}

export async function readConfig(file: string): Promise<Config | undefined> {
  if (!existsSync(file)) return undefined;
  const config = JSON.parse(await fs.readFile(file, "utf8")) as Config;
  if (config.version !== 1 || !config.secrets?.POSTGRES_PASSWORD)
    throw new Error(`${file} is not a Moneo Desktop configuration`);
  return config;
}

export async function writeConfig(file: string, config: Config) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}.partial`;
  await fs.writeFile(partial, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(partial, file);
  await fs.chmod(file, 0o600);
}
