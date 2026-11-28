// A small Ethereum JSON-RPC client, with the calls a block check needs.

import type { Transaction } from "./tx.ts";

const ATTEMPTS = 4;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export interface Log {
  address: string;
  topics: string[];
  data: string;
  logIndex: string;
  transactionHash: string;
  transactionIndex: string;
  blockHash: string;
  blockNumber: string;
  /** eth_getLogs' mark for a log of a block that left the chain. */
  removed?: boolean;
}

export interface Receipt {
  type?: string;
  transactionHash: string;
  transactionIndex: string;
  blockHash: string;
  /** After Byzantium; before it, the post-transaction state root. */
  status?: string;
  root?: string;
  cumulativeGasUsed: string;
  gasUsed: string;
  logsBloom: string;
  logs: Log[];
}

export interface Withdrawal {
  index: string;
  validatorIndex: string;
  address: string;
  amount: string;
}

/** A block as eth_getBlockByNumber returns it with full transactions. */
export type Block = Record<string, unknown> & {
  hash: string;
  number: string;
  parentHash: string;
  transactions: Transaction[];
  uncles: string[];
  withdrawals?: Withdrawal[];
};

export class Rpc {
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }

  async call<T>(method: string, params: unknown[]): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(this.url, { method: "POST", headers: { "content-type": "application/json", "user-agent": "eth-block-check" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(60_000) });
      // Public nodes answer bursts with 429; wait and ask again.
      if ((response.status === 429 || response.status >= 500) && attempt < ATTEMPTS) {
        await response.body?.cancel();
        await sleep(1000 * attempt);
        continue;
      }
      if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
      const text = await response.text();
      let body: { result?: T; error?: { message: string } };
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error(`${method}: a ${text.length}-byte reply that isn't JSON`);
      }
      // Load-balanced public nodes mix backends that keep all history with ones that dropped it (EIP-4444).
      if (body.error && /pruned|history/i.test(body.error.message) && attempt < ATTEMPTS) {
        await sleep(1000 * attempt);
        continue;
      }
      if (body.error) throw new Error(`${method}: ${body.error.message}`);
      if (body.result === undefined || body.result === null) throw new Error(`${method}: no result`);
      return body.result;
    }
  }

  /** `block` is a 0x number or a tag like latest. */
  block = (block: string) => this.call<Block>(/^0x[0-9a-fA-F]{64}$/.test(block) ? "eth_getBlockByHash" : "eth_getBlockByNumber", [block, true]);
  /** Asked by hash, so they're the receipts of that block and not of another at its height. */
  receipts = (hash: string) => this.call<Receipt[]>("eth_getBlockReceipts", [hash]);
  /** The logs of blocks `from` to `to`, of these addresses or, with none, of every address. */
  logs = (from: string, to: string, addresses: string[]) => this.call<Log[]>("eth_getLogs", [{ fromBlock: from, toBlock: to, ...(addresses.length ? { address: addresses } : {}) }]);
}
