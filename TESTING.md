# TESTING.md — HSPay verification log

All tests run 2026-11-29 (CST) on Node v24.22.1 / npm 10.9.4.
No money spent, no mainnet touched, no contract deployed.

## Dependencies installed

| Package | Version |
| ------- | ------- |
| ethers | 6.17.0 |
| typescript | 7.0.2 |
| solc | 0.8.39 |
| @modelcontextprotocol/sdk | 1.32.2 |
| @types/node (dev) | 26.6.11 |

Wallets: `.env` already existed (created by the coordinator, mode 600),
so `gen-wallets.mjs` correctly refused to regenerate.
Payer `0xF3Bcc997C9F94498D43A3AC6238b42D58Fd960B5`,
seller `0xF32D5E50F6439337e5873d7dF6b6CF8f10Be4ea3`.

## 1. Build — PASS

`npm run build` (tsc) exits 0. Output `dist/`:
`server.js`, `config.js`, `agents.js`, `hsp/{index,types,mcpClient,simClient}.js`.

## 2. Contract compile — PASS

`npm run compile` (solc): `Compiled SettlementAnchor.sol — ABI entries: 3
| bytecode bytes: 2075`. Artifact `artifacts/SettlementAnchor.json`.

## 3. Sim end-to-end — PASS (two runs)

Server: `node dist/server.js` → `listening on http://localhost:8787 (mode=sim, chain=133)`.

### Run 1 — flow `a3aa49c8-baa6-847f-14f7-4599bc48f3da`

- `POST /api/terms` ($12.50 USDC, "Demo item — HSK Horizon sticker pack")
  → `payment-required`, events `terms, create_order`.
- `POST /api/pay` → final status **`payment-safe`** (terminal).
  Steps: `terms, create_order, verify, prepare, sign, finalize, submit,
  status ×4` (`payment-verified → payment-processing → payment-included
  → payment-safe`). Signature `0x8c3086ddeaf18088f6…` — verified by the
  simulator with ecrecover inside `finalize` (a bad signature would have
  thrown). `txHash: null` — correctly absent in sim mode.
- `GET /api/status/:flowId` refresh → **`payment-finalized`**
  (`simulated finality — no on-chain transaction`).

### Run 2 — flow `3c9f5685-854f-f0eb-8c60-61cfb00fe3f0`

Same terms. `POST /api/pay` → `payment-safe`; `GET /api/status` after
~5s → **`payment-finalized`**. Full status sequence confirmed:
`payment-required → payment-submitted → payment-verified →
payment-processing → payment-included → payment-safe → payment-finalized`.

### Frontend

`GET /` → HTTP 200, 10,902 bytes. Dual-agent panels, mandate JSON,
signature display, timeline and receipt render (verified by serving;
interactive browser check pending coordinator).

### Anchor honesty

`POST /api/anchor` before deployment returns
`{ "anchored": false, "reason": "not deployed", "detail": "SettlementAnchor
is not deployed yet — deploy it first …" }`. No fake anchor is produced.

## 4. Token eth_getCode — both addresses HAVE bytecode

RPC `https://testnet.hsk.xyz`, `eth_chainId` → `0x85` (133) ✅.

| Token | Address | eth_getCode result |
| ----- | ------- | ------------------ |
| USDC (eip3009, 6 dec) | `0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6` | code present, 3,598 hex chars (~1,799 bytes) |
| USDT (permit2, 6 dec) | `0x372325443233fEbaC1F6998aC750276468c83CC6` | code present, 22,148 hex chars (~11,073 bytes) |

⚠️ Bytecode present ≠ officially the HSP token. These addresses come
from a third-party reference implementation and are **unverified against
official HSP docs** (docs site unreachable from this VM). Used in sim
mode only.

## 5. Deploy script — ready, funding-gated (NOT deployed)

`node scripts/deploy.mjs`:
`Connected chainId: 133` → deployer
`0xF3Bcc997C9F94498D43A3AC6238b42D58Fd960B5` → `balance: 0 wei` →
`Deployer has 0 testnet HSK. Claim faucet HSK first:
https://faucet.hsk.xyz` (exit 1). No transaction attempted.
Mainnet-refusal branch (`chainId 177` without `--allow-mainnet`) is
implemented but not live-tested — mainnet was deliberately not contacted.

## 6. UI fixes (coordinator, 2026-11-29) — PASS 3/3

Video production found two issues; both fixed in `public/index.html`
(no server change):

1. **Finality race**: `/api/pay` polling stopped at `payment-safe`
   (a `TERMINAL_STATUS`), so the UI usually never showed
   `payment-finalized` (2/16 takes). Fix: after pay returns
   `payment-safe`, the page polls `GET /api/status/:flowId` up to 15s
   until `payment-finalized`/`payment-failed`. Verified in headless
   Chromium (Patchright): **payment-finalized on screen 3/3 runs**.
2. **Horizontal overflow**: long hex lines in `<pre>` stretched the
   page to 1682px at a 1280 viewport. Fix: `minmax(0,1fr)` grid
   columns, `section { min-width: 0 }`, `pre` wraps
   (`pre-wrap` + `break-all`). Verified: `scrollWidth` = 1280.

## Still missing / not tested

- **Faucet HSK** (1 HSK / 24h, captcha — needs a human) → then `npm run deploy`.
- **Live MCP end-to-end**: `https://mcp-qa.hashkeymerchant.com/` is
  blocked from this VM (Cloudflare / IP whitelist). Live client code is
  complete but unexercised; re-test from a network that can reach it.
- Demo video recorded: `demo/hspay-demo.mp4` (130.8s, 1280×720 H.264,
  1.5 MB), real screen recording, all key frames verified legible.
