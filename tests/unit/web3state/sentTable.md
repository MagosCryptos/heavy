# A transaction once it is sent

What whoever looks at a `Web3Transaction` finds once the wallet has answered with its hash and the chain has done what each line says: its status, its hash, what it failed with, how many times the wallet was asked, how many times the reads followed, and the receipts `onMined` was told of. A line that ends `confirming` with the original hash, where something took its nonce, is a wait that goes on for good. Its record is its own sender and nonce, as the node it was sent through said them (`lookUpSent`); anything else that node answers counts as no record. Printed by `sentTable.test.ts` from `sentModel.ts`.

## Whoever holds it nothing

### It succeeds, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original

### It succeeds, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original

### It reverts, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original

### It reverts, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original

### It is repriced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is repriced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, no record: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, no record: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, no record: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### Nothing takes its nonce

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

## Whoever holds it stops it and runs it again while it waits

### It succeeds, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original

### It succeeds, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original

### It reverts, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one

### It reverts, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: error; hash: the original; "Transaction reverted on-chain"; sent once; reads followed the original (0 for what it changes); told of the original

### It is repriced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is repriced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, no record: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, no record: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, no record: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### Nothing takes its nonce

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

## Whoever holds it stops it, and runs it again once the chain has moved

### It succeeds, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original

### It succeeds, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original

### It reverts, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one

### It reverts, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one

### It is repriced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is repriced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node without nonce slots, no record: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- held by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- held by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- held by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- held by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- held by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- held by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of a second one
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### Nothing takes its nonce

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

## Whoever holds it stops it before the wallet answers

### It succeeds, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt

### It succeeds, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (1 for what it changes); told of no receipt

### It reverts, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt

### It reverts, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed the original (0 for what it changes); told of no receipt

### It is repriced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is repriced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: none; sent once; reads followed its replacement (1 for what it changes); told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### Nothing takes its nonce

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

## Whoever holds it sees its wait fail, and runs it again once the chain has moved

### It succeeds, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original

### It succeeds, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- held by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node with nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original
- never heard of by the read node, a node without nonce slots, no record: success; hash: the original; sent once; reads followed the original (1 for what it changes); told of the original

### It reverts, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one

### It reverts, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- held by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node with nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one
- never heard of by the read node, a node without nonce slots, no record: success; hash: a second one; sent 2 times; reads followed the original, then a second one (1 for what it changes); told of the original, then a second one

### It is repriced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is repriced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: its replacement; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is cancelled, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was cancelled from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined before the wait began

- held by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: success; hash: a second one; sent 2 times; reads followed its replacement, then a second one (2 for what it changes); told of its replacement, then a second one
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### It is replaced, mined after the wait began

- held by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: error; hash: none; "Transaction was replaced by a different one from your wallet."; sent once; reads followed its replacement (1 for what it changes); told of its replacement
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt

### Nothing takes its nonce

- held by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- held by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node with nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, its record handed: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
- never heard of by the read node, a node without nonce slots, no record: confirming; hash: the original; sent once; reads followed nothing; told of no receipt
