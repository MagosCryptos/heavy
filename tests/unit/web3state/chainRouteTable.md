# How a read of the chain goes out

For every kind of read the layer makes, through every kind of client wagmi can hold for the chain, naming a block of its own or none: the route it takes (`merged`: through Multicall3, in the one request of the tick's reads at that block; `alone`: a request of its own; `each alone`: each call of a batch a request of its own; `at the number`; `as asked`: sent as it was asked, at the block it names), the function it goes out through, the block it names, and whether the block it was answered at is confirmed. Only a merged read is: Multicall3 is asked, in the same request, which block it was run at. Printed by `chainRouteTable.test.ts` from `chainRouteModel.ts`.

## A client that batches through Multicall3

- a plain call that names no block: merged. viem's multicall; naming the pin's hash, and to refuse a block that left the chain; the block confirmed; the head asked for
- a plain call that names its own number: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a plain call that names its own tag: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a plain call that names its own hash: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names no block: alone. wagmi's readContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a call that names who makes it that names its own number: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names its own tag: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names its own hash: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names no block: merged. viem's multicall; naming the pin's hash, and to refuse a block that left the chain; the block confirmed; the head asked for
- a batch of two calls that names its own number: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names its own tag: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names its own hash: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names no block: alone. wagmi's readContracts; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a batch of two calls that names who makes them that names its own number: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names its own tag: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names its own hash: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a balance that names no block: merged. viem's multicall; naming the pin's hash, and to refuse a block that left the chain; the block confirmed; the head asked for
- a balance that names its own number: as asked. wagmi's getBalance; naming the block it named; the block not confirmed; no head asked for
- a balance that names its own tag: as asked. wagmi's getBalance; naming the block it named; the block not confirmed; no head asked for
- a count of an account’s mined transactions that names no block: alone. viem's getTransactionCount; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- the code at an address that names no block: alone. viem's getCode; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- the code at an address that names its own number: as asked. wagmi's getBytecode; naming the block it named; the block not confirmed; no head asked for
- the code at an address that names its own tag: as asked. wagmi's getBytecode; naming the block it named; the block not confirmed; no head asked for
- a simulation that names no block: alone. wagmi's simulateContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a simulation that names its own number: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
- a simulation that names its own tag: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
- a simulation that names its own hash: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for

## A client that has Multicall3 and batches nothing

- a plain call that names no block: alone. wagmi's readContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a plain call that names its own number: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a plain call that names its own tag: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a plain call that names its own hash: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names no block: alone. wagmi's readContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a call that names who makes it that names its own number: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names its own tag: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names its own hash: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names no block: alone. wagmi's readContracts; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a batch of two calls that names its own number: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names its own tag: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names its own hash: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names no block: alone. wagmi's readContracts; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a batch of two calls that names who makes them that names its own number: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names its own tag: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names its own hash: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a balance that names no block: alone. viem's getBalance; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a balance that names its own number: as asked. wagmi's getBalance; naming the block it named; the block not confirmed; no head asked for
- a balance that names its own tag: as asked. wagmi's getBalance; naming the block it named; the block not confirmed; no head asked for
- a count of an account’s mined transactions that names no block: alone. viem's getTransactionCount; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- the code at an address that names no block: alone. viem's getCode; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- the code at an address that names its own number: as asked. wagmi's getBytecode; naming the block it named; the block not confirmed; no head asked for
- the code at an address that names its own tag: as asked. wagmi's getBytecode; naming the block it named; the block not confirmed; no head asked for
- a simulation that names no block: alone. wagmi's simulateContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a simulation that names its own number: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
- a simulation that names its own tag: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
- a simulation that names its own hash: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for

## A client that has no Multicall3

- a plain call that names no block: alone. wagmi's readContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a plain call that names its own number: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a plain call that names its own tag: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a plain call that names its own hash: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names no block: alone. wagmi's readContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a call that names who makes it that names its own number: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names its own tag: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names its own hash: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names no block: each alone. wagmi's readContract, 2 times; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a batch of two calls that names its own number: each alone. wagmi's readContract, 2 times; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names its own tag: each alone. wagmi's readContract, 2 times; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names its own hash: each alone. wagmi's readContract, 2 times; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names no block: each alone. wagmi's readContract, 2 times; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a batch of two calls that names who makes them that names its own number: each alone. wagmi's readContract, 2 times; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names its own tag: each alone. wagmi's readContract, 2 times; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names its own hash: each alone. wagmi's readContract, 2 times; naming the block it named; the block not confirmed; no head asked for
- a balance that names no block: alone. viem's getBalance; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a balance that names its own number: as asked. wagmi's getBalance; naming the block it named; the block not confirmed; no head asked for
- a balance that names its own tag: as asked. wagmi's getBalance; naming the block it named; the block not confirmed; no head asked for
- a count of an account’s mined transactions that names no block: alone. viem's getTransactionCount; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- the code at an address that names no block: alone. viem's getCode; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- the code at an address that names its own number: as asked. wagmi's getBytecode; naming the block it named; the block not confirmed; no head asked for
- the code at an address that names its own tag: as asked. wagmi's getBytecode; naming the block it named; the block not confirmed; no head asked for
- a simulation that names no block: alone. wagmi's simulateContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a simulation that names its own number: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
- a simulation that names its own tag: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
- a simulation that names its own hash: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for

## A client that wagmi was not given

- a plain call that names no block: alone. wagmi's readContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a plain call that names its own number: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a plain call that names its own tag: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a plain call that names its own hash: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names no block: alone. wagmi's readContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a call that names who makes it that names its own number: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names its own tag: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a call that names who makes it that names its own hash: as asked. wagmi's readContract; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names no block: alone. wagmi's readContracts; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a batch of two calls that names its own number: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names its own tag: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names its own hash: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names no block: alone. wagmi's readContracts; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a batch of two calls that names who makes them that names its own number: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names its own tag: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a batch of two calls that names who makes them that names its own hash: as asked. wagmi's readContracts; naming the block it named; the block not confirmed; no head asked for
- a balance that names no block: at the number. wagmi's getBalance; naming the pin's number; the block not confirmed; the head asked for
- a balance that names its own number: as asked. wagmi's getBalance; naming the block it named; the block not confirmed; no head asked for
- a balance that names its own tag: as asked. wagmi's getBalance; naming the block it named; the block not confirmed; no head asked for
- a count of an account’s mined transactions that names no block: at the number. wagmi's getTransactionCount; naming the pin's number; the block not confirmed; the head asked for
- the code at an address that names no block: at the number. wagmi's getBytecode; naming the pin's number; the block not confirmed; the head asked for
- the code at an address that names its own number: as asked. wagmi's getBytecode; naming the block it named; the block not confirmed; no head asked for
- the code at an address that names its own tag: as asked. wagmi's getBytecode; naming the block it named; the block not confirmed; no head asked for
- a simulation that names no block: alone. wagmi's simulateContract; naming the pin's hash, and to refuse a block that left the chain; the block not confirmed; the head asked for
- a simulation that names its own number: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
- a simulation that names its own tag: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
- a simulation that names its own hash: as asked. wagmi's simulateContract; naming the block it named; the block not confirmed; no head asked for
