export const ACCESS_LEVELS = ["read", "suggest", "write"] as const;
export type Access = (typeof ACCESS_LEVELS)[number];
export const ACCESS_LABEL: Record<Access, string> = { read: "Read", suggest: "Read and suggest", write: "Read and write" };
export const ACCESS_HINT: Record<Access, string> = { read: "Changes nothing", suggest: "Changes wait in your Inbox", write: "Changes apply at once" };
export const accessScope = (access: Access) => `moneo:${access}`;
export const ACCESS_SCOPES = ACCESS_LEVELS.map(accessScope);

export function requestedAccess(scope: string | null | undefined): Access | null {
  const asked = (scope ?? "").split(/\s+/), levels = ACCESS_LEVELS.filter(access => asked.includes(accessScope(access)));
  return levels.length === 1 ? levels[0] : null;
}

export const TOKEN_LIFETIMES = { "30": "30 days", "90": "90 days", "365": "1 year", never: "No expiry" } as const;
export type TokenLifetime = keyof typeof TOKEN_LIFETIMES;
export const MCP_PATH = "/api/mcp";
