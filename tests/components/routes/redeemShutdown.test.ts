import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { headMovingOn } from 'web3state-svelte/testing/stand-ins';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

/**
 * The shutdown (urgent) redemption page, which had no tests. It picks the
 * troves, the BOLD amount and the collateral floor the transaction signs.
 * The rules live in internals/protocol/rules.ts; these tests check the request the
 * page builds from what the user typed and ticked.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;
const PRICE = 2000n * WAD;

// At $2000: A absorbs its 1,000 debt, B its 3,000 debt
const TROVE_A = { troveId: 0xaaaan, debt: 1000n * WAD, coll: WAD, interestRate: 5n * 10n ** 16n };
const TROVE_B = {
	troveId: 0xbbbbn,
	debt: 3000n * WAD,
	coll: 2n * WAD,
	interestRate: 6n * 10n ** 16n
};

// 1,500 BOLD at $2000 with the 2% bonus
const EXPECTED_COLL = (1500n * WAD * 102n) / 100n / 2000n;

let cleanup: (() => void) | null = null;
let mockStartFlow: ReturnType<typeof vi.fn>;
let prices: Record<string, unknown>;
// Whether the wallet is connected, and how its BOLD balance reads
let connected: boolean;
// What the wallet holds of BOLD; null while it is not read yet
let boldBalance: bigint | null;
// The branches in shutdown, which the page offers as tabs when there are several
let shutdownBranches: { branchId: BranchId; symbol: CollateralSymbol }[];
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/redeem/shutdown/+page.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, {
		target,
		props: { Inner: Page, flowContext: standInFlowContext(mockStartFlow) }
	});
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

function setAmount(target: HTMLElement, value: string) {
	const input = target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

function setSlippage(target: HTMLElement, value: string) {
	const input = target.querySelector('input[type="number"]') as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

function redeemButton(target: HTMLElement) {
	return [...target.querySelectorAll('button')].find(
		(el) => el.textContent?.trim() === 'Redeem BOLD'
	) as HTMLButtonElement;
}

async function submit(target: HTMLElement) {
	await vi.waitFor(() => expect(redeemButton(target).disabled).toBe(false));
	redeemButton(target).click();
	await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));
	return mockStartFlow.mock.calls[0]![0];
}

describe('shutdown redemption page', () => {
	beforeEach(() => {
		vi.resetModules();
		connected = true;
		shutdownBranches = [{ branchId: 1, symbol: 'WSTETH' }];
		boldBalance = 10_000n * WAD;
		mockStartFlow = vi.fn().mockResolvedValue(true);
		prices = {
			getRawPrice: () => PRICE,
			loading: false,
			isStale: () => false,
			oracleFailed: () => false
		};
		// Nothing here reads the chain but the block clock, which asks for the
		// head once a block time and beats for a new block
		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>())
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			getBlock: headMovingOn()
		}));
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: ACCOUNT,
						get isConnected() {
							return connected;
						},
						chainId: 1,
						connect: vi.fn(),
						onContextChange: () => () => {},
						get boldBalance() {
							return boldBalance;
						}
					},
					prices,
					shutdown: {
						get branchesInShutdown() {
							return shutdownBranches;
						},
						branchStatuses: [],
						loading: false
					}
				}) satisfies StateMock
		);
		vi.doMock('#lib/internals/redemption/redeemableTroves.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/redemption/redeemableTroves.js')>()),
			fetchRedeemableTroves: vi.fn().mockResolvedValue([TROVE_A, TROVE_B])
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// A confirmed redemption spends BOLD and changes the troves it redeemed
	it(
		'clears the amount and reads the troves again once confirmed',
		async () => {
			const target = await mountPage();
			setAmount(target, '1500');
			await submit(target);

			// The wallet's BOLD is read again by the wallet state object
			// (tests/unit/state/account/walletBalances.test.ts)
			const urgent = await import('#lib/internals/redemption/redeemableTroves.js');
			const reads = vi.mocked(urgent.fetchRedeemableTroves).mock.calls.length;
			await landFlow(mockStartFlow.mock.calls[0]);

			await vi.waitFor(() =>
				expect(vi.mocked(urgent.fetchRedeemableTroves).mock.calls.length).toBe(reads + 1)
			);
			expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe('');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'redeems against the most redeemable trove with a 1% collateral floor',
		async () => {
			const target = await mountPage();
			setAmount(target, '1500');

			expect(await submit(target)).toEqual({
				recipeId: 'urgentRedemption',
				account: ACCOUNT,
				branchId: 1,
				boldAmount: 1500n * WAD,
				troveIds: [TROVE_B.troveId],
				minCollateral: (EXPECTED_COLL * 99n) / 100n
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'quotes the USD value of the collateral at the branch price',
		async () => {
			const target = await mountPage();
			setAmount(target, '1500');

			await vi.waitFor(() => expect(target.textContent).toContain('Redemption Summary'));
			// 0.765 wstETH at $2000
			expect(target.querySelector('.summary-usd')?.textContent?.replace(/\s+/g, '')).toBe(
				'$1,530.00'
			);
			expect(target.textContent).toContain('Included 2% bonus');
			expect(target.textContent).not.toContain('oracle has failed');
			expect(target.textContent).not.toContain('last recorded');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A branch whose oracle failed pays out at the last price the protocol
	// recorded, for good. With that at $3,000 and ETH at $1,555 the page showed
	// $1,020.00 and a 2% bonus for 1,000 BOLD, and paid ETH worth $529
	it(
		'claims no market value and no bonus once the branch’s oracle has failed',
		async () => {
			prices.oracleFailed = (symbol: string) => symbol === 'WSTETH';
			prices.isStale = prices.oracleFailed;
			const target = await mountPage();
			const page = () => target.textContent!.replace(/\s+/g, ' ');
			// Before anything is typed
			await vi.waitFor(() =>
				expect(page()).toContain(
					"The wstETH oracle has failed, so this branch pays out at the protocol's fallback price of $ 2,000.00 and not at the market's. If wstETH trades more than 2% below that, the wstETH you receive is worth less than the BOLD you redeem."
				)
			);

			setAmount(target, '1500');
			await vi.waitFor(() => expect(page()).toContain('Redemption Summary'));
			expect(target.querySelector('.summary-usd')).toBeNull();
			expect(page()).toContain('Included 2% over the fallback price');
			expect(page()).not.toContain('Included 2% bonus');
			// What the branch pays is worked out at that price all the same
			expect(page()).toContain('0.765000 wstETH');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'marks the dollar value of a price that could not be read just now',
		async () => {
			prices.isStale = (symbol: string) => symbol === 'WSTETH';
			const target = await mountPage();
			setAmount(target, '1500');

			await vi.waitFor(() =>
				expect(target.querySelector('.stale-price')?.textContent?.trim()).toBe('last recorded')
			);
			expect(target.querySelector('.summary-usd')?.textContent?.replace(/\s+/g, '')).toBe(
				'$1,530.00'
			);
			expect(target.textContent).not.toContain('oracle has failed');
		},
		MOUNT_TEST_TIMEOUT
	);

	// Without a price every trove absorbed nothing: "Only 0 BOLD can be
	// redeemed", and a summary receiving 0 for $0.00
	it(
		"says the price couldn't be loaded instead of quoting without it",
		async () => {
			prices.getRawPrice = () => undefined;
			const target = await mountPage();
			setAmount(target, '1500');

			await vi.waitFor(() => expect(target.textContent).toContain('Price Unavailable'));
			expect(target.textContent).not.toContain('Amount Capped');
			expect(target.textContent).not.toContain('Redemption Summary');
			expect(redeemButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// It said "against the 2 redeemable troves of this branch" and promised a
	// follow-up, whatever was ticked and though nothing was left to follow up on
	describe('an amount that is more than the troves take', () => {
		const page = (target: HTMLElement) => target.textContent!.replace(/\s+/g, ' ');
		const summaryRow = (target: HTMLElement, label: string) =>
			[...target.querySelectorAll('.summary-row')]
				.find((row) => row.textContent?.includes(label))
				?.querySelector('.summary-value')
				?.textContent?.replace(/\s+/g, ' ')
				.trim();
		const box = (target: HTMLElement, name: string) =>
			target.querySelector<HTMLInputElement>(`input[aria-label="Select trove ${name}"]`)!;

		async function pickByHand(target: HTMLElement) {
			[...target.querySelectorAll('label')]
				.find((el) => el.textContent?.includes('Select troves manually'))!
				.querySelector('input')!
				.click();
			await vi.waitFor(() => expect(box(target, '0x0000…aaaa')).not.toBeNull());
		}

		it(
			'says that is all the branch has left when every trove is taken',
			async () => {
				const target = await mountPage();
				setAmount(target, '5000');

				await vi.waitFor(() => expect(target.textContent).toContain('Amount Capped'));
				expect(page(target)).toContain(
					'This branch has only 4,000.00 BOLD left to redeem. The rest of the amount stays in your wallet.'
				);
				expect(page(target)).not.toContain('follow-up');
				expect(summaryRow(target, 'Troves redeemed against')).toBe('2');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'counts the troves picked by hand, and says to pick more or to pick at all',
			async () => {
				const target = await mountPage();
				await pickByHand(target);
				setAmount(target, '5000');

				await vi.waitFor(() => expect(page(target)).toContain('No Troves Picked'));
				expect(page(target)).not.toContain('Amount Capped');
				expect(redeemButton(target).disabled).toBe(true);

				box(target, '0x0000…bbbb').click();
				await vi.waitFor(() =>
					expect(page(target)).toContain(
						'The trove you picked takes only 3,000.00 BOLD. Pick more to redeem more.'
					)
				);
				expect(redeemButton(target).disabled).toBe(false);

				// Every trove of the branch: there are no more to pick
				box(target, '0x0000…aaaa').click();
				await vi.waitFor(() =>
					expect(page(target)).toContain('This branch has only 4,000.00 BOLD left to redeem.')
				);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'counts the troves the amount draws on, of the ones picked',
			async () => {
				const target = await mountPage();
				await pickByHand(target);
				setAmount(target, '900');
				box(target, '0x0000…aaaa').click();
				box(target, '0x0000…bbbb').click();

				await vi.waitFor(() =>
					expect(summaryRow(target, 'Troves redeemed against')).toBe('1 of the 2 picked')
				);
				expect(page(target)).not.toContain('Amount Capped');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	it(
		'uses the slippage typed, and the 0.1% minimum when the field is cleared',
		async () => {
			const target = await mountPage();
			setAmount(target, '1500');
			setSlippage(target, '2');
			await vi.waitFor(() =>
				expect(target.textContent).toContain('Minimum received (2% slippage)')
			);
			setSlippage(target, '');
			await vi.waitFor(() =>
				expect(target.textContent).toContain('Minimum received (0.1% slippage)')
			);

			expect((await submit(target)).minCollateral).toBe((EXPECTED_COLL * 999n) / 1000n);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'redeems against the ticked troves in manual mode',
		async () => {
			const target = await mountPage();
			setAmount(target, '1500');
			await vi.waitFor(() => expect(target.textContent).toContain('Troves redeemed against'));

			// Manual mode starts from the automatic pick (B); tick A as well
			const manual = [...target.querySelectorAll('label')]
				.find((el) => el.textContent?.includes('Select troves manually'))!
				.querySelector('input') as HTMLInputElement;
			manual.click();
			const tickA = await vi.waitFor(() => {
				const input = target.querySelector<HTMLInputElement>(
					'input[aria-label="Select trove 0x0000…aaaa"]'
				);
				if (!input) throw new Error('trove A is not listed yet');
				return input;
			});
			tickA.click();

			const request = await submit(target);
			expect(request.troveIds).toEqual([TROVE_A.troveId, TROVE_B.troveId]);
			expect(request.boldAmount).toBe(1500n * WAD);
			expect(request.minCollateral).toBe((EXPECTED_COLL * 99n) / 100n);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'leaves the manual selection once the redemption is confirmed',
		async () => {
			const target = await mountPage();
			setAmount(target, '1500');
			await vi.waitFor(() => expect(target.textContent).toContain('Troves redeemed against'));
			const manual = [...target.querySelectorAll('label')]
				.find((el) => el.textContent?.includes('Select troves manually'))!
				.querySelector('input') as HTMLInputElement;
			manual.click();
			await vi.waitFor(() => expect(manual.checked).toBe(true));
			await submit(target);

			await landFlow(mockStartFlow.mock.calls[0]);

			await vi.waitFor(() => expect(manual.checked).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"doesn't carry the manual selection over to another branch",
		async () => {
			shutdownBranches = [
				{ branchId: 1, symbol: 'WSTETH' },
				{ branchId: 2, symbol: 'RETH' }
			];
			const target = await mountPage();
			setAmount(target, '1500');
			await vi.waitFor(() => expect(target.textContent).toContain('Troves redeemed against'));
			const manual = [...target.querySelectorAll('label')]
				.find((el) => el.textContent?.includes('Select troves manually'))!
				.querySelector('input') as HTMLInputElement;
			manual.click();
			await vi.waitFor(() => expect(manual.checked).toBe(true));

			[...target.querySelectorAll<HTMLElement>('[role="tab"]')]
				.find((tab) => tab.textContent?.trim() === 'rETH')!
				.click();

			await vi.waitFor(() => expect(manual.checked).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"shows a branch's redemption as the panel of its tab",
		async () => {
			shutdownBranches = [
				{ branchId: 1, symbol: 'WSTETH' },
				{ branchId: 2, symbol: 'RETH' }
			];
			const target = await mountPage();
			const tab = (name: string) =>
				[...target.querySelectorAll<HTMLElement>('[role="tab"]')].find(
					(el) => el.textContent?.trim() === name
				)!;
			const panel = () => target.querySelector<HTMLElement>('[role="tabpanel"]');

			await vi.waitFor(() => expect(panel()?.textContent).toContain('Redeem Amount'));
			expect(tab('wstETH').getAttribute('aria-controls')).toBe(panel()!.id);
			expect(panel()!.getAttribute('aria-labelledby')).toBe(tab('wstETH').id);

			tab('rETH').click();
			await vi.waitFor(() => expect(panel()!.getAttribute('aria-labelledby')).toBe(tab('rETH').id));
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows a lone shut-down branch without tabs, so its redemption is no tab panel',
		async () => {
			const target = await mountPage();
			await vi.waitFor(() => expect(target.textContent).toContain('Redeem Amount'));

			expect(target.querySelector('[role="tab"]')).toBeNull();
			expect(target.querySelector('[role="tabpanel"]')).toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'describes a redemption that could not start without the raw transport error',
		async () => {
			const { HttpRequestError } = await import('viem');
			mockStartFlow.mockRejectedValue(
				new HttpRequestError({ url: 'https://rpc.example/v2/SECRET_KEY', status: 503 })
			);
			const target = await mountPage();
			setAmount(target, '1500');
			await submit(target);

			await vi.waitFor(() =>
				expect(target.textContent).toContain(
					'Could not prepare the transaction: HTTP request failed.'
				)
			);
			expect(target.textContent).not.toContain('SECRET_KEY');
		},
		MOUNT_TEST_TIMEOUT
	);
	// Until startFlow returns, a second click would start a second flow
	it(
		'disables the button and says Processing while the flow starts',
		async () => {
			let release!: (started: boolean) => void;
			mockStartFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
			const target = await mountPage();
			setAmount(target, '1500');
			await vi.waitFor(() => expect(redeemButton(target).disabled).toBe(false));

			redeemButton(target).click();
			const processing = () =>
				[...target.querySelectorAll('button')].find(
					(b) => b.textContent?.trim() === 'Processing...'
				);
			await vi.waitFor(() => expect(processing()?.disabled).toBe(true));

			release(true);
			await vi.waitFor(() => expect(redeemButton(target)?.disabled).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);
	// What the amount field says, and what it lets through
	describe('the amount field', () => {
		const maxButton = (target: HTMLElement) =>
			[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Max');

		it(
			'says when the amount is not a number, and redeems nothing',
			async () => {
				const target = await mountPage();
				setAmount(target, '1.x');
				await new Promise((resolve) => setTimeout(resolve, 300));

				expect(target.textContent).toContain('Enter a number');
				expect(redeemButton(target).disabled).toBe(true);
				expect(target.textContent).not.toContain('Redemption Summary');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'fills in the BOLD balance for Max',
			async () => {
				const target = await mountPage();
				await vi.waitFor(() => expect(maxButton(target)).toBeDefined());
				maxButton(target)!.click();

				await vi.waitFor(() =>
					expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe(
						'10000'
					)
				);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says when the wallet holds less than the amount, and will not redeem it',
			async () => {
				boldBalance = 1000n * WAD;
				const target = await mountPage();
				setAmount(target, '1500');

				await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
				expect(redeemButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'takes an amount equal to the balance',
			async () => {
				boldBalance = 1500n * WAD;
				const target = await mountPage();
				await vi.waitFor(() => expect(maxButton(target)).toBeDefined());
				setAmount(target, '1500');

				await vi.waitFor(() => expect(redeemButton(target).disabled).toBe(false));
				expect(target.textContent).not.toContain('Insufficient BOLD balance');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'does not judge the amount before the balance is read, nor lets it be redeemed',
			async () => {
				boldBalance = null;
				const target = await mountPage();
				setAmount(target, '1500');
				await new Promise((resolve) => setTimeout(resolve, 300));

				expect(target.textContent).not.toContain('Insufficient BOLD balance');
				expect(redeemButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'does not judge the amount for a wallet that is not connected',
			async () => {
				connected = false;
				boldBalance = 1000n * WAD;
				const target = await mountPage();
				setAmount(target, '1500');
				await new Promise((resolve) => setTimeout(resolve, 300));

				expect(target.textContent).not.toContain('Insufficient BOLD balance');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The troves go stale in a page left open (the balance too, which the
		// wallet state object reads again)
		it(
			'reads the troves again every 12 seconds',
			async () => {
				vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
				try {
					await mountPage();
					const urgent = await import('#lib/internals/redemption/redeemableTroves.js');
					await vi.waitFor(() =>
						expect(vi.mocked(urgent.fetchRedeemableTroves)).toHaveBeenCalled()
					);
					const reads = vi.mocked(urgent.fetchRedeemableTroves).mock.calls.length;

					vi.advanceTimersByTime(BLOCK_TIME_MS);

					await vi.waitFor(() =>
						expect(vi.mocked(urgent.fetchRedeemableTroves).mock.calls.length).toBe(reads + 1)
					);
				} finally {
					vi.useRealTimers();
				}
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
