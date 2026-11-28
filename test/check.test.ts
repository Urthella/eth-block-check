// Checks saved mainnet blocks against their own hashes and roots, then breaks them one way at a time.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";

import { checkBlock, headerHash } from "../src/check.ts";
import { keccak256 } from "../src/keccak.ts";
import { hex } from "../src/rlp.ts";
import type { Block, Receipt } from "../src/rpc.ts";
import { type Transaction, rawTransaction } from "../src/tx.ts";

interface Saved {
  name: string;
  block: Block;
  receipts: Receipt[];
}
const load = (): { blocks: Saved[]; headers: Record<string, Record<string, string>>; type1: Transaction } => JSON.parse(gunzipSync(readFileSync(new URL("fixtures/mainnet.json.gz", import.meta.url))).toString());
const saved = (name: string) => load().blocks.find((b) => b.name === name)!;

test("each fork's header hashes to its block hash", () => {
  const { blocks, headers } = load();
  for (const [fork, header] of Object.entries(headers)) assert.equal(headerHash(header), header.hash, fork);
  for (const { name, block } of blocks) assert.equal(headerHash(block as unknown as Record<string, string>), block.hash, name);
});

test("every transaction type rebuilds to its hash, a type 1 one too", () => {
  const { blocks, type1 } = load();
  const txs = [...blocks.flatMap((b) => b.block.transactions), type1];
  assert.deepEqual([...new Set(txs.map((t) => Number(t.type)))].sort(), [0, 1, 2, 3, 4]);
  for (const tx of txs) assert.equal(hex(keccak256(rawTransaction(tx)!)), tx.hash, `${tx.hash} type ${tx.type}`);
});

test("a whole block matches its header: transactions, receipts, logs bloom, gas, withdrawals and blob gas", () => {
  for (const { name, block, receipts } of load().blocks) {
    const r = checkBlock(block, receipts);
    assert.deepEqual([r.problems, r.unchecked], [[], []], name);
    assert.equal(r.transactions, block.transactions.length);
  }
  const prague = checkBlock(saved("Prague").block, saved("Prague").receipts);
  assert.ok(prague.withdrawals! > 0 && prague.logs > 100, JSON.stringify(prague));
});

/** A saved block's result after `change` edits it or its receipts. */
function after(name: string, change: (block: Block, receipts: Receipt[]) => void) {
  const { block, receipts } = saved(name);
  change(block, receipts);
  return checkBlock(block, receipts);
}
/** Each problem's first words, which say what failed. */
const what = (problems: string[]) => problems.map((p) => p.split(/ (?:build|hashes|says|is for|used|don't|isn't|for|use) /)[0]);
const withLogs = (receipts: Receipt[]) => receipts.find((r) => r.logs.length > 1)!;

test("a changed log fails the receipts root, and only that", () => {
  const data = after("Prague", (b, receipts) => (withLogs(receipts).logs[0].data += "00"));
  assert.deepEqual(what(data.problems), ["the receipts"]);
  const preByzantium = after("pre-Byzantium", (b, receipts) => (receipts[0].root = `0x${"00".repeat(32)}`));
  assert.deepEqual(what(preByzantium.problems), ["the receipts"]);
});

test("a log left out, or a topic changed, fails the blooms too", () => {
  // A topic changed under the same blooms: neither the receipt's nor the header's matches the logs.
  const topic = after("Prague", (b, receipts) => (withLogs(receipts).logs[0].topics[0] = `0x${"11".repeat(32)}`));
  const n = saved("Prague").receipts.findIndex((r) => r.logs.length > 1);
  assert.deepEqual(what(topic.problems), ["the receipts", `receipt ${n}'s logs bloom`, "the header's logs bloom"]);
  const dropped = after("Prague", (b, receipts) => withLogs(receipts).logs.pop());
  assert.ok(what(dropped.problems).includes("the receipts"), dropped.problems.join("\n"));
  assert.ok(dropped.problems.some((p) => /^log \d+ says it's log \d+/.test(p)), "the logs after it are out of place");
});

test("a receipt left out, or another block's, fails", () => {
  const short = after("Prague", (b, receipts) => receipts.pop());
  assert.deepEqual(what(short.problems), ["166 receipts", "the receipts", "the receipts"]);
  const other = after("Prague", (b, receipts) => (receipts[3].blockHash = `0x${"22".repeat(32)}`));
  assert.ok(other.problems.some((p) => p.startsWith("receipt 3 is for transaction")), other.problems.join("\n"));
});

test("a receipt's own gas must be its share of the running total", () => {
  const r = after("Prague", (b, receipts) => (receipts[5].gasUsed = `0x${(BigInt(receipts[5].gasUsed) + 1n).toString(16)}`));
  assert.deepEqual(what(r.problems), ["receipt 5"]);
});

test("a changed transaction fails its hash and the transactions root", () => {
  const value = after("Prague", (block) => (block.transactions[7].value = "0x1"));
  assert.deepEqual(what(value.problems), ["transaction 7's fields", "the transactions"]);
  const index = after("Prague", (block) => (block.transactions[7].transactionIndex = "0x8"));
  assert.deepEqual(what(index.problems), ["transaction 7"]);
  // A blob left out of a blob transaction: its hash, the root, and the header's blob gas.
  const blob = after("Prague", (block) => block.transactions.find((t) => t.type === "0x3")!.blobVersionedHashes!.pop());
  assert.deepEqual(what(blob.problems).slice(1), ["the transactions", "the transactions' blobs"]);
});

test("a transaction type this doesn't know leaves the transactions root unchecked, not failed", () => {
  const r = after("Prague", (block) => (block.transactions[2].type = "0x5"));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.unchecked, ["transaction 2 is of type 0x5, which this doesn't know, so the transactions root isn't checked"]);
});

test("a withdrawal left out fails the withdrawals root", () => {
  const r = after("Prague", (block) => block.withdrawals!.pop());
  assert.deepEqual(what(r.problems), ["the withdrawals"]);
});

test("a changed header fails its hash", () => {
  const gas = after("Prague", (block) => (block.gasUsed = "0x1"));
  assert.deepEqual(what(gas.problems), ["the header", "the receipts"]);
  const uncles = after("Prague", (block) => (block.sha3Uncles = `0x${"33".repeat(32)}`));
  assert.deepEqual(what(uncles.problems), ["the header", "no uncles, but the header's uncles hash is 0x3333333333333333333333333333333333333333333333333333333333333333"]);
  const bloom = after("Prague", (block) => (block.logsBloom = `0x${"00".repeat(256)}`));
  assert.deepEqual(what(bloom.problems), ["the header", "the header's logs bloom"]);
  const withUncles = after("pre-Byzantium", (block) => block.uncles.push(`0x${"44".repeat(32)}`));
  assert.deepEqual(withUncles.unchecked, ["1 uncle headers aren't checked"]);
});
