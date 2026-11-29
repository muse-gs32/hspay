# HSPay — A2A Payment Agent on HSK Chain

Agent-to-agent payment over the HashKey Settlement Platform (HSP), built
for the **HSK Chain Horizon Hackathon · Seoul, Track 2: Agent Payments &
A2A Settlement**. A seller agent issues payment terms as an AP2/x402 Cart
Mandate; a payer agent verifies the mandate, signs a real EIP-712
authorization with its own wallet, and settles through HSP. A
`SettlementAnchor` contract records an on-chain receipt of each
settlement on HSK Chain testnet.

```
Seller Agent ── terms ──▶ Cart Mandate (AP2/x402 v2) ──▶ HSP create_order
Payer Agent  ── verify (pay_to / amount / network) ──▶ HSP prepare_payment
             ── EIP-712 sign (TransferWithAuthorization) ──▶ finalize_payment
             ──▶ submit_payment ──▶ query_payment ──▶ payment-finalized
             ──▶ (optional) anchor receipt in SettlementAnchor (testnet)
```

## Architecture

```
hsk-horizon/
├── contracts/SettlementAnchor.sol   on-chain settlement receipt (Solidity ^0.8.20)
├── scripts/compile.mjs              solc compile → artifacts/SettlementAnchor.json
├── scripts/deploy.mjs               ethers deploy to testnet 133 (refuses mainnet 177)
├── scripts/gen-wallets.mjs          one-time throwaway testnet wallets → .env (600)
├── src/
│   ├── config.ts                    .env loader (no dependency)
│   ├── agents.ts                    SellerAgent + PayerAgent
│   ├── server.ts                    Node built-in http server, no framework (port 8787)
│   └── hsp/
│       ├── types.ts                 ChainToken, EIP-712 shapes, HspClient, buildCartMandate
│       ├── mcpClient.ts             LIVE HSP client (Streamable HTTP MCP)
│       ├── simClient.ts             LOCAL simulator, same interface, real EIP-712
│       └── index.ts                 createHspClient(mode) — HSP_MODE=sim|live
├── public/index.html                single-page dual-agent UI (no build step)
└── artifacts/                       compiled contract (generated)
```

The live client and the simulator implement the **same `HspClient`
interface**, so the agents, server and UI run identical code in both
modes. The only difference is the backend — and the UI always labels
which one is active.

## HSP modes

| Mode | How it works | Status |
| ---- | ------------ | ------ |
| `sim` (default, `HSP_MODE=sim`) | Local simulator. `prepare` returns a genuine EIP-712 `TransferWithAuthorization` payload; `finalize` verifies the signature with ecrecover and rejects anything that does not recover to the payer. The status lifecycle (`payment-verified → … → payment-finalized`) runs on timers. **Nothing is broadcast and no tx hash is ever produced** — `query` returns `txHash: undefined`, and the UI + logs label every simulated settlement. | ✅ Tested end-to-end (see TESTING.md) |
| `live` (`HSP_MODE=live`) | Talks to the HSP MCP QA server `https://mcp-qa.hashkeymerchant.com/` (Streamable HTTP MCP, 8 tools). At connect time it reads the live tool schemas with `listTools()`, maps logical argument names onto the keys the server actually declares, and treats any envelope `code != 0` as an error. | ⚠️ Not yet exercised end-to-end from this VM — see "Honest status" |

## Run it

```bash
npm install
npm run gen-wallets   # once; writes .env (mode 600). Skips if .env exists.
npm run build         # tsc → dist/
npm start             # http://localhost:8787  (PORT env overrides)
```

Then open http://localhost:8787: **1 · Send terms & create order** →
**2 · Verify, sign & pay** → watch the timeline → **3 · Anchor
settlement on-chain** (only after the contract is deployed and funded).

API: `GET /api/config` · `POST /api/terms` · `POST /api/pay` ·
`GET /api/status/:flowId` · `POST /api/anchor`.

## Testnet deployment (SettlementAnchor)

```bash
npm run compile   # solc → artifacts/SettlementAnchor.json
# Claim 1 testnet HSK for the payer address at https://faucet.hsk.xyz
# (1 HSK / address / 24h, captcha required — a human must do this)
npm run deploy    # deploys to chain 133, saves SETTLEMENT_ANCHOR_ADDRESS to .env
```

`deploy.mjs` **refuses mainnet (chainId 177)** unless `--allow-mainnet`
is passed explicitly — never pass it during the demo. It also refuses
to deploy with a zero balance instead of failing mid-transaction.

## Honest status (what is NOT verified)

- **Live MCP unreachable from this VM.** The MCP endpoint
  `https://mcp-qa.hashkeymerchant.com/` sits behind Cloudflare / an IP
  whitelist; connection attempts from this machine are blocked. The
  live client is complete and follows the documented pattern (dynamic
  schema read, logical→actual name mapping, `{code, msg, data}`
  envelope), but it has not completed a live payment from here. Flip
  `HSP_MODE=live` only from a network that can reach the endpoint.
- **Official HSP docs site unreachable.** `https://hsp-hackathon.hashkeymerchant.com/docs`
  does not load from this VM, so the flow was built from the hackathon
  brief + the reference implementation's behavior, not the official docs.
- **Token addresses are UNVERIFIED.** The USDC
  `0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6` and USDT
  `0x372325443233fEbaC1F6998aC750276468c83CC6` addresses on
  hashkey-testnet/133 come from a third-party reference implementation,
  not from official HSP documentation. Both return contract bytecode
  via `eth_getCode` (see TESTING.md), but that only proves *some*
  contract lives there — not that it is the official HSP token. They
  are used in sim mode only; live mode calls `get_chain_config` on the
  real server instead of trusting this list.
- **Sim never fakes a transaction.** Simulated settlements carry no tx
  hash and are labelled `SIMULATED` everywhere. The cryptography is
  real; the settlement is not on-chain.
- **No mainnet, no real funds, ever.** Testnet (chain 133) only; the
  demo wallets must never hold real assets.

## Submission checklist

- [x] Sim end-to-end: terms → pay → `payment-finalized` (TESTING.md)
- [x] Contract compiles; deploy script ready, funding-gated
- [ ] Faucet HSK claimed (human + captcha) → `npm run deploy`
- [ ] Live MCP reachable from demo network → flip `HSP_MODE=live`, re-test
- [x] Demo video recorded: `demo/hspay-demo.mp4` (130.8s, 1280×720, real screen recording)
- [ ] Git link for submission — no remote yet; create the GitHub repo and push (parent handles accounts)
