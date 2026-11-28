# eth-block-check

Checks what an Ethereum RPC serves for a block against the block hash, with no node of your own
and no library. For each block, `eth-block-check`:

1. **hashes the header**: the RLP of its fields, from Frontier's fifteen to Prague's twenty-one,
   must hash to the block hash;
2. **rebuilds the roots the header commits to**: each transaction's signed bytes, which must also
   hash to its hash, into the transactions root; each receipt's into the receipts root; each
   withdrawal into the withdrawals root;
3. **checks what no root covers** against what one does: each receipt's logs bloom against its
   logs and the header's against them all, each receipt's own gas against the running total,
   each log's index and transaction, and the header's blob gas against the blobs.

With `--blocks N` it walks back through the parents by hash, so one hash you trust vouches for
every block behind it. With `--logs` it also asks `eth_getLogs` for those blocks, the way an app
does, and checks the answer against the receipts it just checked: every log there, unchanged,
and nothing else. It exits 1 if anything doesn't match.

## Why

An app that reads blocks, receipts or logs from an RPC trusts it to send all of them, unchanged.
Nodes, and the providers in front of them, can get that wrong without an error: a node with a
damaged receipts database answers with fewer logs ([Envio](https://docs.envio.dev/blog/nodes-silently-miss-events)).
Yet every transaction, receipt and log is committed to by the block hash, so a client can check
them itself. `eth-block-check` does, and on real endpoints, on 2026-11-28:

- **Half of ten keyless public RPCs serve receipts, and what they serve matched.** On blocks
  26,512,851 to 26,512,900, dRPC, Tenderly and Flashbots served all 50, and publicnode and MEV
  Blocker the newest five: every header, transaction, receipt and log matched, under the hash
  Blockscout gives. The other five couldn't be checked: 1RPC refuses `eth_getBlockReceipts`,
  LlamaRPC answered with an empty body, Cloudflare with an internal error, Merkle with 429s after
  four tries, and SubQuery not at all.
- **One URL, two histories.** publicnode answered one request for block 12,300,000's receipts
  with "pruned history unavailable … earliest available 15500000", from a backend that dropped
  the history before the merge (EIP-4444), and a later one with the receipts, which matched. So
  that answer is asked again, rather than read as receipts that don't exist.
- **Some fields are in no root.** A receipt's `gasUsed`, a log's `logIndex`, and the transaction
  and block hashes beside them are the RPC's word alone: the receipts root covers only the running
  gas total and the logs themselves. So they're checked against those, as apps rely on them.
- **`eth_getLogs` gave every log, for the contracts asked.** USDC's and WETH's logs over the same
  50 blocks, 5,863 of them, were all there, unchanged, from dRPC, Tenderly, publicnode and MEV
  Blocker. Asked for every address, none of them answered for 50 blocks, and each said so rather
  than cut the answer short: dRPC caps an answer at 20,000 logs, MEV Blocker at 10,000, publicnode
  wants an address, and Tenderly calls the filter invalid. A capped answer is an error here, not a
  pass.

## Quick start

Needs Node 24 or later, and nothing else.

```sh
git clone https://github.com/Urthella/eth-block-check && cd eth-block-check
node src/main.ts --block 26512900 --blocks 3
```

```text
block 26,512,900 0x0c1c186aba8e3a4752d5a88425ee932b434b26acd562b317a565f8f4919355a9: 182 transactions, 182 receipts, 543 logs, 16 withdrawals: matches its hash
block 26,512,899 0x9e1323e42a11539493263f89266cd0c72a1a90a58ed634cb52f6990bf53d8d6d: 230 transactions, 230 receipts, 803 logs, 16 withdrawals: matches its hash
block 26,512,898 0xce8b70b033351cfd125d706c7eb186c5e6f124e1371251ad04948ade45ca0702: 463 transactions, 463 receipts, 940 logs, 16 withdrawals: matches its hash
check: 3 of 3 blocks match their hashes, blocks 26,512,898 to 26,512,900 linked by their parent hashes; compare 0x0c1c186aba8e3a4752d5a88425ee932b434b26acd562b317a565f8f4919355a9 with a source you trust
```

[Blockscout](https://eth.blockscout.com/block/26512900) gives block 26,512,900 the same hash, so
the three blocks, every transaction, receipt and log in them, are mainnet's.

- `--block N|HASH|latest|finalized|safe` picks the newest block to check: `latest` by default.
- `--blocks N` checks it and its parents, N in all: 1 by default, up to 1,000.
- `--rpc URL` picks the RPC: `https://ethereum-rpc.publicnode.com` by default. It needs
  `eth_getBlockByNumber`, `eth_getBlockByHash` and `eth_getBlockReceipts`.
- `--logs` also checks `eth_getLogs` over those blocks; `--address ADDRESS` narrows it to that
  contract's logs, and can be given more than once.
- `--json` prints the report as JSON.

Exit codes: 0 when every block matches its hash, and with `--logs` every log matches, 1 when one
doesn't, and 2 when it couldn't check: an RPC that doesn't answer, an `eth_getLogs` it refuses or
caps, or bad arguments.

## What it does

- **The header**: its fields in RLP order, each fork's appended to the last: London's base fee,
  Shanghai's withdrawals root, Cancun's blob gas and beacon root, Prague's requests hash. Their
  keccak256 must be the block hash.
- **Transactions**: each is rebuilt from the fields the RPC gives, as its EIP-2718 bytes: legacy,
  access list (type 1), dynamic fee (2), blob (3) and set-code (4). Those bytes must hash to the
  transaction's hash, and, keyed by their index, build the transactions root.
- **Receipts**: one per transaction, in order, each for its transaction in this block. Its type,
  status (or, before Byzantium, the state root after it), cumulative gas, bloom and logs build
  the receipts root.
- **What the receipts root doesn't cover**: a receipt's bloom must be its logs' addresses and
  topics, and the header's must be every receipt's; a receipt's own `gasUsed` must be what it
  adds to the running total, which must end at the header's gas used; each log's `logIndex` must
  count up through the block, beside its own transaction's and block's hashes.
- **Withdrawals** build the withdrawals root, from Shanghai on, and the blob transactions' blobs,
  at 131,072 gas each, must add up to the header's blob gas, from Cancun on.
- **Parents by hash**: with `--blocks`, each parent is asked for by the parent hash of the block
  before it, and must be that block.
- **eth_getLogs, with `--logs`**: asked once every block matched its hash, since until then their
  receipts prove nothing, for those blocks' numbers, oldest to newest, and the addresses given,
  if any. Each log it serves must be one of those receipts' logs, at the same block hash and
  index, with the same address, topics, data, transaction and block number, not marked removed,
  and served once; each log the receipts hold for those addresses must be served. Hex is compared
  in either case, as the roots decode it. Missing, extra and changed logs are each counted, and
  the first five of each named; `--json` has them all. When `eth_getLogs` refuses or caps the
  answer, the blocks' report stands and the logs read as not checked.
- **Asking again**: an RPC that answers 429 or 5xx, or whose backend dropped the block's history
  (EIP-4444), is asked again, up to three times.

## How it's checked

- **The trie**: Ethereum's own [trie tests](https://github.com/ethereum/tests/blob/develop/TrieTests/trieanyorder.json),
  in both orders, and the empty trie.
- **Real blocks**, saved by [`scripts/fetch-fixtures.ts`](scripts/fetch-fixtures.ts): block
  4,000,000, before Byzantium, block 26,512,904 with transactions of types 0, 2, 3 and 4, its
  parent, each fork's first header from London to Prague, and a type 1 transaction.
  - Each header hashes to its block hash, each transaction to its hash, and each block matches.
  - Then they're changed one way at a time: a log's data or topic, a log or receipt left out, a
    receipt of another block, a receipt's gas, a transaction's value or index, a blob, a
    withdrawal, the header's gas, bloom or uncles hash. Each fails where it should, and only
    there. A transaction type this doesn't know leaves the transactions root unchecked.
- **eth_getLogs answers** against the two Prague blocks' logs: all of them, one address's in
  either case, all of them in uppercase hex, and then one left out, one served twice, one from
  another block, and one each with its data, a topic, its transaction, its address, its
  transaction index or its block number changed, or marked removed. Each is named where it is.
- **End to end**: the CLI runs against a fake RPC serving those blocks:
  - the newest block and its parent match, by number and by hash, and `--json` prints them;
  - a changed log exits 1 naming the receipts root, and a parent that isn't the one asked for
    breaks the chain;
  - `--logs` matches over both blocks, of every address or one; seven logs left out exit 1, the
    first five named; a block that doesn't match leaves `eth_getLogs` unasked; and an
    `eth_getLogs` error keeps the blocks' report and exits 2;
  - a rate-limited RPC, and one whose backend dropped the history, are asked again;
  - bad arguments, a missing block, an empty reply and an unreachable RPC exit 2.
- **Mutation testing**: sixty-one deliberate bugs were planted one at a time, and the tests caught
  every one.
- **Live**, on 2026-11-28: blocks 26,512,851 to 26,512,900 matched on dRPC, Tenderly and
  Flashbots, and blocks 4,000,000, 12,300,000 and 15,537,394, the merge's first, on publicnode;
  `eth_getLogs` gave all 5,863 of USDC's and WETH's logs in those 50 blocks on four RPCs.

## Limits

- **The newest hash is the anchor.** It checks that what the RPC serves agrees with the hash it
  gives, not that the hash is mainnet's: compare that with a second source, a block explorer or
  a beacon light client.
- **The state root, beacon root and requests hash are taken as the header has them.** They're
  in the block hash, but rebuilding them takes the state, the beacon block or the beacon chain's
  requests.
- **Uncles aren't checked.** A block from before the merge that has some reports them as not
  checked.
- **A transaction type it doesn't know** leaves the transactions root unchecked.
- **`eth_getLogs` is asked by block number**, as apps ask it. If the chain reorganizes between
  fetching the blocks and asking for their logs, logs of the new blocks read as extra and the
  old ones' as missing: `--block finalized` avoids that.

## License

MIT
