// Local simulator of the HSP agentic-payment flow, implementing the same
// HspClient interface as the live MCP client.
//
// What it DOES do: the real cryptography. prepare() returns a genuine
// EIP-712 TransferWithAuthorization payload; finalize() verifies the
// payer's signature with ecrecover (ethers.verifyTypedData) and rejects
// anything that does not recover to the payer address. The agent code
// path (prepare -> sign -> finalize -> submit -> poll query) is therefore
// identical in sim and live mode.
//
// What it NEVER does: broadcast anything, or invent a transaction hash.
// query() returns txHash: undefined in sim mode, and the UI labels every
// simulated settlement "simulated". The status progression mimics the
// gateway's lifecycle with short timers so the demo timeline is visible.
import { randomBytes } from "node:crypto";
import { keccak256, toUtf8Bytes, verifyTypedData } from "ethers";
import {
  SIM_TOKENS,
  mandateTotalUsd,
  type ChainToken,
  type HspClient,
  type PrepareResult,
  type QueryResult,
} from "./types.js";

interface SimFlow {
  flowId: string;
  paymentRequestId: string;
  merchantName: string;
  payTo: string;
  amountUsd: number;
  token: ChainToken;
  status: string;
  payer?: string;
  quoteExpiresAt?: number;
  statusReason?: string;
  mandateConsumed: boolean;
}

const PROGRESSION = [
  "payment-verified",
  "payment-processing",
  "payment-included",
  "payment-safe",
  "payment-finalized",
];

function hashJson(value: unknown): string {
  return keccak256(toUtf8Bytes(JSON.stringify(value)));
}

function uuid(): string {
  return randomBytes(16).toString("hex").replace(
    /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
    "$1-$2-$3-$4-$5"
  );
}

export class SimHspClient implements HspClient {
  readonly mode = "sim" as const;
  private flows = new Map<string, SimFlow>();
  private byRequestId = new Map<string, SimFlow>();

  async getChainConfig(): Promise<ChainToken[]> {
    return SIM_TOKENS;
  }

  async createOrder(input: { merchantName: string; payTo: string; cartMandate: unknown }) {
    const mandate = input.cartMandate as Record<string, any>;
    const method = mandate?.contents?.payment_request?.method_data?.[0]?.data;
    if (!method) throw new Error("sim-hsp: cart mandate has no method_data");
    const token = SIM_TOKENS.find((t) => t.network === method.network && t.coin === method.coin);
    if (!token) throw new Error(`sim-hsp: unsupported token ${method.network}/${method.coin}`);
    const requestId = mandate.contents.payment_request.details.id as string;
    if (this.byRequestId.has(requestId)) {
      throw new Error("sim-hsp 10004: duplicate payment_request_id");
    }
    const flow: SimFlow = {
      flowId: uuid(),
      paymentRequestId: requestId,
      merchantName: input.merchantName,
      // Like the real gateway, the server-side pay_to wins over the mandate copy.
      payTo: input.payTo,
      amountUsd: mandateTotalUsd(input.cartMandate),
      token,
      status: "payment-required",
      mandateConsumed: false,
    };
    this.flows.set(flow.flowId, flow);
    this.byRequestId.set(requestId, flow);
    return { flowId: flow.flowId, paymentRequestId: requestId, paymentUrl: `sim://checkout/${flow.flowId}` };
  }

  async prepare(input: { flowId: string; payer: string; protocol: string }): Promise<PrepareResult> {
    const flow = this.flows.get(input.flowId);
    if (!flow) throw new Error("sim-hsp 10003: flow not found");
    if (input.payer.toLowerCase() === flow.payTo.toLowerCase()) {
      throw new Error("sim-hsp: payer must differ from pay_to");
    }
    flow.payer = input.payer;
    flow.quoteExpiresAt = Date.now() + 5 * 60_000;
    const rawAmount = BigInt(Math.round(flow.amountUsd * 10 ** flow.token.decimals));
    const nowSec = Math.floor(Date.now() / 1000);
    const nonce = "0x" + randomBytes(32).toString("hex");

    const eip712 = {
      domain: {
        name: flow.token.coin,
        version: "2",
        chainId: flow.token.chainId,
        verifyingContract: flow.token.address,
      },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: input.payer,
        to: flow.payTo,
        value: rawAmount.toString(),
        validAfter: "0",
        validBefore: String(nowSec + 300),
        nonce,
      },
    };

