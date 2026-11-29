# HSPay demo video — narration script

Target length: ~2 minutes. Recorded in headless Chromium against the live
demo server (http://localhost:8787, sim mode). English narration; on-screen
UI is in English. No background music needed.

## Shot list & narration

**0:00–0:15 — Title / what this is**
(On screen: HSPay landing, header + SIMULATED badge.)
"HSPay — agent-to-agent payments on HSK Chain, built for the HSK Chain
Horizon Hackathon, Track 2: Agent Payments and A2A Settlement. A seller
agent and a payer agent settle a purchase through the HashKey Settlement
Platform — no human in the loop."

**0:15–0:40 — Step 1: terms & Cart Mandate**
(Click "1 · Send terms & create order". Mandate JSON appears.)
"The seller agent sends payment terms — twelve fifty USDC for a demo
item — and builds an AP2 x402 Cart Mandate. HSP creates the order and
returns a flow ID. Everything the payer needs to verify is in this
mandate: who gets paid, how much, on which network."

**0:40–1:20 — Step 2: verify, sign & pay**
(Click "2 · Verify, sign & pay". Status climbs; signature + EIP-712
payload appear; timeline fills.)
"The payer agent verifies the mandate — pay-to address, amount, network
— then signs a real EIP-712 TransferWithAuthorization with its own
wallet. HSP finalizes the Payment Mandate, the gateway executes it, and
we poll to finality: payment-finalized. The signature you see is genuine
cryptography; the simulator verifies it with ecrecover before accepting
the payment."

**1:20–1:45 — Receipt & architecture**
(Receipt panel; scroll through timeline.)
"The receipt shows merchant, item, amount, both agents, and final
status. Under the hood, one HSP client interface drives two backends:
the live HSP MCP server, and a local simulator with identical behavior.
A SettlementAnchor contract records an on-chain receipt of each
settlement on HSK testnet."

**1:45–2:00 — Honest status**
(Show the SIMULATED badge / footer.)
"One honest note: this run uses the local simulator, because the HSP QA
endpoint sits behind an IP allowlist this machine has not joined yet.
The cryptography is real; the settlement is simulated — no transaction
was broadcast, and no hash is shown. The on-chain anchor deploys to HSK
testnet as soon as faucet HSK is claimed. Testnet only — never mainnet,
never real funds."

## Recording notes
- Viewport 1280×720, headless Chromium, server already running on :8787.
- Click through the real UI (no API shortcuts on screen): terms → pay →
  wait for payment-finalized → receipt.
- Do NOT click "Anchor settlement on-chain" in this cut (contract not
  deployed yet — faucet HSK pending). If faucet funds arrive, re-record
  with the anchor step included.
- Output: demo/hspay-demo.mp4 (+ keep the shot/timing log).
