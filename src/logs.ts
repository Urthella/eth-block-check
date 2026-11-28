// Checks an eth_getLogs answer against the logs of receipts that matched their block's hash:
// every log the filter selects must be there, unchanged, and nothing else.

import type { Log, Receipt } from "./rpc.ts";

/** Where a log sits: its block and its index there. */
export interface LogPlace {
  blockHash: string;
  logIndex: number;
}

export interface LogsResult {
  expected: number;
  served: number;
  /** Logs the receipts have and eth_getLogs left out. */
  missing: LogPlace[];
  /** Logs eth_getLogs gave that no checked receipt has, or gave twice. */
  extra: LogPlace[];
  /** Logs at the same place that differ: in address, topics, data, transaction or block number, or marked removed. */
  changed: LogPlace[];
}

const place = (log: Log): LogPlace => ({ blockHash: log.blockHash.toLowerCase(), logIndex: Number(log.logIndex) });
const key = (log: Log) => `${log.blockHash.toLowerCase()}:${Number(log.logIndex)}`;
/** All of a log but its place: hex in lowercase and numbers as numbers, as the roots decode them. */
const content = (log: Log) => JSON.stringify([log.address, log.data, ...log.topics, log.transactionHash].map((h) => h.toLowerCase()).concat([String(Number(log.transactionIndex)), String(Number(log.blockNumber)), String(log.topics.length), String(log.removed === true)]));

/** `served` is eth_getLogs' answer for these receipts' blocks and `addresses`, every address when there are none. */
export function checkLogs(receipts: Receipt[], addresses: string[], served: Log[]): LogsResult {
  const wanted = new Set(addresses.map((a) => a.toLowerCase()));
  const verified = new Map<string, Log>();
  for (const r of receipts) for (const log of r.logs) if (!wanted.size || wanted.has(log.address.toLowerCase())) verified.set(key(log), log);
  const result: LogsResult = { expected: verified.size, served: served.length, missing: [], extra: [], changed: [] };
  const seen = new Set<string>();
  for (const log of served) {
    const at = key(log);
    const receiptLog = verified.get(at);
    if (!receiptLog || seen.has(at)) result.extra.push(place(log));
    else if (content(receiptLog) !== content(log)) result.changed.push(place(log));
    seen.add(at);
  }
  for (const [at, log] of verified) if (!seen.has(at)) result.missing.push(place(log));
  return result;
}

export const logsMatch = (r: LogsResult) => !r.missing.length && !r.extra.length && !r.changed.length;
