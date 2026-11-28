// Runs the real CLI against a fake RPC serving the saved blocks, which can be told to misbehave.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import type { Block, Receipt } from "../src/rpc.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const { blocks }: { blocks: { name: string; block: Block; receipts: Receipt[] }[] } = JSON.parse(gunzipSync(readFileSync(new URL("fixtures/mainnet.json.gz", import.meta.url))).toString());
const [byzantium, prague, parent] = ["pre-Byzantium", "Prague", "Prague parent"].map((n) => blocks.find((b) => b.name === n)!);

let rateLimits = 0;
let pruned = 0;
/** Change a log's data in the Prague block's receipts. */
let badLog = false;
/** Answer the Prague block's parent hash with another block. */
let wrongParent = false;
/** Answer with an empty body, as one public RPC does. */
let empty = false;
/** Leave this many logs, from the second on, out of eth_getLogs' answer. */
let dropLogs = 0;
/** Answer eth_getLogs with this error. */
let logsError: string | undefined;
let logsAsked = 0;

const server = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  if (empty) return response.writeHead(200).end();
  const { method, params } = JSON.parse(body);
  const reply = (result: unknown, error?: string) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(error ? { jsonrpc: "2.0", id: 1, error: { code: -32000, message: error } } : { jsonrpc: "2.0", id: 1, result }));
  if (rateLimits > 0) {
    rateLimits--;
    return response.writeHead(429).end("Too Many Requests");
  }
  if (pruned > 0 && method === "eth_getBlockReceipts") {
    pruned--;
    return reply(null, "pruned history unavailable");
  }
  const find = (pick: (b: Block) => boolean) => blocks.find((b) => pick(b.block));
  if (method === "eth_getBlockByNumber") return reply((params[0] === "latest" ? prague : find((b) => b.number === params[0]))?.block ?? null);
  if (method === "eth_getBlockByHash") return reply((wrongParent && params[0] === prague.block.parentHash ? byzantium : find((b) => b.hash === params[0]))?.block ?? null);
  if (method === "eth_getBlockReceipts") {
    const receipts = structuredClone(find((b) => b.hash === params[0])?.receipts ?? null);
    if (badLog && params[0] === prague.block.hash) receipts!.find((r) => r.logs.length)!.logs[0].data += "00";
    return reply(receipts);
  }
  if (method === "eth_getLogs") {
    logsAsked++;
    if (logsError) return reply(null, logsError);
    const { fromBlock, toBlock, address } = params[0];
    const wanted = address?.map((a: string) => a.toLowerCase());
    const inRange = blocks.filter((b) => BigInt(b.block.number) >= BigInt(fromBlock) && BigInt(b.block.number) <= BigInt(toBlock));
    const logs = inRange.sort((a, b) => Number(BigInt(a.block.number) - BigInt(b.block.number))).flatMap((b) => b.receipts.flatMap((r) => r.logs)).filter((l) => !wanted || wanted.includes(l.address.toLowerCase()));
    logs.splice(1, dropLogs);
    return reply(logs);
  }
  reply(null, `the method ${method} does not exist`);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
server.unref();
const RPC = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

function run(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [MAIN, "--rpc", RPC, ...args], { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, stdout, stderr }));
  });
}

test("the newest block and its parent match their hashes, linked, exit 0", async () => {
  const { code, stdout, stderr } = await run("--blocks", "2");
  assert.equal(code, 0, stderr);
  const lines = stdout.trim().split("\n");
  assert.match(lines[0], new RegExp(`^block 26,512,904 ${prague.block.hash}: 167 transactions, 167 receipts, [\\d,]+ logs, 16 withdrawals: matches its hash$`));
  assert.match(lines[1], /^block 26,512,903 /);
  assert.equal(lines[2], `check: 2 of 2 blocks match their hashes, blocks 26,512,903 to 26,512,904 linked by their parent hashes; compare ${prague.block.hash} with a source you trust`);
});

test("--block picks a block by number or hash, and --json prints the report", async () => {
  const { code, stdout, stderr } = await run("--block", "4000000", "--json");
  assert.equal(code, 0, stderr);
  const report = JSON.parse(stdout);
  assert.deepEqual([report.blocks.length, report.blocks[0].number, report.blocks[0].problems, report.newest], [1, 4_000_000, [], byzantium.block.hash]);
  const byHash = await run("--block", parent.block.hash);
  assert.match(byHash.stdout, /^block 26,512,903 .*matches its hash\n/);
});

