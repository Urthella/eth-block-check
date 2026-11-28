// An eth_getLogs answer against the verified receipts' logs: whole, filtered, and broken.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";

import { checkLogs, logsMatch } from "../src/logs.ts";
import type { Block, Log, Receipt } from "../src/rpc.ts";

const { blocks }: { blocks: { name: string; block: Block; receipts: Receipt[] }[] } = JSON.parse(gunzipSync(readFileSync(new URL("fixtures/mainnet.json.gz", import.meta.url))).toString());
const receipts = blocks.filter((b) => b.name.startsWith("Prague")).flatMap((b) => b.receipts);
const all = (): Log[] => structuredClone(receipts.flatMap((r) => r.logs));
const at = (log: Log) => ({ blockHash: log.blockHash, logIndex: Number(log.logIndex) });
const upper = (hex: string) => `0x${hex.slice(2).toUpperCase()}`;
// The address with the most logs in these blocks.
const counts = new Map<string, number>();
for (const log of all()) counts.set(log.address, (counts.get(log.address) ?? 0) + 1);
const [busiest] = [...counts].sort((a, b) => b[1] - a[1])[0];

test("every log, served as the receipts have them, matches", () => {
  const r = checkLogs(receipts, [], all());
  assert.ok(logsMatch(r));
  assert.equal(r.expected, all().length);
});

test("a filter by address expects only that address's logs, whatever its case", () => {
  const served = all().filter((l) => l.address === busiest);
  const r = checkLogs(receipts, [upper(busiest)], served);
  assert.deepEqual([logsMatch(r), r.expected, r.served], [true, counts.get(busiest), served.length]);
  // Receipts may give checksummed addresses: the filter still finds them.
  const checksummed = structuredClone(receipts).map((receipt) => ({ ...receipt, logs: receipt.logs.map((l) => ({ ...l, address: upper(l.address) })) }));
  const mixed = checkLogs(checksummed, [busiest], served);
  assert.deepEqual([logsMatch(mixed), mixed.expected], [true, counts.get(busiest)]);
});

test("hex in either case matches, as the roots decode it", () => {
  const served = all().map((l) => ({ ...l, data: upper(l.data), topics: l.topics.map(upper), blockHash: upper(l.blockHash), transactionHash: upper(l.transactionHash) }));
  assert.ok(logsMatch(checkLogs(receipts, [], served)));
});

test("a log left out, one added, one served twice or one changed is named", () => {
  const served = all();
  const [gone] = served.splice(10, 1);
  // Each part of a log, changed on its own.
  served[20].data += "00";
  served[21].topics[0] = `0x${"66".repeat(32)}`;
  served[22].transactionHash = `0x${"77".repeat(32)}`;
  served[23].address = `0x${"88".repeat(20)}`;
  served[24].transactionIndex = "0x999";
  served[25].blockNumber = "0x0";
  served[26].removed = true;
  served.push(served[30]);
  served.push({ ...served[40], blockHash: `0x${"55".repeat(32)}` });
  const r = checkLogs(receipts, [], served);
  assert.deepEqual(r.missing, [at(gone)]);
  assert.deepEqual(r.changed, [20, 21, 22, 23, 24, 25, 26].map((i) => at(served[i])));
  assert.deepEqual(r.extra, [at(served[30]), { blockHash: `0x${"55".repeat(32)}`, logIndex: Number(served[40].logIndex) }]);
  assert.equal(logsMatch(r), false);
});
