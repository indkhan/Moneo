export const ANTIGRAVITY_PROVIDER = "antigravity";
export const AGY_RUN_TIMEOUT_MS = 60_000;
export const ANTIGRAVITY_PREFIX = "antigravity";
export const isAntigravityModel = (id: string) => id === ANTIGRAVITY_PREFIX || id.startsWith(`${ANTIGRAVITY_PREFIX}:`);
export const antigravityModelId = (agyModel: string) => `${ANTIGRAVITY_PREFIX}:${agyModel}`;
export const agyModelOf = (id: string) => id.startsWith(`${ANTIGRAVITY_PREFIX}:`) ? id.slice(ANTIGRAVITY_PREFIX.length + 1) : null;
