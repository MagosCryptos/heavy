import { createPublicClient, createWalletClient, custom, http, parseAbi } from 'viem';
import { mainnet } from 'viem/chains';

// What viem makes of an answer that is an error, a wallet's or a node's: the
// real library, over a transport that answers with it

const CALL = {
	account: '0x1234567890123456789012345678901234567890',
	address: '0xdccbd7a365aee086aa3b4ede8afe895b20770ae3',
	abi: parseAbi(['function close(uint256 id)']),
	functionName: 'close',
	args: [123n]
} as const;

async function failureOf(request: Promise<unknown>): Promise<Error> {
	try {
		await request;
	} catch (error) {
		return error as Error;
	}
	throw new Error('Nothing failed');
}

/** What a contract call fails with when the wallet, asked to send it, throws `answer` */
export function walletFailure(answer: unknown): Promise<Error> {
	const request = async ({ method }: { method: string }) => {
		if (method === 'eth_chainId') return '0x1';
		throw answer;
	};
	const wallet = createWalletClient({
		chain: mainnet,
		transport: custom({ request }, { retryCount: 0 })
	});
	return failureOf(wallet.writeContract(CALL));
}

/** What a contract call fails with when the node, asked to simulate it, answers with `error` */
export function nodeFailure(error: {
	code: number;
	message: string;
	data?: string;
}): Promise<Error> {
	const node = createPublicClient({
		chain: mainnet,
		transport: http('https://rpc.example', {
			retryCount: 0,
			fetchFn: async () => Response.json({ jsonrpc: '2.0', id: 1, error })
		})
	});
	return failureOf(node.simulateContract(CALL));
}
