import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { succeeded } from 'web3state-svelte/testing/stand-ins';
import { standInFlowContext } from '../../mocks/flowContext.js';
import {
	computeUserProxyAddress,
	USER_PROXY_IMPLEMENTATIONS
} from '#lib/internals/governance/userProxy.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';
import { testClient } from 'web3state-svelte/testing/stand-ins';

// The flow context what is mounted takes: its `start` is a test's to set, and
// starts nothing otherwise
let flowContext: ReturnType<typeof standInFlowContext<ReturnType<typeof vi.fn>>> =
	standInFlowContext(vi.fn().mockResolvedValue(true));
beforeEach(() => {
	flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
});

/**
 * The staking-claim page. The proxy stakes with doSendRewards=false, so a
 * stake top-up moves the pending V1 gains into the proxy, and the claim pays
 * those too. The page read only the pending gains: after any top-up it
 * showed 0 / 0 and kept Claim disabled.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
// The account's CREATE2 proxy under the test env's Governance address
const PROXY = computeUserProxyAddress(
	'0x0000000000000000000000000000000000000003',
	USER_PROXY_IMPLEMENTATIONS[1]!,
	ACCOUNT
);
const LUSD = '0x5f98805A4E8be255a32880FDeC7F6728C6568bA0' as const;
const WAD = 10n ** 18n;

let reads: Record<string, unknown>;
let proxyEth: bigint;
let failReads = false;
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

function answer({ functionName, args }: { functionName: string; args?: readonly unknown[] }) {
	if (failReads) throw new Error('429 Too Many Requests');
	if (!(functionName in reads)) throw new Error(`unexpected ${functionName}`);
	// The stake, its gains and the LUSD are the proxy's: the account's own are another stake's
	if (args && functionName !== 'deriveUserProxyAddress' && args[0] !== PROXY)
		throw new Error(`${functionName} asked of ${args[0]}`);
	return reads[functionName];
}

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/stake/claim/+page.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, { target, props: { Inner: Page, flowContext } });
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

/** What the row of one reward shows beside its label: the amount and symbol, or "—" */
function rewardShown(target: HTMLElement, label: 'LUSD Rewards' | 'ETH Rewards') {
	const row = [...target.querySelectorAll('.reward-item')].find(
		(item) => item.querySelector('.reward-label')?.textContent?.trim() === label
	);
	const info = row?.querySelector('.reward-info')?.textContent ?? '';
	return row?.textContent?.replace(info, '').replace(/\s+/g, ' ').trim();
}

function claimButton(target: HTMLElement) {
	return [...target.querySelectorAll('button')].find((b) =>
		b.textContent?.includes('Claim All Rewards')
	) as HTMLButtonElement;
}

