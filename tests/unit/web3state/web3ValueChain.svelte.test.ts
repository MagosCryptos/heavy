import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { sharedRequest, Web3Value } from '#lib/web3state/index.js';
import { config, configure } from '#lib/web3state/config.js';
import { emptyCache, holdRead, show } from '#lib/web3state/testing.svelte.js';
import { settled } from '../../mocks/settled.js';

const MAINNET = 1;
const SEPOLIA = 11155111;

// Read by nothing but the test: with no period, and after no transaction
const alone = { every: Infinity, invalidatedBy: [] } as const;

describe('a Web3Value, on the chain the app reads', () => {
	const told = config.chain;
	// The chain the app reads, as state: an app of several chains tells the
	// layer a function that reads it
	const app = $state({ chain: MAINNET });
	let leave: (() => void) | undefined;

	beforeEach(() => {
		app.chain = MAINNET;
		configure({ chain: { id: () => app.chain } });
	});

	afterEach(async () => {
		leave?.();
		leave = undefined;
		await settled();
		emptyCache();
		// Each chain's own, which `emptyCache` reaches whichever one is read
		configure({ chain: told });
	});

	// A reader that answers with the chain it was called on, and counts
	function chainReader() {
		const read = vi.fn(async (account: string) => `${account} on ${app.chain}`);
		const value = new Web3Value({ label: 'read by chain', read, of: () => ['alice'], ...alone });
		return { read, value };
	}

	it('says which chain its value was read on, and none while it holds no value', async () => {
		const { value } = chainReader();
		expect(value.chainId).toBeNull();

		leave = show(() => value.current);
		expect(value.chainId).toBeNull();
		await settled();

		expect(value.current).toBe('alice on 1');
		expect(value.chainId).toBe(MAINNET);
	});

	it('says no chain while a failure hides the value (dropOnFailure)', async () => {
		const answers = [async () => 'landed', async () => Promise.reject(new Error('rpc down'))];
		const read = vi.fn(() => answers.shift()!());
		const value = new Web3Value({
			label: 'read and fail',
			read,
			of: () => [],
			dropOnFailure: true,
			...alone
		});
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await value.freshValue()).toBe('landed');
		expect(value.chainId).toBe(MAINNET);

		await value.freshValue().catch(() => {});

		expect(value.current).toBeNull();
		expect(value.chainId).toBeNull();
		logged.mockRestore();
	});

	it('shows nothing of the chain before once the app reads another, and reads it there', async () => {
		const { read, value } = chainReader();
		leave = show(() => [value.current, value.chainId]);
		await settled();

		app.chain = SEPOLIA;
		flushSync();

		expect(value.current).toBeNull();
		expect(value.chainId).toBeNull();
		expect(value.loading).toBe(true);
		await settled();
		expect(value.current).toBe(`alice on ${SEPOLIA}`);
		expect(value.chainId).toBe(SEPOLIA);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it('holds what each chain was read as, for a turn back', async () => {
		const { read, value } = chainReader();
		leave = show(() => value.current);
		await settled();
		app.chain = SEPOLIA;
		await settled();

		app.chain = MAINNET;
		flushSync();

		// At once, as on a visit back: before the read it starts lands
		expect(value.current).toBe('alice on 1');
		expect(value.chainId).toBe(MAINNET);
		expect(read).toHaveBeenCalledTimes(3);
	});

	it('hands a value form the value of the chain the app reads now, not the one held for another', async () => {
		const { value } = chainReader();
		expect(await value.loadedValue()).toBe('alice on 1');

		app.chain = SEPOLIA;

		expect(await value.loadedValue()).toBe(`alice on ${SEPOLIA}`);
	});

	it('is the value a test holds for the chain the app reads, and none on another', async () => {
		const { read, value } = chainReader();
		holdRead(read, ['alice'], 'held');
		leave = show(() => value.current);

		expect(value.current).toBe('held');
		app.chain = SEPOLIA;
		flushSync();
		expect(value.current).toBeNull();
	});

	it('drops a read the app turned to another chain during, and lets whoever waited on it go', async () => {
		let land!: (value: string) => void;
		const read = vi.fn(() => new Promise<string>((resolve) => (land = resolve)));
		const value = new Web3Value({ label: 'read across a turn', read, of: () => [], ...alone });
		const waited = value.freshValue();
		const landMainnet = land;

		app.chain = SEPOLIA;
		// What it asked after the turn was asked of the other chain
		landMainnet('half of each chain');
		// A wait cut short, as the platform says one: an `AbortError`
		await expect(waited).rejects.toMatchObject({
			name: 'AbortError',
			message: 'Failed to read across a turn: forgotten meanwhile'
		});

		// Not kept under the chain it began on either
		app.chain = MAINNET;
		const again = value.loadedValue();
		land('all of mainnet');
		expect(await again).toBe('all of mainnet');
		expect(read).toHaveBeenCalledTimes(2);
	});

	// A read is several calls, some in turn, and each is asked of the chain the
	// app reads as it is made. Back on the first chain as the read ends, its id
	// says nothing of where the ones in between went
	describe('turned to another chain and back while a value is read', () => {
		// A reader of two steps, each asked through the layer and answered by hand
		function inTwoSteps() {
			const asked: { of: string; answer: () => void }[] = [];
			const step = (name: string) =>
				sharedRequest(
					[name],
					() =>
						new Promise<string>((resolve) => {
							const of = `${name} on ${app.chain}`;
							asked.push({ of, answer: () => resolve(of) });
						})
				);
			const read = vi.fn(async () => {
				const collateral = await step('collateral');
				return `${collateral}, ${await step('debt')}`;
			});
			const value = new Web3Value({ label: 'read in two steps', read, of: () => [], ...alone });
			const answer = async (of: string) => {
				const at = asked.findIndex((each) => each.of === of);
				asked.splice(at, 1)[0]!.answer();
				await settled();
			};
			return { read, value, answer };
		}

		it('drops a read that asked the other one for part of it', async () => {
			const { value, answer } = inTwoSteps();
			const waited = expect(value.freshValue()).rejects.toThrow('forgotten meanwhile');

			app.chain = SEPOLIA;
			await answer('collateral on 1');
			app.chain = MAINNET;
			await answer(`debt on ${SEPOLIA}`);

			await waited;
			expect(value.current).toBeNull();
		});

		it('reads it anew for whatever shows it as it comes back, and joins no read from before', async () => {
			const { read, value, answer } = inTwoSteps();
			leave = show(() => value.current);

			app.chain = SEPOLIA;
			flushSync();
			await answer('collateral on 1');
			app.chain = MAINNET;
			flushSync();
			await answer(`debt on ${SEPOLIA}`);
			expect(value.current).toBeNull();
			expect(value.loading).toBe(true);

			await answer('debt on 1');
			expect(value.current).toBe('collateral on 1, debt on 1');
			// Of mainnet, of Sepolia, and of mainnet again
			expect(read).toHaveBeenCalledTimes(3);
		});
	});

	it('keeps no value of the chain before while the chain turned to is read (keepWhileLoading)', async () => {
		const input = $state({ amount: 1 });
		let land!: (value: string) => void;
		const read = vi.fn(
			(amount: number) =>
				new Promise<string>((resolve) => (land = (value) => resolve(`${value} for ${amount}`)))
		);
		const value = new Web3Value({
			label: 'quote by chain',
			read,
			of: () => [input.amount],
			keepWhileLoading: true,
			...alone
		});
		leave = show(() => value.current);
		land('mainnet quote');
		await settled();

		// Other arguments on the same chain: the last figure stays meanwhile
		input.amount = 2;
		flushSync();
		expect(value.current).toBe('mainnet quote for 1');
		land('mainnet quote');
		await settled();
		expect(value.current).toBe('mainnet quote for 2');

		// Another chain: its figure is no stand-in there
		app.chain = SEPOLIA;
		flushSync();
		expect(value.current).toBeNull();
		land('sepolia quote');
		await settled();
		expect(value.current).toBe('sepolia quote for 2');
	});

	it('shares a request with whoever asks the same on the same chain, and asks again on another', async () => {
		const send = vi.fn(async () => `stats of ${app.chain}`);
		const ask = () => sharedRequest(['https://api.example/stats'], send);

		expect(await ask()).toBe('stats of 1');
		expect(await ask()).toBe('stats of 1');
		app.chain = SEPOLIA;
		expect(await ask()).toBe(`stats of ${SEPOLIA}`);

		expect(send).toHaveBeenCalledTimes(2);
	});
});
