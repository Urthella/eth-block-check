#!/usr/bin/env node
// eth-block-check: checks what an Ethereum RPC serves for a block against the block hash: the
// header must hash to it, and the transactions, receipts, logs and withdrawals must build the
// roots it commits to. Exits 1 if something doesn't match, 2 if it couldn't check.

import { parseArgs } from "node:util";

import { audit, auditLogs, collect, describe, exitCode } from "./audit.ts";
import { Rpc } from "./rpc.ts";

const USAGE = "usage: eth-block-check [--rpc URL] [--block N|HASH|latest|finalized|safe] [--blocks N] [--logs [--address ADDRESS]...] [--json]";
const MAX_BLOCKS = 1000;

async function main(): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        rpc: { type: "string", default: "https://ethereum-rpc.publicnode.com" },
        block: { type: "string", default: "latest" },
        blocks: { type: "string", default: "1" },
        logs: { type: "boolean" },
        address: { type: "string", multiple: true, default: [] },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.error(USAGE);
    return 0;
  }
  const bad = (why: string) => {
    console.error(`${why}\n${USAGE}`);
    return 2;
  };
  if (!/^(latest|finalized|safe|\d+|0x[0-9a-fA-F]{64})$/.test(values.block)) return bad(`--block must be a number, a block hash, latest, finalized or safe: ${values.block}`);
  const block = /^\d+$/.test(values.block) ? `0x${BigInt(values.block).toString(16)}` : values.block.toLowerCase();
  const count = /^\d+$/.test(values.blocks) ? Number(values.blocks) : 0;
  if (count < 1 || count > MAX_BLOCKS) return bad(`--blocks must be 1 to ${MAX_BLOCKS}: ${values.blocks}`);
  if (values.address.length && !values.logs) return bad("--address narrows --logs, which isn't given");
  const invalid = values.address.find((a) => !/^0x[0-9a-fA-F]{40}$/.test(a));
  if (invalid) return bad(`not an address: ${invalid}`);
  try {
    const rpc = new Rpc(values.rpc);
    const fetched = await collect(rpc, block, count);
    const report = audit(fetched);
    if (values.logs) report.logs = await auditLogs(rpc, fetched, report.blocks, values.address);
    console.log(values.json ? JSON.stringify(report, null, 2) : describe(report));
    return exitCode(report);
  } catch (error) {
    console.error(`eth-block-check: ${(error as Error).message}`);
    return 2;
  }
}

process.exitCode = await main();
