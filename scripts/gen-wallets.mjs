// Generates two throwaway TESTNET-ONLY wallets (payer + seller) for the
// HSK Chain Horizon hackathon demo. Never fund these with real assets;
// they exist only for HSK testnet (chain 133) faucet HSK. Run once.
import { Wallet } from "ethers";
import { writeFileSync, existsSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(root, ".env");
if (existsSync(envPath)) {
  console.log(".env already exists — refusing to regenerate wallets.");
  process.exit(0);
}
const payer = Wallet.createRandom();
const seller = Wallet.createRandom();
const env = [
  "# HSK Horizon demo — TESTNET ONLY (HSK Chain testnet, chain 133).",
  "# These wallets must never hold real funds or mainnet assets.",
  `PAYER_PRIVATE_KEY=${payer.privateKey}`,
  `PAYER_ADDRESS=${payer.address}`,
  `SELLER_PRIVATE_KEY=${seller.privateKey}`,
  `SELLER_ADDRESS=${seller.address}`,
  "HSP_MODE=sim",
  "HSP_MCP_URL=https://mcp-qa.hashkeymerchant.com/",
  "HSK_TESTNET_RPC=https://testnet.hsk.xyz",
  "CHAIN_ID=133",
  "PORT=8787",
  "",
].join("\n");
writeFileSync(envPath, env, { mode: 0o600 });
chmodSync(envPath, 0o600);
console.log("PAYER_ADDRESS=" + payer.address);
console.log("SELLER_ADDRESS=" + seller.address);
console.log(".env written (mode 600). Claim testnet HSK for the payer at https://faucet.hsk.xyz (1 HSK / 24h, captcha required).");
