// Minimal .env loader (no dependency) + typed config for the demo server.
// Reads ~/workspace/hsk-horizon/.env if present; environment variables win.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveMode, type HspMode } from "./hsp/index.js";

export interface AppConfig {
  mode: HspMode;
  mcpUrl: string;
  rpcUrl: string;
  chainId: number;
  port: number;
  payerPrivateKey?: string;
  payerAddress?: string;
  sellerPrivateKey?: string;
  sellerAddress?: string;
  anchorAddress?: string;
}

function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

export function loadConfig(): AppConfig {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const fileEnv = parseEnvFile(join(root, ".env"));
  const get = (key: string): string | undefined =>
    process.env[key] ?? fileEnv[key];

  const chainId = Number(get("CHAIN_ID") ?? "133");
  return {
    mode: resolveMode(get("HSP_MODE")),
    mcpUrl: get("HSP_MCP_URL") ?? "https://mcp-qa.hashkeymerchant.com/",
    rpcUrl: get("HSK_TESTNET_RPC") ?? "https://testnet.hsk.xyz",
    chainId,
    port: Number(get("PORT") ?? "8787"),
    payerPrivateKey: get("PAYER_PRIVATE_KEY") || undefined,
    payerAddress: get("PAYER_ADDRESS") || undefined,
    sellerPrivateKey: get("SELLER_PRIVATE_KEY") || undefined,
    sellerAddress: get("SELLER_ADDRESS") || undefined,
    anchorAddress: get("SETTLEMENT_ANCHOR_ADDRESS") || undefined,
  };
}
