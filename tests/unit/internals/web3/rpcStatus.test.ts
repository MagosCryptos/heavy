import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	HttpRequestError,
	InvalidInputRpcError,
	RpcRequestError,
	TimeoutError,
	type Transport
} from 'viem';
import {
	lastRpcAnswerAt,
	reportRpcAnswered,
	reportRpcFailed,
	reportingOutcomes,
	subscribeRpcAnswers,
	subscribeRpcFailures
} from '#lib/internals/web3/rpcStatus.js';

const URL = 'https://rpc.example/';

/** A transport whose requests come back with `result`, or throw `failure` */
function transport(outcome: { result: unknown } | { failure: unknown }) {
	const request = vi.fn(async (_args: unknown, _options: unknown) => {
		if ('failure' in outcome) throw outcome.failure;
		return outcome.result;
	});
	const inner = (() => ({
		config: { key: 'test', name: 'Test', type: 'test' },
		request,
		value: { kept: true }
	})) as unknown as Transport;
	return { request, inner };
}

describe('reportingOutcomes', () => {
	const stops: (() => void)[] = [];
	const answered = vi.fn();
	const failed = vi.fn();

	function listen() {
		stops.push(subscribeRpcAnswers(answered), subscribeRpcFailures(failed));
	}

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		answered.mockClear();
		failed.mockClear();
		vi.useRealTimers();
	});

	async function send(outcome: Parameters<typeof transport>[0]) {
		const { inner } = transport(outcome);
		listen();
		const wrapped = reportingOutcomes(inner)({ chain: undefined, retryCount: 0 });
		return wrapped.request({ method: 'eth_blockNumber' } as never);
	}

	it('gives back the result, and says the RPC answered', async () => {
		await expect(send({ result: '0x1' })).resolves.toBe('0x1');

		expect(answered).toHaveBeenCalledTimes(1);
		expect(failed).not.toHaveBeenCalled();
	});

	it('hands the request and its options to the transport untouched', async () => {
		const { inner, request } = transport({ result: '0x1' });
		const wrapped = reportingOutcomes(inner)({ chain: undefined, retryCount: 0 });
		const args = { method: 'eth_call', params: [] } as never;
		const options = { retryCount: 1 } as never;

		await wrapped.request(args, options);

		expect(request).toHaveBeenCalledWith(args, options);
	});

	it('keeps the rest of the transport, whose value the fallback lists its transports in', () => {
		const { inner } = transport({ result: '0x1' });

		const wrapped = reportingOutcomes(inner)({ chain: undefined, retryCount: 0 });

		expect(wrapped.config).toMatchObject({ key: 'test' });
		expect(wrapped.value).toEqual({ kept: true });
	});

	// A revert is a node that answered: it is up
	it.each([
		['an RPC error the client knows', new InvalidInputRpcError(new Error('no'))],
		[
			'a JSON-RPC error response',
			new RpcRequestError({ body: {}, error: { code: -32000, message: 'no' }, url: URL })
		]
	])('says the RPC answered for %s, and throws it', async (_label, error) => {
		await expect(send({ failure: error })).rejects.toBe(error);

		expect(answered).toHaveBeenCalledTimes(1);
		expect(failed).not.toHaveBeenCalled();
	});

	it.each([
		['an HTTP failure', new HttpRequestError({ url: URL, status: 503 })],
		['a request that timed out', new TimeoutError({ body: {}, url: URL })]
	])('says a request failed to reach the RPC for %s, and throws it', async (_label, error) => {
		await expect(send({ failure: error })).rejects.toBe(error);

		expect(failed).toHaveBeenCalledTimes(1);
		expect(answered).not.toHaveBeenCalled();
	});

	it('says nothing for an error that is not the RPC’s', async () => {
		const error = new TypeError('not a transport error');

		await expect(send({ failure: error })).rejects.toBe(error);

		expect(answered).not.toHaveBeenCalled();
		expect(failed).not.toHaveBeenCalled();
	});

	it('records when the RPC last answered', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-10-19T12:00:00Z'));

		reportRpcAnswered();

		expect(lastRpcAnswerAt()).toBe(new Date('2026-10-19T12:00:00Z').getTime());
	});

	it('stops telling a listener once it unsubscribes', () => {
		const stopAnswers = subscribeRpcAnswers(answered);
		const stopFailures = subscribeRpcFailures(failed);
		stopAnswers();
		stopFailures();

		reportRpcAnswered();
		reportRpcFailed();

		expect(answered).not.toHaveBeenCalled();
		expect(failed).not.toHaveBeenCalled();
	});
});
