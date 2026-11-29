// Factory: pick the HSP backend from the HSP_MODE environment variable.
// "sim" (default) runs the local simulator — real EIP-712 signatures,
// no broadcast, no fabricated tx hash. "live" talks to the HSP MCP
// gateway over Streamable HTTP. Anything else is a hard error.
import { LiveHspClient } from "./mcpClient.js";
import { SimHspClient } from "./simClient.js";
import type { HspClient } from "./types.js";

export type HspMode = "sim" | "live";

export function resolveMode(envValue: string | undefined): HspMode {
  const mode = (envValue ?? "sim").trim().toLowerCase();
  if (mode === "sim" || mode === "live") return mode;
  throw new Error(`HSP_MODE must be "sim" or "live", got ${JSON.stringify(envValue)}`);
}

export function createHspClient(mode: HspMode, mcpUrl: string): HspClient {
  if (mode === "live") return new LiveHspClient(mcpUrl);
  return new SimHspClient();
}
