// Live client for the HSP Agentic Payment MCP server
// (https://mcp-qa.hashkeymerchant.com/, Streamable HTTP MCP).
//
// Design: the server's input schemas are the source of truth. At connect
// time we listTools(), keep the declared schema of each of the 8 tools,
// and map our logical argument names onto whichever key the live schema
// actually declares (snake_case vs camelCase). If any expected tool is
// missing we refuse to proceed rather than guessing.
//
// Every tool response arrives in the HSP envelope { code, msg, data }.
// code !== 0 is an error, never a success with a warning.
//
// KNOWN STATUS (2026-11-29): this VM cannot reach the MCP endpoint —
// the host sits behind Cloudflare / an IP whitelist and connection
// attempts are blocked. The client is complete and ready, but live mode
// has not been exercised end-to-end from here. See README / TESTING.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  ChainToken,
  HspClient,
  PrepareResult,
  QueryResult,
} from "./types.js";

const EXPECTED_TOOLS = [
  "get_chain_config",
  "create_order",
  "get_order",
  "prepare_payment",
  "finalize_payment",
  "estimate_fee",
  "submit_payment",
  "query_payment",
] as const;

type ToolSchema = {
  properties?: Record<string, { type?: string | string[] }>;
  required?: string[];
};

/** One logical argument with the candidate live names, in preference order. */
interface ArgSpec {
  candidates: string[];
  value: unknown;
}

export class LiveHspClient implements HspClient {
  readonly mode = "live" as const;
  private client?: Client;
  /** logical tool name -> actual name the server advertised */
  private toolNames = new Map<string, string>();
  /** logical tool name -> declared input schema */
  private schemas = new Map<string, ToolSchema>();

  constructor(private readonly url: string) {}