    const mandateContents = {
      payment_mandate_id: flow.paymentRequestId,
      payment_details_id: flow.paymentRequestId,
      payment_details_total: {
        label: "Total",
        amount: { currency: "USD", value: flow.amountUsd.toFixed(2) },
      },
      payment_response: {
        method_name: "https://www.x402.org/",
        details: { network: flow.token.network, coin: flow.token.coin },
      },
      merchant_agent: flow.merchantName,
      timestamp: new Date().toISOString(),
    };

    return {
      eip712,
      cart_hash: hashJson({ flow: flow.flowId, request: flow.paymentRequestId, amount: flow.amountUsd }),
      token_total_raw: rawAmount.toString(),
      quote_expires_at: new Date(flow.quoteExpiresAt).toISOString(),
      pay_to: flow.payTo,
      payer: input.payer,
      payment_request_id: flow.paymentRequestId,
      payment_payload: {
        x402Version: 2,
        flow_id: flow.flowId,
        payload: { signature: "", authorization: eip712.message },
      },
      payment_mandate_contents: mandateContents,
      gas_fee_advanced: true,
    };
  }

  async finalize(input: { signature: string; prep: PrepareResult }) {
    const { eip712 } = input.prep;
    // Real ecrecover verification: the signature must recover to the payer.
    const recovered = verifyTypedData(
      eip712.domain as Record<string, unknown>,
      eip712.types as Record<string, { name: string; type: string }[]>,
      eip712.message as Record<string, unknown>,
      input.signature
    );
    const from = String(eip712.message.from).toLowerCase();
    if (recovered.toLowerCase() !== from) {
      throw new Error("sim-hsp: EIP-712 signature does not recover to payer");
    }
    const payload = structuredClone(input.prep.payment_payload) as Record<string, any>;
    payload.payload.signature = input.signature;
    const paymentHash = hashJson(input.prep.payment_mandate_contents);
    return {
      paymentMandateJson: {
        payment_mandate_contents: input.prep.payment_mandate_contents,
        payment_payload: payload,
        cart_hash: input.prep.cart_hash,
        payment_hash: paymentHash,
        user_authorization: `sim.${paymentHash.slice(0, 32)}`,
      },
    };
  }

  async submit(input: { paymentMandateJson: unknown }) {
    const mandate = input.paymentMandateJson as Record<string, any>;
    const flowId = mandate?.payment_payload?.flow_id as string;
    const flow = this.flows.get(flowId);
    if (!flow) throw new Error("sim-hsp 10003: flow not found");
    if (flow.mandateConsumed) throw new Error("sim-hsp 40001: mandate already consumed");
    if (!flow.quoteExpiresAt || Date.now() > flow.quoteExpiresAt) {
      throw new Error("sim-hsp 30043: quote expired");
    }
    flow.mandateConsumed = true;
    flow.status = "payment-submitted";
    // Walk the lifecycle on timers so the UI timeline animates like live.
    let step = 0;
    const advance = () => {
      if (step >= PROGRESSION.length) return;
      flow.status = PROGRESSION[step];
      step += 1;
      if (flow.status === "payment-finalized") {
        flow.statusReason = "simulated finality — no on-chain transaction";
      } else {
        setTimeout(advance, 600 + Math.random() * 800);
      }
    };
    setTimeout(advance, 600);
    return { status: flow.status, raw: { flow_id: flowId, sim: true } };
  }

  async query(input: {
    flowId?: string;
    paymentRequestId?: string;
    expectedMerchantName: string;
  }): Promise<QueryResult> {
    const flow =
      (input.flowId && this.flows.get(input.flowId)) ||
      (input.paymentRequestId && this.byRequestId.get(input.paymentRequestId));
    if (!flow) throw new Error("sim-hsp 10003: flow not found");
    return {
      status: flow.status,
      txHash: undefined, // never fabricate a transaction hash
      attributionVerified: flow.merchantName === input.expectedMerchantName,
      statusReason: flow.statusReason,
      raw: { flow_id: flow.flowId, payment_request_id: flow.paymentRequestId, sim: true },
    };
  }
}
