// Checks an eth_getLogs answer against the logs of receipts that matched their block's hash:
// every log the filter selects must be there, unchanged, and nothing else.

import type { Fetched } from "./audit.ts";
import type { Log } from "./rpc.ts";

export interface LogsResult {
  /** The addresses asked for; none means every log. */
  addresses: string[];
  expected: number;
  served: number;
  /** Logs the receipts have and eth_getLogs left out, as block:index. */
  missing: string[];
  /** Logs eth_getLogs gave that no checked receipt has. */
  extra: string[];
  /** Logs at the same place whose address, topics, data or transaction differ. */
  changed: string[];
}

const place = (log: Log) => `${log.blockHash}:${Number(log.logIndex)}`;
const same = (a: Log, b: Log) => a.address.toLowerCase() === b.address.toLowerCase() && a.data === b.data && a.transactionHash === b.transactionHash && a.topics.join() === b.topics.join();

/** `served` is what eth_getLogs returned for the fetched blocks' range and `addresses`. */
export function checkLogs(fetched: Fetched[], addresses: string[], served: Log[]): LogsResult {
  const wanted = new Set(addresses.map((a) => a.toLowerCase()));
  const expected = new Map<string, Log>();
  for (const { receipts } of fetched) for (const r of receipts) for (const log of r.logs) if (!wanted.size || wanted.has(log.address.toLowerCase())) expected.set(place(log), log);
  const result: LogsResult = { addresses, expected: expected.size, served: served.length, missing: [], extra: [], changed: [] };
  const seen = new Set<string>();
  for (const log of served) {
    const key = place(log);
    const mine = expected.get(key);
    if (!mine || seen.has(key)) result.extra.push(key);
    else if (!same(mine, log)) result.changed.push(key);
    seen.add(key);
  }
  for (const key of expected.keys()) if (!seen.has(key)) result.missing.push(key);
  return result;
}

export const logsMatch = (r: LogsResult) => !r.missing.length && !r.extra.length && !r.changed.length;
