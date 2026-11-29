// HSPay demo server — Node's built-in http only, no web framework.
// Serves the single-page frontend from public/ and a small JSON API:
//
//   GET  /api/config            chain, tokens, current HSP mode
//   POST /api/terms             seller receives payment terms, creates order
//   POST /api/pay               payer runs the full flow (verify -> prepare
//                               -> sign -> finalize -> submit -> poll)
//   GET  /api/status/:flowId    current flow record
//   POST /api/anchor            anchor a finished settlement on-chain
//                               (only when the contract is deployed AND the
//                               wallet holds testnet HSK; otherwise an
//                               honest { anchored: false, reason } reply)
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { JsonRpcProvider, Wallet, Contract } from "ethers";
import { loadConfig } from "./config.js";
import { createHspClient } from "./hsp/index.js";
import { PayerAgent, SellerAgent, type FlowRecord, type PaymentTerms } from "./agents.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = loadConfig();
const hsp = createHspClient(config.mode, config.mcpUrl);
const flows = new Map<string, FlowRecord>();

const seller = new SellerAgent(hsp, config.sellerAddress ?? "");
const payer = config.payerPrivateKey
  ? new PayerAgent(hsp, config.payerPrivateKey)
  : null;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body, null, 2);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(text);
}

function sendText(res: ServerResponse, status: number, text: string, type = "text/plain"): void {
  res.writeHead(status, { "content-type": type });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  return JSON.parse(text);
}

