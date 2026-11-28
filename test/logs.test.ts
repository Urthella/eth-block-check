// An eth_getLogs answer against the verified receipts' logs: whole, filtered, and broken.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";

import { checkLogs, logsMatch } from "../src/logs.ts";
import type { Block, Log, Receipt } from "../src/rpc.ts";

const { blocks }: { blocks: { name: string; block: Block; receipts: Receipt[] }[] } = JSON.parse(gunzipSync(readFileSync(new URL("fixtures/mainnet.json.gz", import.meta.url))).toString());
const fetched = blocks.filter((b) => b.name.startsWith("Prague")).map(({ block, receipts }) => ({ block, receipts }));
const all = (): Log[] => structuredClone(fetched.flatMap((f) => f.receipts.flatMap((r) => r.logs)));
// The address with the most logs in these blocks.
const counts = new Map<string, number>();
for (const log of all()) counts.set(log.address, (counts.get(log.address) ?? 0) + 1);
const [busiest] = [...counts].sort((a, b) => b[1] - a[1])[0];

test("every log, served as the receipts have them, matches", () => {
  const r = checkLogs(fetched, [], all());
  assert.ok(logsMatch(r));
  assert.equal(r.expected, all().length);
});

test("a filter by address expects only that address's logs, whatever its case", () => {
  const served = all().filter((l) => l.address === busiest);
  const r = checkLogs(fetched, [busiest.toUpperCase().replace("0X", "0x")], served);
  assert.deepEqual([logsMatch(r), r.expected, r.served], [true, counts.get(busiest), served.length]);
});

test("a log left out, one added, one served twice or one changed is named", () => {
  const served = all();
  const [gone] = served.splice(10, 1);
  // Each part of a log, changed on its own.
  served[20].data += "00";
  served[21].topics[0] = `0x${"66".repeat(32)}`;
  served[22].transactionHash = `0x${"77".repeat(32)}`;
  served[23].address = `0x${"88".repeat(20)}`;
  served.push(served[30]);
  served.push({ ...served[40], blockHash: `0x${"55".repeat(32)}` });
  const r = checkLogs(fetched, [], served);
  assert.deepEqual(r.missing, [`${gone.blockHash}:${Number(gone.logIndex)}`]);
  assert.deepEqual(r.changed, [20, 21, 22, 23].map((i) => `${served[i].blockHash}:${Number(served[i].logIndex)}`));
  assert.deepEqual(r.extra, [`${served[30].blockHash}:${Number(served[30].logIndex)}`, `0x${"55".repeat(32)}:${Number(served[40].logIndex)}`]);
  assert.equal(logsMatch(r), false);
});
