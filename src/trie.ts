// The root of a Merkle-Patricia trie built from its key-value pairs, as a block's transactions,
// receipts and withdrawals roots are: each list keyed by rlp(index).

import { keccak256 } from "./keccak.ts";
import { type Rlp, encode, quantity } from "./rlp.ts";

/** keccak256(rlp("")): the root of a trie with nothing in it. */
export const EMPTY_ROOT = "0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421";

interface Entry {
  path: number[];
  value: Uint8Array;
}

const nibbles = (b: Uint8Array) => [...b].flatMap((x) => [x >> 4, x & 15]);

/** A leaf's or extension's path, packed: the first nibble says which, and whether a padding nibble follows. */
function hexPrefix(path: number[], leaf: boolean): Buffer {
  const flagged = path.length % 2 ? [(leaf ? 2 : 0) + 1, ...path] : [leaf ? 2 : 0, 0, ...path];
  return Buffer.from(Array.from({ length: flagged.length / 2 }, (_, i) => flagged[2 * i] * 16 + flagged[2 * i + 1]));
}

/** How a parent holds a child: the node itself when its encoding is under 32 bytes, its hash otherwise. */
function reference(node: Rlp): Rlp {
  const encoded = encode(node);
  return encoded.length < 32 ? node : keccak256(encoded);
}

function node(entries: Entry[]): Rlp {
  if (entries.length === 1) return [hexPrefix(entries[0].path, true), entries[0].value];
  const [first, ...rest] = entries;
  let common = 0;
  while (common < first.path.length && rest.every((e) => e.path[common] === first.path[common])) common++;
  const strip = (e: Entry, n: number) => ({ path: e.path.slice(n), value: e.value });
  if (common) return [hexPrefix(first.path.slice(0, common), false), reference(node(entries.map((e) => strip(e, common))))];
  const branch: Rlp[] = Array.from({ length: 16 }, (_, n) => {
    const under = entries.filter((e) => e.path[0] === n);
    return under.length ? reference(node(under.map((e) => strip(e, 1)))) : Buffer.alloc(0);
  });
  // A key that ends here keeps its value in the branch's 17th slot.
  return [...branch, entries.find((e) => !e.path.length)?.value ?? Buffer.alloc(0)];
}

/** The root of the trie holding these pairs; keys must be distinct. */
export function trieRoot(pairs: [key: Uint8Array, value: Uint8Array][]): Buffer {
  if (!pairs.length) return keccak256(encode(Buffer.alloc(0)));
  return keccak256(encode(node(pairs.map(([key, value]) => ({ path: nibbles(key), value })))));
}

/** The root of a list, as a block's are: item i at key rlp(i). */
export const listRoot = (items: Uint8Array[]) => trieRoot(items.map((item, i) => [encode(quantity(`0x${i.toString(16)}`)), item]));
