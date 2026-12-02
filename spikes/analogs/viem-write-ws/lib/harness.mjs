// Shared by the probes: a virtual clock, a scripted fake node behind viem's
// `custom` transport, and a few printing helpers. No network is touched.
//
// The probes make the transport with `retryCount: 0` (`nodeTransport`). viem
// retries a request three times when its error is one it calls unknown, and a
// plain error thrown by a `custom` provider with a code viem has no class for
// (a revert's code 3) is one: the `http` transport throws its own
// RpcRequestError for the same reply, which is not retried. The retries would
// only be an artifact of the fake.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import FakeTimers from '@sinonjs/fake-timers';
import { custom } from 'viem';

const require = createRequire(import.meta.url);

/** Installs a virtual clock at t = 0. Every timer of the analog runs on it. */
export function installClock() {
	return FakeTimers.install({
		now: 0,
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
	});
}

export const nodeTransport = (node) => custom(node, { retryCount: 0 });

export function versions(...names) {
	return names
		.map((name) => {
			// The entry point's package.json may not be exported, so walk up from it.
			let dir = require.resolve(name);
			for (;;) {
				dir = dir.slice(0, dir.lastIndexOf('/'));
				try {
					const pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
					if (pkg.name === name) return `${name} ${pkg.version}`;
				} catch {}
				if (!dir) return `${name} ?`;
			}
		})
		.join(', ');
}

export function header(name, ...packages) {
	console.log(`PROBE ${name}`);
	console.log(`  (${versions(...packages)})`);
}

export function section(title) {
	console.log(`\n-- ${title}`);
}

export const say = (line) => console.log(`  ${line}`);

/** Follows a promise without awaiting it, so the virtual clock can be moved. */
export function follow(promise) {
	const state = { status: 'pending', value: undefined, error: undefined, at: undefined };
	promise.then(
		(value) => Object.assign(state, { status: 'resolved', value, at: Date.now() }),
		(error) => Object.assign(state, { status: 'rejected', error, at: Date.now() })
	);
	return state;
}

/** Moves the clock in small steps until the promise settles or `limit` ms pass. */
export async function runUntilSettled(clock, state, limit, step = 100) {
	const start = Date.now();
	while (state.status === 'pending' && Date.now() - start < limit) await clock.tickAsync(step);
	return state;
}

export const hex = (n) => `0x${BigInt(n).toString(16)}`;
export const hash = (byte) => `0x${byte.toString(16).padStart(2, '0').repeat(32)}`;
export const ADDR = {
	alice: '0x00000000000000000000000000000000000a11ce',
	bob: '0x0000000000000000000000000000000000000b0b',
	token: '0x00000000000000000000000000000000000c0de0'
};

export function rpcTx({
	hash,
	from = ADDR.alice,
	to = ADDR.token,
	nonce = 7,
	value = 0,
	input = '0xa9059cbb',
	blockNumber = null,
	fee = 10
}) {
	return {
		hash,
		from,
		to,
		nonce: hex(nonce),
		value: hex(value),
		input,
		gas: hex(100000),
		maxFeePerGas: hex(fee),
		maxPriorityFeePerGas: hex(1),
		type: '0x2',
		chainId: '0x1',
		blockNumber: blockNumber === null ? null : hex(blockNumber),
		blockHash: blockNumber === null ? null : hash_(blockNumber),
		transactionIndex: blockNumber === null ? null : '0x0',
		accessList: [],
		v: '0x0',
		r: '0x1',
		s: '0x1'
	};
}

const hash_ = (blockNumber) => `0x${BigInt(blockNumber).toString(16).padStart(64, 'b')}`;

export function rpcReceipt({ hash, blockNumber, status = 1, from = ADDR.alice, to = ADDR.token }) {
	return {
		transactionHash: hash,
		blockNumber: hex(blockNumber),
		blockHash: hash_(blockNumber),
		status: hex(status),
		from,
		to,
		contractAddress: null,
		cumulativeGasUsed: hex(50000),
		effectiveGasPrice: hex(10),
		gasUsed: hex(50000),
		logs: [],
		logsBloom: `0x${'0'.repeat(512)}`,
		transactionIndex: '0x0',
		type: '0x2'
	};
}

export function rpcBlock(number, transactions = []) {
	return {
		number: hex(number),
		hash: hash_(number),
		parentHash: hash_(number - 1),
		timestamp: hex(1_700_000_000 + number * 12),
		transactions,
		gasLimit: hex(30_000_000),
		gasUsed: hex(0),
		baseFeePerGas: hex(7),
		difficulty: '0x0',
		totalDifficulty: '0x0',
		size: '0x1',
		nonce: '0x0000000000000000',
		logsBloom: `0x${'0'.repeat(512)}`,
		uncles: []
	};
}

export class RpcError extends Error {
	constructor(code, message, data) {
		super(message);
		this.code = code;
		this.data = data;
	}
}

/**
 * A scripted node. `handlers` maps a method to a function of its params; a
 * method with no handler answers "method not found" (-32601). Every request
 * is logged with the virtual time it was made at.
 */
export function fakeNode(handlers, { name = 'node' } = {}) {
	const log = [];
	return {
		name,
		log,
		handlers,
		count(method) {
			return log.filter((entry) => entry.method === method).length;
		},
		counts() {
			const out = {};
			for (const { method } of log) out[method] = (out[method] ?? 0) + 1;
			return out;
		},
		async request({ method, params }) {
			const entry = { t: Date.now(), method, params };
			log.push(entry);
			const handler = handlers[method];
			if (!handler)
				throw new RpcError(-32601, `the method ${method} does not exist/is not available`);
			const result = await handler(params ?? [], entry);
			entry.result = result;
			return result;
		}
	};
}

/** Prints a node's log as `t=<ms> method(short params)`. */
export function printLog(node, { from = 0, limit = 40 } = {}) {
	const entries = node.log.slice(from);
	for (const entry of entries.slice(0, limit))
		say(`t=${String(entry.t).padStart(6)} ${entry.method}(${short(entry.params)})`);
	if (entries.length > limit) say(`… ${entries.length - limit} more requests`);
}

export function short(params) {
	if (!params) return '';
	return params
		.map((param) => {
			if (typeof param === 'string') return param.length > 14 ? `${param.slice(0, 8)}…` : param;
			if (param && typeof param === 'object') {
				const inner = Object.entries(param)
					.filter(([, value]) => value !== undefined)
					.map(
						([key, value]) =>
							`${key}:${typeof value === 'string' && value.length > 14 ? `${value.slice(0, 8)}…` : JSON.stringify(value)}`
					)
					.join(',');
				return `{${inner}}`;
			}
			return String(param);
		})
		.join(', ');
}

export function describeError(error) {
	if (!error) return 'none';
	const name = error.name ?? error.constructor?.name;
	const message = (error.shortMessage ?? error.message ?? String(error)).split('\n')[0];
	const causes = [];
	for (let cause = error.cause; cause && causes.length < 4; cause = cause.cause)
		causes.push(cause.name ?? cause.constructor?.name);
	return `${name}: ${message}${causes.length ? ` [cause: ${causes.join(' < ')}]` : ''}`;
}
