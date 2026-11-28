// Rebuilds a transaction's signed bytes, in its EIP-2718 envelope, from the fields
// eth_getBlockByNumber returns, and a receipt's from eth_getBlockReceipts'. These are what the
// block's transactions and receipts roots commit to; a transaction's also hash to its hash.

import { keccak256 } from "./keccak.ts";
import { type Rlp, data, encode, quantity } from "./rlp.ts";
import type { Log, Receipt } from "./rpc.ts";

export interface Transaction {
  hash: string;
  type: string;
  transactionIndex: string;
  blockHash: string;
  chainId?: string;
  nonce: string;
  gas: string;
  gasPrice?: string;
  maxPriorityFeePerGas?: string;
  maxFeePerGas?: string;
  maxFeePerBlobGas?: string;
  to: string | null;
  value: string;
  input: string;
  accessList?: { address: string; storageKeys: string[] }[];
  blobVersionedHashes?: string[];
  authorizationList?: { chainId: string; address: string; nonce: string; yParity: string; r: string; s: string }[];
  v?: string;
  yParity?: string;
  r: string;
  s: string;
}

const accessList = (tx: Transaction): Rlp => (tx.accessList ?? []).map((entry) => [data(entry.address), entry.storageKeys.map(data)]);
const signature = (tx: Transaction): Rlp[] => [quantity(tx.yParity ?? tx.v), quantity(tx.r), quantity(tx.s)];
const typed = (type: number, fields: Rlp[]) => Buffer.concat([Buffer.of(type), encode(fields)]);

/** The signed transaction's bytes, or undefined for a type this doesn't know. */
export function rawTransaction(tx: Transaction): Buffer | undefined {
  const fees = [quantity(tx.maxPriorityFeePerGas), quantity(tx.maxFeePerGas), quantity(tx.gas), data(tx.to), quantity(tx.value), data(tx.input), accessList(tx)];
  switch (Number(tx.type)) {
    case 0:
      return encode([quantity(tx.nonce), quantity(tx.gasPrice), quantity(tx.gas), data(tx.to), quantity(tx.value), data(tx.input), quantity(tx.v), quantity(tx.r), quantity(tx.s)]);
    case 1:
      return typed(1, [quantity(tx.chainId), quantity(tx.nonce), quantity(tx.gasPrice), quantity(tx.gas), data(tx.to), quantity(tx.value), data(tx.input), accessList(tx), ...signature(tx)]);
    case 2:
      return typed(2, [quantity(tx.chainId), quantity(tx.nonce), ...fees, ...signature(tx)]);
    case 3:
      return typed(3, [quantity(tx.chainId), quantity(tx.nonce), ...fees, quantity(tx.maxFeePerBlobGas), (tx.blobVersionedHashes ?? []).map(data), ...signature(tx)]);
    case 4: {
      const authorizations = (tx.authorizationList ?? []).map((a) => [quantity(a.chainId), data(a.address), quantity(a.nonce), quantity(a.yParity), quantity(a.r), quantity(a.s)]);
      return typed(4, [quantity(tx.chainId), quantity(tx.nonce), ...fees, authorizations, ...signature(tx)]);
    }
    default:
      return undefined;
  }
}

/** The 2048-bit filter of a receipt's logs: each address and topic sets three of its bits. */
export function bloom(logs: Log[]): Buffer {
  const filter = Buffer.alloc(256);
  for (const log of logs) {
    for (const item of [log.address, ...log.topics]) {
      const h = keccak256(data(item));
      for (let i = 0; i < 6; i += 2) {
        const bit = ((h[i] << 8) | h[i + 1]) & 2047;
        filter[255 - (bit >> 3)] |= 1 << (bit & 7);
      }
    }
  }
  return filter;
}

/** The receipt's consensus bytes: its type, then status (or the state root, before Byzantium), gas, bloom and logs. */
export function rawReceipt(receipt: Receipt): Buffer {
  const outcome = receipt.root === undefined ? quantity(receipt.status) : data(receipt.root);
  const fields = [outcome, quantity(receipt.cumulativeGasUsed), data(receipt.logsBloom), receipt.logs.map((log) => [data(log.address), log.topics.map(data), data(log.data)])];
  const type = Number(receipt.type ?? "0x0");
  return type ? typed(type, fields) : encode(fields);
}
