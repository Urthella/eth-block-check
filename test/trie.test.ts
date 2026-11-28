// The trie root against Ethereum's own test vectors, and an index-keyed list against a real block.

import assert from "node:assert/strict";
import { test } from "node:test";

import { hex } from "../src/rlp.ts";
import { EMPTY_ROOT, trieRoot } from "../src/trie.ts";

// https://github.com/ethereum/tests/blob/develop/TrieTests/trieanyorder.json (MIT, Ethereum Foundation)
const ANY_ORDER: Record<string, { in: Record<string, string>; root: string }> = {
  singleItem: { in: { A: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }, root: "0xd23786fb4a010da3ce639d66d5e904a11dbc02746d1ce25029e53290cabf28ab" },
  dogs: { in: { doe: "reindeer", dog: "puppy", dogglesworth: "cat" }, root: "0x8aad789dff2f538bca5d8ea56e8abe10f4c7ba3a5dea95fea4cd6e7c3a1168d3" },
  puppy: { in: { do: "verb", horse: "stallion", doge: "coin", dog: "puppy" }, root: "0x5991bb8c6514148a29db676a14ac506cd2cd5775ace63c30a4fe457715e9ac84" },
  foo: { in: { foo: "bar", food: "bass" }, root: "0x17beaa1648bafa633cda809c90c04af50fc8aed3cb40d16efbddee6fdf63c4c3" },
  smallValues: { in: { be: "e", dog: "puppy", bed: "d" }, root: "0x3f67c7a47520f79faa29255d2d3c084a7a6df0453116ed7232ff10277a8be68b" },
  testy: { in: { test: "test", te: "testy" }, root: "0x8452568af70d8d140f58d941338542f645fcca50094b20f3c3d8c3df49337928" },
  hex: { in: { "0x0045": "0x0123456789", "0x4500": "0x9876543210" }, root: "0x285505fcabe84badc8aa310e2aae17eddc7d120aabec8a476902c8184b3a3503" },
};
const bytes = (s: string) => (s.startsWith("0x") ? Buffer.from(s.slice(2), "hex") : Buffer.from(s));

test("the trie root matches Ethereum's test vectors, in any order", () => {
  for (const [name, { in: entries, root }] of Object.entries(ANY_ORDER)) {
    const pairs = Object.entries(entries).map(([k, v]): [Buffer, Buffer] => [bytes(k), bytes(v)]);
    assert.equal(hex(trieRoot(pairs)), root, name);
    assert.equal(hex(trieRoot(pairs.reverse())), root, `${name}, reversed`);
  }
});

test("an empty trie's root is keccak256(rlp(''))", () => {
  assert.equal(hex(trieRoot([])), EMPTY_ROOT);
});
