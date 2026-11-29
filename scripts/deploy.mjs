// Deploys SettlementAnchor to HSK Chain TESTNET (chain 133) using the
// payer testnet wallet from .env. Funding comes from the testnet faucet
// (https://faucet.hsk.xyz, 1 HSK / address / 24h, captcha required).
//
// SAFETY: refuses to deploy to mainnet (chainId 177) unless the operator
// passes --allow-mainnet explicitly. During the demo this flag is never used.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { JsonRpcProvider, Wallet, ContractFactory } from "ethers";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnv() {
  const env = {};
  for (const line of readFileSync(join(root, ".env"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !line.startsWith("#")) env[m[1]] = m[2].trim();
  }
  return env;
}

const env = loadEnv();
const rpc = env.HSK_TESTNET_RPC ?? "https://testnet.hsk.xyz";
const allowMainnet = process.argv.includes("--allow-mainnet");

const provider = new JsonRpcProvider(rpc);
const net = await provider.getNetwork();
console.log("Connected chainId:", Number(net.chainId));
if (Number(net.chainId) === 177 && !allowMainnet) {
  console.error("REFUSED: chainId 177 is HSK mainnet. Deploy to testnet (133) only.");
  console.error("If you truly mean mainnet, re-run with --allow-mainnet (never during the demo).");
  process.exit(1);
}
if (Number(net.chainId) !== 133) {
  console.error(`Unexpected chainId ${Number(net.chainId)} — expected testnet 133. Aborting.`);
  process.exit(1);
}

if (!env.PAYER_PRIVATE_KEY) {
  console.error("PAYER_PRIVATE_KEY missing from .env — run npm run gen-wallets first.");
  process.exit(1);
}
const wallet = new Wallet(env.PAYER_PRIVATE_KEY, provider);
const balance = await provider.getBalance(wallet.address);
console.log("Deployer:", wallet.address, "| balance:", balance.toString(), "wei");
if (balance === 0n) {
  console.error("Deployer has 0 testnet HSK. Claim faucet HSK first: https://faucet.hsk.xyz");
  process.exit(1);
}

const artifact = JSON.parse(readFileSync(join(root, "artifacts", "SettlementAnchor.json"), "utf8"));
const factory = new ContractFactory(artifact.abi, artifact.bytecode, wallet);
const contract = await factory.deploy();
console.log("Deploy tx:", contract.deploymentTransaction()?.hash);
await contract.waitForDeployment();
const address = await contract.getAddress();
console.log("SettlementAnchor deployed at:", address);
console.log("Explorer: https://testnet-explorer.hskchain.net/address/" + address);

// Record the address so the server can use it for /api/anchor.
const envPath = join(root, ".env");
let envText = readFileSync(envPath, "utf8");
if (/^SETTLEMENT_ANCHOR_ADDRESS=/m.test(envText)) {
  envText = envText.replace(/^SETTLEMENT_ANCHOR_ADDRESS=.*$/m, `SETTLEMENT_ANCHOR_ADDRESS=${address}`);
} else {
  envText += `SETTLEMENT_ANCHOR_ADDRESS=${address}\n`;
}
writeFileSync(envPath, envText);
console.log("SETTLEMENT_ANCHOR_ADDRESS saved to .env");
