// Fetches a block and its parents by hash, checks each, and sums up.

import { type BlockResult, checkBlock } from "./check.ts";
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

export interface Report {
  blocks: BlockResult[];
  /** The newest block's hash: what links every block here, and what to compare with a source you trust. */
  newest: string;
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

export const exitCode = (report: Report) => (report.blocks.some((b) => b.problems.length) ? 1 : 0);

const number = (n: number) => n.toLocaleString("en-US");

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
  lines.push(`check: ${number(good)} of ${number(report.blocks.length)} blocks match their hashes${range}; compare ${report.newest} with a source you trust`);
  return lines.join("\n");
}
