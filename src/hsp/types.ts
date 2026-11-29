// Shared shapes for the HSP (HashKey Settlement Platform) agentic-payment
// flow. The live MCP client and the local simulator implement the same
// HspClient interface, so the agents and the server never know which
// backend is answering — only the UI labels the difference.
//
// NOTE ON TOKEN ADDRESSES: the USDC/USDT addresses in SIM_TOKENS below
// come from a third-party reference implementation, NOT from official
// HSP documentation (the official docs site was unreachable from this
// machine). They are used in sim mode only, and their on-chain status
// is checked with eth_getCode — see TESTING.md for the result.

export interface ChainToken {
  network: string;
  chainId: number;
  coin: string;
  address: string;
  decimals: number;
  /** How the payer authorises the transfer: EIP-3009 or Permit2. */
  protocol: "eip3009" | "permit2";
}

export interface Eip712Payload {
  domain: Record<string, unknown>;
  types: Record<string, { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
}

export interface PrepareResult {
  eip712: Eip712Payload;
  cart_hash: string;
  token_total_raw: string;
  quote_expires_at?: string;
  pay_to?: string;
  payer?: string;
  payment_request_id?: string;
  payment_payload: unknown;
  payment_mandate_contents: unknown;
  gas_fee_advanced?: boolean;
}

export interface QueryResult {
  status: string;
  txHash?: string;
  attributionVerified?: boolean;
  statusReason?: string;
  raw: unknown;
}

export interface HspClient {
  mode: "sim" | "live";
  getChainConfig(): Promise<ChainToken[]>;
  createOrder(input: {
    merchantName: string;
    payTo: string;
    cartMandate: unknown;
  }): Promise<{ flowId: string; paymentRequestId: string; paymentUrl?: string }>;
  prepare(input: { flowId: string; payer: string; protocol: string }): Promise<PrepareResult>;
  finalize(input: { signature: string; prep: PrepareResult }): Promise<{ paymentMandateJson: unknown }>;
  submit(input: { paymentMandateJson: unknown }): Promise<{ status: string; raw: unknown }>;
  query(input: {
    flowId?: string;
    paymentRequestId?: string;
    expectedMerchantName: string;
  }): Promise<QueryResult>;
}

/** Statuses after which a payment will not move again. */
export const TERMINAL_STATUSES = new Set([
  "payment-safe",
  "payment-finalized",
  "payment-failed",
]);

export function isTerminal(status: string): boolean {
  return TERMINAL_STATUSES.has(status);
}

/**
 * Token list for sim mode (hashkey-testnet / chain 133).
 * WARNING: addresses are UNVERIFIED — taken from a third-party reference
 * implementation, not from official HSP docs. Sim mode never broadcasts,
 * so a wrong address here cannot move real funds; live mode always calls
 * get_chain_config on the real server instead of trusting this list.
 */
export const SIM_TOKENS: ChainToken[] = [
  {
    network: "hashkey-testnet",
    chainId: 133,
    coin: "USDC",
    address: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
    decimals: 6,
    protocol: "eip3009",
  },
  {
    network: "hashkey-testnet",
    chainId: 133,
    coin: "USDT",
    address: "0x372325443233fEbaC1F6998aC750276468c83CC6",
    decimals: 6,
    protocol: "permit2",
  },
];

/**
 * Build an AP2-style Cart Mandate (x402 v2 shape) for a purchase.
 * HSP adds the merchant_authorization itself; we supply the cart,
 * the payment request and the expiry.
 */
export function buildCartMandate(input: {
  id: string;
  paymentRequestId: string;
  merchantName: string;
  token: ChainToken;
  payTo: string;
  label: string;
  amountUsd: number;
  expiresInSec?: number;
}): unknown {
  const value = input.amountUsd.toFixed(2);
  const expiry = new Date(Date.now() + (input.expiresInSec ?? 7200) * 1000)
    .toISOString()
    .replace(/\.\d+Z$/, "Z");
  return {
    contents: {
      id: input.id,
      user_cart_confirmation_required: true,
      payment_request: {
        method_data: [
          {
            supported_methods: "https://www.x402.org/",
            data: {
              x402Version: 2,
              network: input.token.network,
              chain_id: input.token.chainId,
              contract_address: input.token.address,
              pay_to: input.payTo,
              coin: input.token.coin,
            },
          },
        ],
        details: {
          id: input.paymentRequestId,
          display_items: [{ label: input.label, amount: { currency: "USD", value } }],
          total: { label: "Total", amount: { currency: "USD", value } },
        },
      },
      cart_expiry: expiry,
      merchant_name: input.merchantName,
    },
  };
}

/** Helpers to read back the fields a payer must verify before signing. */
export function mandateTotalUsd(cart: unknown): number {
  const c = cart as Record<string, any>;
  return Number(c?.contents?.payment_request?.details?.total?.amount?.value ?? NaN);
}

export function mandatePayTo(cart: unknown): string {
  const c = cart as Record<string, any>;
  return c?.contents?.payment_request?.method_data?.[0]?.data?.pay_to ?? "";
}

export function mandateNetwork(cart: unknown): string {
  const c = cart as Record<string, any>;
  return c?.contents?.payment_request?.method_data?.[0]?.data?.network ?? "";
}

export function mandateCoin(cart: unknown): string {
  const c = cart as Record<string, any>;
  return c?.contents?.payment_request?.method_data?.[0]?.data?.coin ?? "";
}