describe('stake claim page', () => {
	beforeEach(() => {
		vi.resetModules();
		failReads = false;
		proxyEth = WAD / 10n;
		reads = {
			deriveUserProxyAddress: PROXY,
			lusdToken: LUSD,
			getPendingLUSDGain: 0n,
			getPendingETHGain: 0n,
			balanceOf: 5n * WAD,
			stakes: WAD
		};

		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: ACCOUNT,
						isConnected: true,
						connect: vi.fn(),
						onContextChange: () => () => {}
					}
				}) satisfies StateMock
		);

		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>())
		}));
		// The read config stands in: the app's own holds a client that batches
		// through Multicall3, and the layer reads through the client its config
		// holds, so with it every read here would go out merged. This one's
		// batches nothing, so each read is the viem action replaced below
		vi.doMock('#lib/internals/web3/config.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/web3/config.js')>()),
			wagmiConfig: { chains: [], getClient: () => testClient }
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			readContract: vi.fn(async (_config, contract) => answer(contract)),
			multicall: vi.fn(async (_config, { contracts }) => succeeded(contracts.map(answer))),
			getBalance: vi.fn(async (_config, { address }) => {
				if (failReads) throw new Error('429 Too Many Requests');
				return address === PROXY ? proxyEth : 0n;
			})
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'counts the LUSD and ETH already in the proxy, and lets them be claimed',
		async () => {
			const target = await mountPage();

			await vi.waitFor(() => expect(claimButton(target).disabled).toBe(false));
			expect(rewardShown(target, 'LUSD Rewards')).toMatch(/^5\.0+ LUSD$/);
			expect(rewardShown(target, 'ETH Rewards')).toMatch(/^0\.10* ETH$/);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Once the claim is confirmed the proxy holds nothing more: the page reads
	// the rewards again rather than showing the claimed amounts
	it(
		'reads the rewards again once the claim is confirmed',
		async () => {
			const startFlow = vi.fn().mockResolvedValue(true);
			flowContext = standInFlowContext(startFlow);
			const target = await mountPage();
			await vi.waitFor(() => expect(claimButton(target).disabled).toBe(false));
			claimButton(target).click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));

			reads.balanceOf = 0n;
			proxyEth = 0n;
			await landFlow(startFlow.mock.calls[0]);

			await vi.waitFor(() =>
				expect(rewardShown(target, 'LUSD Rewards')).toMatch(/^0(\.0+)? LUSD$/)
			);
			expect(rewardShown(target, 'ETH Rewards')).toMatch(/^0(\.0+)? ETH$/);
			expect(claimButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// It was off for the length of each read, once a block, under the pointer
	it(
		'leaves the claim on while the rewards are read again',
		async () => {
			const target = await mountPage();
			await vi.waitFor(() => expect(claimButton(target).disabled).toBe(false));
			const { multicall: readContracts } = await import('viem/actions');
			vi.mocked(readContracts).mockClear();
			vi.mocked(readContracts).mockReturnValue(new Promise(() => {}));

			const { invalidate } = await import('web3state-svelte');
			void invalidate();
			await vi.waitFor(() => expect(readContracts).toHaveBeenCalled());
			(await import('svelte')).flushSync();

			expect(claimButton(target).disabled).toBe(false);
		},
		MOUNT_TEST_TIMEOUT
	);

	// startFlow builds the steps before the modal opens, so a failure there has
	// no transaction UI to show it; and until it returns a second click would
	// start a second flow
	describe('starting the flow', () => {
		async function ready(startFlow: ReturnType<typeof vi.fn>) {
			flowContext = standInFlowContext(startFlow);
			reads.getPendingLUSDGain = WAD;
			const target = await mountPage();
			await vi.waitFor(() => expect(claimButton(target).disabled).toBe(false));
			return target;
		}

		it(
			'says why the claim could not be prepared, and goes again',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				const startFlow = vi.fn().mockRejectedValueOnce(new Error('proxy read failed'));
				const target = await ready(startFlow);

				claimButton(target).click();
				await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
				expect(target.textContent).toContain(
					'Could not prepare the transaction: proxy read failed'
				);
				expect(claimButton(target).disabled).toBe(false);

				claimButton(target).click();
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(2));
				await vi.waitFor(() => expect(target.textContent).not.toContain('Transaction not started'));
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'disables the button and says Processing while the flow starts',
			async () => {
				let release!: (started: boolean) => void;
				const startFlow = vi
					.fn()
					.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
				const target = await ready(startFlow);

				claimButton(target).click();
				const processing = () =>
					[...target.querySelectorAll('button')].find(
						(b) => b.textContent?.trim() === 'Processing...'
					);
				await vi.waitFor(() => expect(processing()?.disabled).toBe(true));

				release(true);
				await vi.waitFor(() => expect(claimButton(target).disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	it(
		'adds the pending gains to the proxy balances',
		async () => {
			reads.getPendingLUSDGain = 2n * WAD;
			reads.getPendingETHGain = WAD / 5n;
			const target = await mountPage();

			await vi.waitFor(() => expect(claimButton(target).disabled).toBe(false));
			expect(rewardShown(target, 'LUSD Rewards')).toMatch(/^7\.0+ LUSD$/);
			expect(rewardShown(target, 'ETH Rewards')).toMatch(/^0\.30* ETH$/);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Anyone can send ETH or LUSD to an account's proxy address, and V1 refuses
	// a claim made with nothing staked: the page kept offering one that reverts
	it(
		'offers no claim with nothing staked, and says what it takes',
		async () => {
			reads.stakes = 0n;
			const target = await mountPage();

			await vi.waitFor(() => expect(target.textContent).toContain('Stake LQTY to claim these'));
			expect(rewardShown(target, 'LUSD Rewards')).toMatch(/^5\.0+ LUSD$/);
			expect(claimButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it.each([
		['with a stake', WAD, 5n * WAD, /^5\.0+ LUSD$/],
		['with nothing to claim', 0n, 0n, /^0(\.0+)? LUSD$/]
	])(
		'says nothing of staking %s',
		async (_, stakes, balanceOf, lusd) => {
			reads = { ...reads, stakes, balanceOf };
			proxyEth = 0n;
			const target = await mountPage();

			await vi.waitFor(() => expect(rewardShown(target, 'LUSD Rewards')).toMatch(lusd));
			expect(target.textContent).not.toContain('Stake LQTY');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows rewards it couldn’t read as unknown, not zero',
		async () => {
			failReads = true;
			const target = await mountPage();

			await vi.waitFor(() => expect(target.textContent).toContain("Couldn't load your rewards"));
			expect(rewardShown(target, 'LUSD Rewards')).toBe('—');
			expect(rewardShown(target, 'ETH Rewards')).toBe('—');
			expect(claimButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);
});
