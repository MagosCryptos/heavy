// A fake node behind viem's `custom` transport. No network: every JSON-RPC
// request is recorded and answered from the node's own little state.
import {
	custom,
	decodeFunctionData,
	encodeFunctionResult,
	multicall3Abi,
	numberToHex,
	parseAbi
} from 'viem';

export const token = '0x1111111111111111111111111111111111111111';
export const token2 = '0x2222222222222222222222222222222222222222';
export const alice = '0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa';
export const bob = '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB';
export const abi = parseAbi([
	'function balanceOf(address) view returns (uint256)',
	'function totalSupply() view returns (uint256)',
	'function pair() view returns (uint256 a, uint256 b)'
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The selector of a call, as a short word for the log. */
function describeCall(data) {
	if (!data) return 'no data';
	for (const candidate of [abi, multicall3Abi]) {
		try {
			const { functionName, args } = decodeFunctionData({ abi: candidate, data });
			if (functionName === 'aggregate3')
				return `aggregate3[${args[0].map((c) => describeCall(c.callData)).join(', ')}]`;
			return functionName;
		} catch {}
	}
	return data.slice(0, 10);
}

/**
 * @param {object} options
 * @param {string} options.name   the name the log lines carry
 * @param {bigint} [options.head] the node's head block
 * @param {bigint} [options.value] what `balanceOf` and `totalSupply` answer
 */
export function makeNode({ name, head = 100n, value = 1000n } = {}) {
	const node = {
		name,
		head,
		value,
		/** every request the transport was handed */
		log: [],
		/** ms each answer takes */
		delay: 0,
		/** when set, every request is first handed to it: return undefined to go on, or throw */
		intercept: null,
		/** raise the head by one after each eth_call (to show chunks landing on different blocks) */
		headMovesPerCall: false,
		/** answer inner calls with the head they were answered at instead of `value` */
		answerWithHead: false,
		count(method) {
			return node.log.filter((r) => r.method === method).length;
		},
		lines(method) {
			return node.log
				.filter((r) => !method || r.method === method)
				.map((r) => {
					if (r.method === 'eth_call')
						return `${node.name} eth_call ${describeCall(r.params[0].data)} block=${JSON.stringify(r.params[1])}`;
					return `${node.name} ${r.method} ${JSON.stringify(r.params ?? [])}`;
				});
		},
		reset() {
			node.log.length = 0;
		}
	};

	function answerInner(data) {
		const amount = node.answerWithHead ? node.head : node.value;
		for (const candidate of [abi, multicall3Abi]) {
			try {
				const { functionName, args } = decodeFunctionData({ abi: candidate, data });
				if (functionName === 'aggregate3')
					return encodeFunctionResult({
						abi: multicall3Abi,
						functionName,
						result: args[0].map((c) => ({
							success: true,
							returnData: answerInner(c.callData)
						}))
					});
				if (functionName === 'pair')
					return encodeFunctionResult({ abi, functionName, result: [amount, amount + 1n] });
				if (functionName === 'getEthBalance')
					return encodeFunctionResult({ abi: multicall3Abi, functionName, result: amount });
				if (candidate === abi) return encodeFunctionResult({ abi, functionName, result: amount });
			} catch {}
		}
		throw Object.assign(new Error('execution reverted'), { code: 3 });
	}

	// The answer is worked out from the node's state as the request arrives;
	// `delay` only holds it back, as a slow network would.
	function answerNow({ method, params }) {
		const intercepted = node.intercept?.({ method, params });
		if (intercepted !== undefined) return intercepted;
		switch (method) {
			case 'eth_chainId':
				return numberToHex(node.chainId ?? 1);
			case 'eth_blockNumber':
				return numberToHex(node.head);
			case 'eth_getBalance':
				return numberToHex(node.answerWithHead ? node.head : node.value);
			case 'net_listening':
				return true;
			case 'eth_call': {
				const answer = answerInner(params[0].data);
				if (node.headMovesPerCall) node.head += 1n;
				return answer;
			}
			default:
				throw Object.assign(new Error(`the fake node has no ${method}`), { code: -32601 });
		}
	}

	node.request = async ({ method, params }) => {
		node.log.push({ method, params });
		let answer;
		let failure;
		try {
			answer = answerNow({ method, params });
		} catch (error) {
			failure = error;
		}
		if (node.delay) await sleep(node.delay);
		if (failure) throw failure;
		return answer;
	};

	node.transport = (config = {}) => custom({ request: node.request }, config);
	return node;
}

export { sleep };
export const say = (...args) => console.log(...args);
/** JSON with bigints written as 123n. */
export const show = (value) =>
	JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));
