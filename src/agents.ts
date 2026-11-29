// The two agents of the demo.
//
// SellerAgent — the merchant side. It receives payment terms (what is
// being sold, for how much, in which token), builds an AP2/x402 Cart
// Mandate and calls HSP create_order. It never touches the payer's wallet.
//
// PayerAgent — the buyer side. It verifies the mandate before spending
// anything (pay_to matches the seller, amount matches the agreed price,
// network is the HSK testnet), then runs the full HSP flow:
// prepare_payment -> EIP-712 sign with its own wallet -> finalize_payment
// -> submit_payment -> poll query_payment until a terminal status.
//
// Both agents talk only to the HspClient interface, so the same code
// drives sim mode and live mode.
import { Wallet } from "ethers";
import {
  buildCartMandate,
  mandateCoin,
  mandateNetwork,
  mandatePayTo,
  mandateTotalUsd,
  isTerminal,
  type ChainToken,
  type HspClient,
  type PrepareResult,
} from "./hsp/types.js";

export interface PaymentTerms {
  merchantName: string;
  label: string;
  amountUsd: number;
  coin: string;
  sellerAddress: string;
}

export interface FlowEvent {
  at: string;
  actor: "seller" | "payer" | "system";
  step: string;
  detail: string;
}

export interface FlowRecord {
  flowId: string;
  paymentRequestId: string;
  merchantName: string;
  label: string;
  amountUsd: number;
  coin: string;
  token: ChainToken;
  sellerAddress: string;
  payerAddress: string;
  status: string;
  simulated: boolean;
  cartMandate: unknown;
  signature?: string;
  eip712?: unknown;
  paymentMandateJson?: unknown;
  txHash?: string;
  events: FlowEvent[];
  anchor?: { address: string; txHash: string; cartHash: string } | null;
  error?: string;
}

function now(): string {
  return new Date().toISOString();
}

function randomId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export class SellerAgent {
  constructor(
    private readonly hsp: HspClient,
    private readonly sellerAddress: string
  ) {}

  /** Terms in -> Cart Mandate out -> HSP order created. */
  async receiveTerms(
    terms: PaymentTerms,
    tokens: ChainToken[]
  ): Promise<{ flowId: string; paymentRequestId: string; cartMandate: unknown; token: ChainToken }> {
    const token = tokens.find((t) => t.coin === terms.coin);
    if (!token) throw new Error(`seller: unsupported coin ${terms.coin}`);
    const cartId = randomId("cart");
    const paymentRequestId = randomId("pr");
    const cartMandate = buildCartMandate({
      id: cartId,
      paymentRequestId,
      merchantName: terms.merchantName,
      token,
      payTo: terms.sellerAddress,
      label: terms.label,
      amountUsd: terms.amountUsd,
    });
    const order = await this.hsp.createOrder({
      merchantName: terms.merchantName,
      payTo: terms.sellerAddress,
      cartMandate,
    });
    return { flowId: order.flowId, paymentRequestId: order.paymentRequestId, cartMandate, token };
  }
}

export class PayerAgent {
  readonly wallet: Wallet;

  constructor(
    private readonly hsp: HspClient,
    payerPrivateKey: string
  ) {
    this.wallet = new Wallet(payerPrivateKey);
  }

  get address(): string {
    return this.wallet.address;
  }

  /**
   * Verify-then-pay. Throws before signing if the mandate does not match
   * the agreed terms — the payer never signs a mandate it has not checked.
   */
  async pay(
    flow: FlowRecord,
    onEvent: (event: FlowEvent) => void
  ): Promise<FlowRecord> {
    const emit = (actor: FlowEvent["actor"], step: string, detail: string) => {
      const event: FlowEvent = { at: now(), actor, step, detail };
      flow.events.push(event);
      onEvent(event);
    };

    // 1. Verify the mandate against the agreed terms.
    const mandate = flow.cartMandate;
    const payTo = mandatePayTo(mandate);
    const total = mandateTotalUsd(mandate);
    const network = mandateNetwork(mandate);
    const coin = mandateCoin(mandate);
    if (payTo.toLowerCase() !== flow.sellerAddress.toLowerCase()) {
      throw new Error(`payer: mandate pay_to ${payTo} != seller ${flow.sellerAddress}`);
    }
    if (Math.abs(total - flow.amountUsd) > 0.005) {
      throw new Error(`payer: mandate total $${total} != agreed $${flow.amountUsd}`);
    }
    if (network !== flow.token.network) {
      throw new Error(`payer: mandate network ${network} != ${flow.token.network}`);
    }
    if (coin !== flow.coin) {
      throw new Error(`payer: mandate coin ${coin} != ${flow.coin}`);
    }
    emit("payer", "verify", `Mandate verified: pay_to ${payTo}, $${total.toFixed(2)} ${coin}, ${network}`);

    // 2. Prepare — HSP returns the real EIP-712 payload to sign.
    const prep: PrepareResult = await this.hsp.prepare({
      flowId: flow.flowId,
      payer: this.wallet.address,
      protocol: flow.token.protocol,
    });
    flow.eip712 = prep.eip712;
    emit("payer", "prepare", `EIP-712 ${prep.eip712.primaryType} ready, ${prep.token_total_raw} raw ${flow.coin} (${prep.eip712.message.value} wei-units)`);

    // 3. Sign with the payer wallet (EIP-712 typed data).
    const signature = await this.wallet.signTypedData(
      prep.eip712.domain as Record<string, unknown>,
      prep.eip712.types as Record<string, { name: string; type: string }[]>,
      prep.eip712.message as Record<string, unknown>
    );
    flow.signature = signature;
    emit("payer", "sign", `Signed TransferWithAuthorization, sig ${signature.slice(0, 18)}…`);

    // 4. Finalize — HSP verifies the signature and returns the Payment Mandate.
    const { paymentMandateJson } = await this.hsp.finalize({ signature, prep });
    flow.paymentMandateJson = paymentMandateJson;
    emit("payer", "finalize", `Payment Mandate issued (cart_hash ${prep.cart_hash.slice(0, 18)}…)`);

    // 5. Submit — the gateway executes the payment.
    const submitted = await this.hsp.submit({ paymentMandateJson });
    flow.status = submitted.status;
    emit("payer", "submit", `Submitted to gateway, status ${submitted.status}`);

    // 6. Poll query until terminal (or give up after ~60s).
    const deadline = Date.now() + 60_000;
    let lastStatus = flow.status;
    while (!isTerminal(flow.status) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const q = await this.hsp.query({
        flowId: flow.flowId,
        expectedMerchantName: flow.merchantName,
      });
      flow.status = q.status;
      if (q.txHash) flow.txHash = q.txHash;
      if (q.status !== lastStatus) {
        emit("system", "status", `Status → ${q.status}${q.txHash ? ` (tx ${q.txHash})` : ""}${q.statusReason ? ` — ${q.statusReason}` : ""}`);
        lastStatus = q.status;
      }
    }
    if (!isTerminal(flow.status)) {
      emit("system", "timeout", `Polling stopped at ${flow.status} after 60s — still not terminal`);
    }
    return flow;
  }
}