  /** Connect once and cache the tool list + schemas. */
  async connect(): Promise<void> {
    if (this.client) return;
    const client = new Client({ name: "hspay", version: "0.1.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(this.url)));
    const { tools } = await client.listTools();
    for (const tool of tools) {
      const logical = EXPECTED_TOOLS.find(
        (name) => tool.name === name || tool.name.endsWith(name)
      );
      if (logical) {
        this.toolNames.set(logical, tool.name);
        this.schemas.set(logical, (tool.inputSchema ?? {}) as ToolSchema);
      }
    }
    mkdirSync(".data", { recursive: true });
    writeFileSync(".data/hsp-tools.json", JSON.stringify(tools, null, 2));
    const missing = EXPECTED_TOOLS.filter((name) => !this.toolNames.has(name));
    if (missing.length > 0) {
      throw new Error(`HSP MCP is missing tools: ${missing.join(", ")} — refusing to pay`);
    }
    this.client = client;
  }

  /**
   * Translate logical arguments onto the live schema: for each argument
   * pick the first candidate key the schema declares, and coerce
   * object <-> string when the declared type demands it.
   */
  private adapt(tool: string, args: Record<string, ArgSpec>): Record<string, unknown> {
    const props = this.schemas.get(tool)?.properties ?? {};
    const out: Record<string, unknown> = {};
    for (const { candidates, value } of Object.values(args)) {
      if (value === undefined) continue;
      const key =
        candidates.find((c) => c in props) ??
        (Object.keys(props).length === 0 ? candidates[0] : undefined);
      if (!key) continue; // live schema does not accept this argument
      const declared = props[key]?.type;
      const types = Array.isArray(declared) ? declared : declared ? [declared] : [];
      let v: unknown = value;
      if (types.includes("string") && !types.includes("object") && typeof v === "object") {
        v = JSON.stringify(v);
      }
      if (types.includes("object") && !types.includes("string") && typeof v === "string") {
        try {
          v = JSON.parse(v);
        } catch {
          // keep the string; the server will reject it with a clear error
        }
      }
      out[key] = v;
    }
    return out;
  }

  private async call(tool: string, args: Record<string, unknown>): Promise<any> {
    await this.connect();
    const res = (await this.client!.callTool({
      name: this.toolNames.get(tool)!,
      arguments: args,
    })) as {
      isError?: boolean;
      structuredContent?: unknown;
      content?: { type: string; text?: string }[];
    };
    let payload: any = res.structuredContent;
    if (payload === undefined) {
      const text = (res.content ?? [])
        .filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("\n");
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { text };
      }
    }
    if (res.isError) {
      throw new Error(`HSP ${tool} error: ${JSON.stringify(payload).slice(0, 400)}`);
    }
    if (payload && typeof payload === "object" && "code" in payload && payload.code !== 0) {
      throw new Error(`HSP ${tool} code ${payload.code}: ${payload.msg ?? ""}`);
    }
    return payload?.data ?? payload;
  }

  async getChainConfig(): Promise<ChainToken[]> {
    const raw = await this.call("get_chain_config", {});
    const tokens: ChainToken[] = [];
    // The config is a nested tree (networks -> tokens); walk it generically.
    const visit = (node: unknown, ctx: { network?: string; chainId?: number }): void => {
      if (Array.isArray(node)) {
        node.forEach((n) => visit(n, ctx));
        return;
      }
      if (!node || typeof node !== "object") return;
      const rec = node as Record<string, any>;
      const next = {
        network: rec.network ?? rec.name ?? ctx.network,
        chainId: Number(rec.chain_id ?? rec.chainId ?? ctx.chainId),
      };
      if (rec.address && rec.decimals !== undefined) {
        tokens.push({
          network: next.network,
          chainId: next.chainId,
          coin: rec.symbol ?? rec.coin ?? rec.token,
          address: rec.address,
          decimals: Number(rec.decimals),
          protocol: String(rec.payment_protocol ?? rec.protocol ?? "eip3009").toLowerCase() as
            | "eip3009"
            | "permit2",
        });
      }
      for (const value of Object.values(rec)) {
        if (typeof value === "object") visit(value, next);
      }
    };
    visit(raw, {});
    return tokens;
  }

  async createOrder(input: { merchantName: string; payTo: string; cartMandate: unknown }) {
    const r = await this.call(
      "create_order",
      this.adapt("create_order", {
        merchant_name: { candidates: ["merchant_name", "merchantName"], value: input.merchantName },
        pay_to: { candidates: ["pay_to", "payTo"], value: input.payTo },
        cart_mandate: { candidates: ["cart_mandate", "cartMandate"], value: input.cartMandate },
      })
    );
    return {
      flowId: r.flow_id,
      paymentRequestId: r.payment_request_id,
      paymentUrl: r.payment_url,
    };
  }

  async prepare(input: { flowId: string; payer: string; protocol: string }): Promise<PrepareResult> {
    return this.call(
      "prepare_payment",
      this.adapt("prepare_payment", {
        flow_id: { candidates: ["flow_id", "flowId"], value: input.flowId },
        payer: {
          candidates: ["payer", "payer_address", "payerAddress", "from"],
          value: input.payer,
        },
        protocol: { candidates: ["protocol", "payment_protocol"], value: input.protocol },
      })
    );
  }

  async finalize(input: { signature: string; prep: PrepareResult }) {
    const r = await this.call(
      "finalize_payment",
      this.adapt("finalize_payment", {
        signature: { candidates: ["signature"], value: input.signature },
        payment_payload: { candidates: ["payment_payload"], value: input.prep.payment_payload },
        payment_mandate_contents: {
          candidates: ["payment_mandate_contents"],
          value: input.prep.payment_mandate_contents,
        },
        cart_hash: { candidates: ["cart_hash"], value: input.prep.cart_hash },
      })
    );
    return { paymentMandateJson: r.payment_mandate_json ?? r };
  }

  async submit(input: { paymentMandateJson: unknown }) {
    const r = await this.call(
      "submit_payment",
      this.adapt("submit_payment", {
        payment_mandate_json: {
          candidates: ["payment_mandate_json", "paymentMandateJson"],
          value: input.paymentMandateJson,
        },
      })
    );
    return { status: r.status ?? r.payment?.status ?? "payment-submitted", raw: r };
  }

  async query(input: {
    flowId?: string;
    paymentRequestId?: string;
    expectedMerchantName: string;
  }): Promise<QueryResult> {
    const r = await this.call(
      "query_payment",
      this.adapt("query_payment", {
        flow_id: { candidates: ["flow_id", "flowId"], value: input.flowId },
        payment_request_id: {
          candidates: ["payment_request_id", "paymentRequestId"],
          value: input.flowId ? undefined : input.paymentRequestId,
        },
        expected_merchant_name: {
          candidates: ["expected_merchant_name", "merchant_name"],
          value: input.expectedMerchantName,
        },
      })
    );
    const payment = r.payment ?? r;
    return {
      status: payment.status,
      txHash: payment.tx_signature || undefined,
      attributionVerified: r.attribution_verified ?? payment.attribution_verified,
      statusReason: payment.status_reason,
      raw: r,
    };
  }
}
