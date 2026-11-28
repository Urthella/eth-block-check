// Saves the mainnet blocks the tests check: whole blocks with their receipts, headers alone for
// each fork's first block, and one type 1 transaction. Run: node scripts/fetch-fixtures.ts

import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

import { Rpc } from "../src/rpc.ts";

const rpc = new Rpc("https://ethereum-rpc.publicnode.com");
const at = (n: number) => `0x${n.toString(16)}`;

// Before Byzantium, receipts carry a state root, not a status.
const blocks = [{ name: "pre-Byzantium", ...(await whole(4_000_000)) }];
// The smallest of the 30 blocks up to 26,512,925 with transactions of types 0, 2, 3 and 4.
let smallest;
for (let n = 26_512_925; n > 26_512_895; n--) {
  const block = await rpc.block(at(n));
  const types = new Set(block.transactions.map((t) => Number(t.type)));
  if (![0, 2, 3, 4].every((t) => types.has(t))) continue;
  const size = JSON.stringify(block).length;
  if (!smallest || size < smallest.size) smallest = { n, size };
}
blocks.push({ name: "Prague", ...(await whole(smallest!.n)) }, { name: "Prague parent", ...(await whole(smallest!.n - 1)) });

// Each fork's first block: London's base fee, Shanghai's withdrawals, Cancun's blobs and beacon root, Prague's requests.
const FORKS = { London: 12_965_000, Shanghai: 17_034_870, Cancun: 19_426_587, Prague: 22_431_084 };
const headers: Record<string, unknown> = {};
for (const [fork, n] of Object.entries(FORKS)) headers[fork] = await rpc.call("eth_getBlockByNumber", [at(n), false]);

// Type 1 transactions are rare: the newest in the 200 blocks before 26,512,925.
let type1;
for (let n = 26_512_925; !type1 && n > 26_512_725; n--) type1 = (await rpc.block(at(n))).transactions.find((t) => t.type === "0x1");

async function whole(n: number) {
  const block = await rpc.block(at(n));
  return { block, receipts: await rpc.receipts(block.hash) };
}

writeFileSync(new URL("../test/fixtures/mainnet.json.gz", import.meta.url), gzipSync(JSON.stringify({ blocks, headers, type1 }), { level: 9 }));
console.log(`blocks ${blocks.map((b) => `${b.name} ${Number(b.block.number)} (${b.block.transactions.length} txs)`).join(", ")}; type 1 ${type1?.hash ?? "none found"}`);
