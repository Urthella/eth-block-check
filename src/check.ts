// Checks a block as an RPC serves it against its hash: the header must hash to it, and the
// transactions, receipts and withdrawals must build the roots the header commits to. What the
// roots don't cover, the logs bloom, each receipt's gas and the logs' indexes, must agree too.

import { keccak256 } from "./keccak.ts";
import { data, encode, hex, quantity } from "./rlp.ts";
import type { Block, Receipt } from "./rpc.ts";
import { listRoot } from "./trie.ts";
import { bloom, rawReceipt, rawTransaction } from "./tx.ts";

/**
 * The header's fields in RLP order, each with how it's encoded. Later forks append fields, so a
 * header carries a prefix of the list: London's base fee, Shanghai's withdrawals root, Cancun's
 * blob gas and beacon root, Prague's requests hash.
 */
const FIELDS: [string, "data" | "quantity"][] = [
  ["parentHash", "data"], ["sha3Uncles", "data"], ["miner", "data"], ["stateRoot", "data"], ["transactionsRoot", "data"], ["receiptsRoot", "data"],
  ["logsBloom", "data"], ["difficulty", "quantity"], ["number", "quantity"], ["gasLimit", "quantity"], ["gasUsed", "quantity"], ["timestamp", "quantity"],
  ["extraData", "data"], ["mixHash", "data"], ["nonce", "data"], ["baseFeePerGas", "quantity"], ["withdrawalsRoot", "data"], ["blobGasUsed", "quantity"],
  ["excessBlobGas", "quantity"], ["parentBeaconBlockRoot", "data"], ["requestsHash", "data"],
];

export function headerHash(header: Record<string, string>): string {
  const items: Buffer[] = [];
  for (const [name, kind] of FIELDS) {
    if (header[name] === undefined) break;
    items.push(kind === "data" ? data(header[name]) : quantity(header[name]));
  }
  return hex(keccak256(encode(items)));
}

/** keccak256(rlp([])): the uncles hash of a block with none, as every block since the merge is. */
const NO_UNCLES = "0x1dcc4de8dec75d7aab85b567b6ccd41ad312451b948a7413f0a142fd40d49347";
const GAS_PER_BLOB = 131_072n;

export interface BlockResult {
  number: number;
  hash: string;
  transactions: number;
  receipts: number;
  logs: number;
  /** From Shanghai on. */
  withdrawals?: number;
  /** What doesn't match. */
  problems: string[];
  /** What couldn't be checked, and why. */
  unchecked: string[];
}

export function checkBlock(block: Block, receipts: Receipt[]): BlockResult {
  const header = block as unknown as Record<string, string>;
  const { transactions: txs, withdrawals } = block;
  const result: BlockResult = { number: Number(block.number), hash: block.hash, transactions: txs.length, receipts: receipts.length, logs: 0, withdrawals: withdrawals?.length, problems: [], unchecked: [] };
  const problem = (why: string) => result.problems.push(why);
  const root = (name: string, built: Uint8Array, field: string) => {
    if (hex(built) !== header[field]) problem(`the ${name} build the root ${hex(built)}, not the header's ${field} ${header[field]}`);
  };

  const hash = headerHash(header);
  if (hash !== block.hash) problem(`the header hashes to ${hash}, not to the block hash`);

  const raws = txs.map(rawTransaction);
  for (const [i, tx] of txs.entries()) {
    const raw = raws[i];
    if (!raw) result.unchecked.push(`transaction ${i} is of type ${tx.type}, which this doesn't know, so the transactions root isn't checked`);
    else if (hex(keccak256(raw)) !== tx.hash) problem(`transaction ${i}'s fields don't hash to its hash ${tx.hash}`);
    if (Number(tx.transactionIndex) !== i || tx.blockHash !== block.hash) problem(`transaction ${i} says it's transaction ${Number(tx.transactionIndex)} of block ${tx.blockHash}`);
  }
  if (raws.every((raw) => raw)) root("transactions", listRoot(raws as Buffer[]), "transactionsRoot");

  if (receipts.length !== txs.length) problem(`${receipts.length} receipts for ${txs.length} transactions`);
  root("receipts", listRoot(receipts.map(rawReceipt)), "receiptsRoot");
  const blockBloom = Buffer.alloc(256);
  let gas = 0n;
  for (const [i, r] of receipts.entries()) {
    if (txs[i] && (r.transactionHash !== txs[i].hash || r.blockHash !== block.hash)) problem(`receipt ${i} is for transaction ${r.transactionHash} of block ${r.blockHash}, not transaction ${i} of this one`);
    const logsBloom = bloom(r.logs);
    if (!logsBloom.equals(data(r.logsBloom))) problem(`receipt ${i}'s logs bloom isn't its logs'`);
    for (let b = 0; b < 256; b++) blockBloom[b] |= logsBloom[b];
    // A receipt's own gas isn't in the root: only the running total is.
    const cumulative = BigInt(r.cumulativeGasUsed);
    if (BigInt(r.gasUsed) !== cumulative - gas) problem(`receipt ${i} says it used ${BigInt(r.gasUsed)} gas, but the running total grew by ${cumulative - gas}`);
    gas = cumulative;
    for (const log of r.logs) {
      if (Number(log.logIndex) !== result.logs || log.transactionHash !== r.transactionHash || log.blockHash !== block.hash) problem(`log ${result.logs} says it's log ${Number(log.logIndex)} of transaction ${log.transactionHash} in block ${log.blockHash}`);
      result.logs++;
    }
  }
  if (!blockBloom.equals(data(header.logsBloom))) problem("the header's logs bloom isn't the receipts' logs'");
  if (gas !== BigInt(header.gasUsed)) problem(`the receipts use ${gas} gas, the header says ${BigInt(header.gasUsed)}`);

  if (header.withdrawalsRoot !== undefined) root("withdrawals", listRoot((withdrawals ?? []).map((w) => encode([quantity(w.index), quantity(w.validatorIndex), data(w.address), quantity(w.amount)]))), "withdrawalsRoot");
  if (header.blobGasUsed !== undefined) {
    const blobGas = BigInt(txs.reduce((n, tx) => n + (tx.blobVersionedHashes?.length ?? 0), 0)) * GAS_PER_BLOB;
    if (blobGas !== BigInt(header.blobGasUsed)) problem(`the transactions' blobs use ${blobGas} blob gas, the header says ${BigInt(header.blobGasUsed)}`);
  }
  if (block.uncles.length) result.unchecked.push(`${block.uncles.length} uncle headers aren't checked`);
  else if (header.sha3Uncles !== NO_UNCLES) problem(`no uncles, but the header's uncles hash is ${header.sha3Uncles}`);
  return result;
}
