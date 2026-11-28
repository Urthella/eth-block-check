// Ethereum's RLP encoding, for headers, transactions, receipts and trie nodes.

export type Rlp = Uint8Array | Rlp[];

function length(prefix: number, n: number): Buffer {
  if (n < 56) return Buffer.of(prefix + n);
  const digits = n.toString(16);
  const bytes = Buffer.from(digits.length % 2 ? `0${digits}` : digits, "hex");
  return Buffer.concat([Buffer.of(prefix + 55 + bytes.length), bytes]);
}

export function encode(item: Rlp): Buffer {
  if (item instanceof Uint8Array) {
    if (item.length === 1 && item[0] < 0x80) return Buffer.from(item);
    return Buffer.concat([length(0x80, item.length), item]);
  }
  const body = Buffer.concat(item.map(encode));
  return Buffer.concat([length(0xc0, body.length), body]);
}

/** A hex quantity as minimal big-endian bytes: zero, or none, is the empty string. */
export function quantity(hex: string | undefined): Buffer {
  const n = BigInt(hex ?? "0x0");
  if (n === 0n) return Buffer.alloc(0);
  const digits = n.toString(16);
  return Buffer.from(digits.length % 2 ? `0${digits}` : digits, "hex");
}

/** Hex data as bytes, kept at its length; null (a contract creation's `to`) is the empty string. */
export const data = (hex: string | null | undefined) => Buffer.from((hex ?? "0x").slice(2), "hex");

export const hex = (b: Uint8Array) => `0x${Buffer.from(b).toString("hex")}`;