function publicView(flow: FlowRecord): Record<string, unknown> {
  // Everything the frontend needs; private keys are never in a flow record.
  return { ...flow };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${config.port}`);
    const path = url.pathname;

    // ---- static frontend ----
    if (req.method === "GET" && (path === "/" || path === "/index.html")) {
      return sendText(res, 200, readFileSync(join(root, "public", "index.html"), "utf8"), MIME[".html"]);
    }
    if (req.method === "GET" && path.startsWith("/static/")) {
      const file = join(root, "public", path.slice(1));
      if (existsSync(file) && file.startsWith(join(root, "public"))) {
        return sendText(res, 200, readFileSync(file, "utf8"), MIME[extname(file)] ?? "application/octet-stream");
      }
      return sendText(res, 404, "not found");
    }

    // ---- API ----
    if (req.method === "GET" && path === "/api/config") {
      const tokens = await hsp.getChainConfig();
      return sendJson(res, 200, {
        mode: config.mode,
        simulated: config.mode === "sim",
        chainId: config.chainId,
        rpcUrl: config.rpcUrl,
        explorer: "https://testnet-explorer.hskchain.net",
        sellerAddress: config.sellerAddress ?? null,
        payerAddress: payer?.address ?? config.payerAddress ?? null,
        anchorAddress: config.anchorAddress ?? null,
        tokens,
      });
    }

    if (req.method === "POST" && path === "/api/terms") {
      const body = (await readBody(req)) as Partial<PaymentTerms>;
      const terms: PaymentTerms = {
        merchantName: body.merchantName?.trim() || "HSPay Demo Store",
        label: body.label?.trim() || "Demo item",
        amountUsd: Number(body.amountUsd ?? 12.5),
        coin: (body.coin ?? "USDC").toUpperCase(),
        sellerAddress: config.sellerAddress ?? "",
      };
      if (!terms.sellerAddress) return sendJson(res, 500, { error: "SELLER_ADDRESS not configured in .env" });
      if (!Number.isFinite(terms.amountUsd) || terms.amountUsd <= 0) {
        return sendJson(res, 400, { error: "amountUsd must be a positive number" });
      }
      const tokens = await hsp.getChainConfig();
      const created = await seller.receiveTerms(terms, tokens);
      const flow: FlowRecord = {
        flowId: created.flowId,
        paymentRequestId: created.paymentRequestId,
        merchantName: terms.merchantName,
        label: terms.label,
        amountUsd: terms.amountUsd,
        coin: terms.coin,
        token: created.token,
        sellerAddress: terms.sellerAddress,
        payerAddress: payer?.address ?? config.payerAddress ?? "",
        status: "payment-required",
        simulated: config.mode === "sim",
        cartMandate: created.cartMandate,
        events: [
          {
            at: new Date().toISOString(),
            actor: "seller",
            step: "terms",
            detail: `Terms received: ${terms.label} — $${terms.amountUsd.toFixed(2)} ${terms.coin}`,
          },
          {
            at: new Date().toISOString(),
            actor: "seller",
            step: "create_order",
            detail: `Cart Mandate built, order created (flow ${created.flowId.slice(0, 8)}…)`,
          },
        ],
      };
      flows.set(flow.flowId, flow);
      return sendJson(res, 200, publicView(flow));
    }

    if (req.method === "POST" && path === "/api/pay") {
      const body = (await readBody(req)) as { flowId?: string };
      const flow = body.flowId ? flows.get(body.flowId) : undefined;
      if (!flow) return sendJson(res, 404, { error: "unknown flowId — call /api/terms first" });
      if (!payer) return sendJson(res, 500, { error: "PAYER_PRIVATE_KEY not configured in .env" });
      if (flow.status !== "payment-required") {
        return sendJson(res, 409, { error: `flow already ${flow.status}`, flow: publicView(flow) });
      }
      try {
        await payer.pay(flow, () => undefined);
      } catch (err) {
        flow.error = err instanceof Error ? err.message : String(err);
        flow.status = "payment-failed";
        flow.events.push({
          at: new Date().toISOString(),
          actor: "system",
          step: "error",
          detail: flow.error,
        });
      }
      return sendJson(res, 200, publicView(flow));
    }

    if (req.method === "GET" && path.startsWith("/api/status/")) {
      const flowId = decodeURIComponent(path.slice("/api/status/".length));
      const flow = flows.get(flowId);
      if (!flow) return sendJson(res, 404, { error: "unknown flowId" });
      // Refresh from the HSP backend so the record tracks the gateway's
      // own progression (e.g. payment-safe -> payment-finalized) even
      // after the /api/pay polling loop has stopped at a terminal state.
      if (flow.status !== "payment-failed" && !flow.error) {
        try {
          const q = await hsp.query({ flowId, expectedMerchantName: flow.merchantName });
          if (q.status && q.status !== flow.status) {
            flow.status = q.status;
            if (q.txHash) flow.txHash = q.txHash;
            flow.events.push({
              at: new Date().toISOString(),
              actor: "system",
              step: "status",
              detail: `Status → ${q.status}${q.txHash ? ` (tx ${q.txHash})` : ""}${q.statusReason ? ` — ${q.statusReason}` : ""}`,
            });
          }
        } catch {
          // Backend unreachable for a refresh — return the last known state.
        }
      }
      return sendJson(res, 200, publicView(flow));
    }

    if (req.method === "POST" && path === "/api/anchor") {
      const body = (await readBody(req)) as { flowId?: string };
      const flow = body.flowId ? flows.get(body.flowId) : undefined;
      if (!flow) return sendJson(res, 404, { error: "unknown flowId" });
      if (!config.anchorAddress) {
        return sendJson(res, 200, {
          anchored: false,
          reason: "not deployed",
          detail: "SettlementAnchor is not deployed yet — deploy it first (npm run deploy) after funding the deployer with faucet HSK.",
        });
      }
      if (!payer) return sendJson(res, 500, { anchored: false, reason: "no wallet", detail: "PAYER_PRIVATE_KEY not configured" });
      const artifactPath = join(root, "artifacts", "SettlementAnchor.json");
      if (!existsSync(artifactPath)) {
        return sendJson(res, 200, { anchored: false, reason: "not compiled", detail: "Run npm run compile first." });
      }
      const provider = new JsonRpcProvider(config.rpcUrl);
      const wallet = new Wallet(config.payerPrivateKey!, provider);
      const balance = await provider.getBalance(wallet.address);
      if (balance === 0n) {
        return sendJson(res, 200, {
          anchored: false,
          reason: "not funded",
          detail: `Deployer ${wallet.address} holds 0 testnet HSK — claim faucet HSK at https://faucet.hsk.xyz first. Nothing was sent.`,
        });
      }
      const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
      const contract = new Contract(config.anchorAddress, artifact.abi, wallet);
      const cartHash = (flow.paymentMandateJson as Record<string, any>)?.cart_hash as string;
      if (!cartHash) {
        return sendJson(res, 200, { anchored: false, reason: "no mandate", detail: "Flow has no Payment Mandate yet — pay first." });
      }
      const amountCents = BigInt(Math.round(flow.amountUsd * 100));
      const tx = await contract.anchorSettlement(
        cartHash,
        flow.paymentRequestId,
        flow.payerAddress,
        flow.sellerAddress,
        amountCents,
        flow.token.address
      );
      const receipt = await tx.wait();
      flow.anchor = {
        address: config.anchorAddress,
        txHash: receipt.hash,
        cartHash,
      };
      flow.events.push({
        at: new Date().toISOString(),
        actor: "system",
        step: "anchor",
        detail: `Settlement anchored on-chain, tx ${receipt.hash}`,
      });
      return sendJson(res, 200, {
        anchored: true,
        address: config.anchorAddress,
        txHash: receipt.hash,
        explorer: `https://testnet-explorer.hskchain.net/tx/${receipt.hash}`,
        cartHash,
      });
    }

    return sendText(res, 404, "not found");
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(config.port, () => {
  console.log(`HSPay server listening on http://localhost:${config.port} (mode=${config.mode}, chain=${config.chainId})`);
});
