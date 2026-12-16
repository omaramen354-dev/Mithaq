import assert from "node:assert/strict";
import { verifyUsdtTrc20Transfer } from "../../src/lib/tron-verify";

const wallet = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"; // syntactically valid test address only
const tx = "a".repeat(64);
const event = { contract_address: wallet, event_name: "Transfer", block_timestamp: Date.now(), result: { to: wallet, value: "5000000" } };
const original = globalThis.fetch;
let requested = "";
async function withResponse(body: unknown) {
  globalThis.fetch = async (url) => {
    requested = String(url);
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return verifyUsdtTrc20Transfer(tx, 5, wallet);
}
async function main() {
  try {
    assert.equal((await withResponse({ success: true, data: [event] })).status, "verified");
    assert.match(requested, /only_confirmed=true/);
    assert.equal((await withResponse({ success: false, data: [event] })).status, "unavailable");
    assert.equal((await withResponse({ success: true, data: [] })).status, "unavailable");
    assert.equal((await withResponse({ success: true, data: [{ ...event, block_timestamp: 0 }] })).status, "unavailable");
    assert.equal((await withResponse({ success: true, data: [{ ...event, block_timestamp: Date.now() + 600_000 }] })).status, "unavailable");
    assert.equal((await withResponse({ success: true, data: [{ ...event, block_timestamp: Date.now() - 73 * 3600_000 }] })).status, "invalid");
    assert.equal((await withResponse({ success: true, data: [{ ...event, result: { to: wallet, value: "1000000" } }] })).status, "invalid");
    console.log("TRON verification: confirmed-only request, response validation, timestamp and amount checks passed (mocked API).");
  } finally { globalThis.fetch = original; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
