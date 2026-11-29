// Compiles contracts/SettlementAnchor.sol with solc and writes the
// artifact (ABI + bytecode) to artifacts/SettlementAnchor.json.
// No network access, no funds involved.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import solc from "solc";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, "contracts", "SettlementAnchor.sol"), "utf8");

const input = {
  language: "Solidity",
  sources: { "SettlementAnchor.sol": { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (output.errors ?? []).filter((e) => e.severity === "error");
for (const w of output.errors ?? []) {
  if (w.severity === "warning") console.warn("solc warning:", w.formattedMessage);
}
if (errors.length > 0) {
  for (const e of errors) console.error(e.formattedMessage);
  process.exit(1);
}
const contract = output.contracts["SettlementAnchor.sol"]["SettlementAnchor"];
mkdirSync(join(root, "artifacts"), { recursive: true });
writeFileSync(
  join(root, "artifacts", "SettlementAnchor.json"),
  JSON.stringify(
    { contractName: "SettlementAnchor", abi: contract.abi, bytecode: "0x" + contract.evm.bytecode.object },
    null,
    2
  )
);
console.log("Compiled SettlementAnchor.sol — ABI entries:", contract.abi.length, "| bytecode bytes:", contract.evm.bytecode.object.length / 2);
