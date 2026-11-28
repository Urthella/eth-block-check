// Fetches a block and its parents by hash, checks each, and sums up.

import { type BlockResult, checkBlock } from "./check.ts";
import { type LogsResult, checkLogs, logsMatch } from "./logs.ts";
import type { Block, Receipt, Rpc } from "./rpc.ts";

export interface Fetched {
  block: Block;
  receipts: Receipt[];
  /** The hash this block was asked for by: the parent hash of the block before it. */
  asked?: string;
}

/** The block `id` names and its parents, `count` in all, each asked for by the parent hash of the one before. */
export async function collect(rpc: Rpc, id: string, count: number): Promise<Fetched[]> {
  const fetched: Fetched[] = [];
  let asked: string | undefined;
  while (fetched.length < count) {
    const block = await rpc.block(asked ?? id);
    fetched.push({ block, receipts: await rpc.receipts(block.hash), asked });
    if (BigInt(block.number) === 0n) break;
    asked = block.parentHash;
  }
  return fetched;
}

export interface LogsReport {
  from: number;
  to: number;
  /** The addresses asked for; none means every log. */
  addresses: string[];
  result?: LogsResult;
  /** Why eth_getLogs wasn't checked, when it wasn't. */
  notChecked?: string;
}

export interface Report {
  blocks: BlockResult[];
  /** The newest block's hash: what links every block here, and what to compare with a source you trust. */
  newest: string;
  /** With --logs. */
  logs?: LogsReport;
}

export function audit(fetched: Fetched[]): Report {
  const blocks = fetched.map(({ block, receipts, asked }) => {
    const result = checkBlock(block, receipts);
    // Asked by hash, the node must give that block, or the chain of parent hashes breaks here.
    if (asked && block.hash !== asked) result.problems.unshift(`asked for ${asked}, the parent of the block before, the node gave this block`);
    return result;
  });
  return { blocks, newest: fetched[0].block.hash };
}

/**
 * Asks eth_getLogs for the blocks' numbers and checks the answer against their receipts' logs,
 * only once every block matched its hash: until then, the receipts prove nothing.
 */
export async function auditLogs(rpc: Rpc, fetched: Fetched[], blocks: BlockResult[], addresses: string[]): Promise<LogsReport> {
  const [from, to] = [fetched.at(-1)!.block.number, fetched[0].block.number];
  const report: LogsReport = { from: Number(from), to: Number(to), addresses };
  if (blocks.some((b) => b.problems.length)) return { ...report, notChecked: "a block didn't match its hash, so its receipts prove nothing" };
  try {
    return { ...report, result: checkLogs(fetched.flatMap((f) => f.receipts), addresses, await rpc.logs(from, to, addresses)) };
  } catch (error) {
    // Capped or refused: the blocks' report still stands.
    return { ...report, notChecked: (error as Error).message };
  }
}

export function exitCode(report: Report): number {
  if (report.blocks.some((b) => b.problems.length) || (report.logs?.result && !logsMatch(report.logs.result))) return 1;
  return report.logs?.notChecked ? 2 : 0;
}

const number = (n: number) => n.toLocaleString("en-US");
/** The text names this many logs of each kind; --json has them all. */
const NAMED = 5;

export function describe(report: Report): string {
  const lines: string[] = [];
  for (const b of report.blocks) {
    const counts = [`${number(b.transactions)} transactions`, `${number(b.receipts)} receipts`, `${number(b.logs)} logs`, ...(b.withdrawals === undefined ? [] : [`${number(b.withdrawals)} withdrawals`])];
    lines.push(`block ${number(b.number)} ${b.hash}: ${counts.join(", ")}: ${b.problems.length ? `${b.problems.length} problems` : "matches its hash"}`);
    for (const p of b.problems) lines.push(`    ${p}`);
    for (const u of b.unchecked) lines.push(`    not checked: ${u}`);
  }
  const good = report.blocks.filter((b) => !b.problems.length).length;
  const oldest = report.blocks.at(-1)!;
  const range = report.blocks.length > 1 ? `, blocks ${number(oldest.number)} to ${number(report.blocks[0].number)} linked by their parent hashes` : "";
  const logs = report.logs;
  if (logs) {
    const filter = logs.addresses.length ? `address ${logs.addresses.join(", ")}` : "every address";
    const head = `eth_getLogs, blocks ${number(logs.from)} to ${number(logs.to)}, ${filter}`;
    const r = logs.result;
    if (!r) lines.push(`${head}: not checked: ${logs.notChecked}`);
    else {
      const counts = logsMatch(r) ? "" : `; ${r.missing.length} missing, ${r.extra.length} extra, ${r.changed.length} changed`;
      lines.push(`${head}: ${number(r.served - r.extra.length - r.changed.length)} of ${number(r.expected)} logs match the receipts${counts}`);
      for (const [kind, places] of [["missing", r.missing], ["extra", r.extra], ["changed", r.changed]] as const) {
        for (const p of places.slice(0, NAMED)) lines.push(`    ${kind}: log ${p.logIndex} of block ${p.blockHash}`);
        if (places.length > NAMED) lines.push(`    and ${number(places.length - NAMED)} more ${kind}`);
      }
    }
  }
  lines.push(`check: ${number(good)} of ${number(report.blocks.length)} blocks match their hashes${range}; compare ${report.newest} with a source you trust`);
  return lines.join("\n");
}
