import { authorizationServerMetadata, serverOrigin } from "@/lib/mcp/address";
import { NO_STORE, refused, WRONG_ADDRESS } from "@/lib/mcp/http";

export function GET(request: Request) {
  const origin = serverOrigin(request.headers);
  return origin ? Response.json(authorizationServerMetadata(origin), { headers: NO_STORE }) : refused(403, "access_denied", WRONG_ADDRESS);
}