test("a changed log exits 1 and says which root", async () => {
  badLog = true;
  try {
    const { code, stdout } = await run();
    assert.equal(code, 1, stdout);
    assert.match(stdout, /: 1 problems\n {4}the receipts build the root 0x[0-9a-f]{64}, not the header's receiptsRoot 0x[0-9a-f]{64}\n/);
    assert.match(stdout, /\ncheck: 0 of 1 blocks match their hashes;/);
  } finally {
    badLog = false;
  }
});

test("a parent that isn't the one asked for breaks the chain, exit 1", async () => {
  wrongParent = true;
  try {
    const { code, stdout } = await run("--blocks", "2");
    assert.equal(code, 1, stdout);
    assert.match(stdout, new RegExp(`\nblock 4,000,000 .*: 1 problems\n {4}asked for ${prague.block.parentHash}, the parent of the block before, the node gave this block\n`));
  } finally {
    wrongParent = false;
  }
});

/** The two Prague blocks' logs, oldest first, as eth_getLogs serves them. */
const logsOf = (address?: string) => [parent, prague].flatMap((b) => b.receipts.flatMap((r) => r.logs)).filter((l) => !address || l.address === address);

test("--logs checks eth_getLogs over the blocks against their receipts, by address too", async () => {
  const every = await run("--blocks", "2", "--logs");
  assert.equal(every.code, 0, every.stderr);
  assert.match(every.stdout, new RegExp(`\neth_getLogs, blocks 26,512,903 to 26,512,904, every address: ${logsOf().length.toLocaleString("en-US")} of ${logsOf().length.toLocaleString("en-US")} logs match the receipts\n`));
  const address = logsOf()[0].address;
  const one = await run("--blocks", "2", "--logs", "--address", address.toUpperCase().replace("0X", "0x"), "--json");
  assert.equal(one.code, 0, one.stderr);
  const { result } = JSON.parse(one.stdout).logs;
  assert.deepEqual([result.expected, result.served, result.missing, result.extra, result.changed], [logsOf(address).length, logsOf(address).length, [], [], []]);
});

test("logs eth_getLogs leaves out exit 1, the first five named", async () => {
  dropLogs = 7;
  try {
    const { code, stdout } = await run("--blocks", "2", "--logs");
    assert.equal(code, 1, stdout);
    const named = logsOf()
      .slice(1, 6)
      .map((l) => ` {4}missing: log ${Number(l.logIndex)} of block ${l.blockHash}\n`)
      .join("");
    assert.match(stdout, new RegExp(`logs match the receipts; 7 missing, 0 extra, 0 changed\n${named} {4}and 2 more missing\n`));
    assert.match(stdout, /\ncheck: 2 of 2 blocks match their hashes/);
  } finally {
    dropLogs = 0;
  }
});

test("eth_getLogs isn't asked when a block doesn't match: its receipts prove nothing", async () => {
  logsAsked = 0;
  badLog = true;
  wrongParent = true;
  try {
    for (const args of [[], ["--blocks", "2"]]) {
      const { code, stdout } = await run(...args, "--logs");
      assert.equal(code, 1, stdout);
      assert.match(stdout, /\neth_getLogs, blocks [\d,]+ to 26,512,904, every address: not checked: a block didn't match its hash, so its receipts prove nothing\n/);
    }
    assert.equal(logsAsked, 0);
  } finally {
    badLog = false;
    wrongParent = false;
  }
});

test("an eth_getLogs error leaves the blocks' report and exits 2", async () => {
  logsError = "query returned more than 10000 results";
  try {
    const { code, stdout } = await run("--blocks", "2", "--logs");
    assert.equal(code, 2, stdout);
    assert.match(stdout, /^block 26,512,904 .*matches its hash\n/);
    assert.match(stdout, /\neth_getLogs, blocks 26,512,903 to 26,512,904, every address: not checked: eth_getLogs: query returned more than 10000 results\n/);
  } finally {
    logsError = undefined;
  }
});

test("a rate-limited RPC, and one whose backend dropped the history, are asked again", async () => {
  rateLimits = 2;
  pruned = 1;
  const { code, stderr } = await run();
  assert.equal(code, 0, stderr);
  assert.deepEqual([rateLimits, pruned], [0, 0]);
});

test("bad arguments, a block the RPC doesn't have and an unreachable RPC exit 2", async () => {
  const address = `0x${"ab".repeat(20)}`;
  for (const args of [["--blocks", "0"], ["--blocks", "1001"], ["--block", "pending"], ["--block", "0x1234"], ["--depth", "1"], ["--address", address], ["--logs", "--address", "0x12"]]) {
    const bad = await run(...args);
    assert.equal(bad.code, 2, `${args}: ${bad.stderr}`);
    assert.match(bad.stderr, /usage: eth-block-check/);
  }
  const missing = await run("--block", "5");
  assert.deepEqual([missing.code, missing.stderr.trim()], [2, "eth-block-check: eth_getBlockByNumber: no result"]);
  empty = true;
  try {
    const blank = await run();
    assert.deepEqual([blank.code, blank.stderr.trim()], [2, "eth-block-check: eth_getBlockByNumber: a 0-byte reply that isn't JSON"]);
  } finally {
    empty = false;
  }
  const closed = await new Promise<number>((resolve) => execFile(process.execPath, [MAIN, "--rpc", "http://127.0.0.1:1"], (error) => resolve(error ? Number(error.code) : 0)));
  assert.equal(closed, 2);
});
