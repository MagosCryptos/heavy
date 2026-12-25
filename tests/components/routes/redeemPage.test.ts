import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { headMovingOn } from 'web3state-svelte/testing/stand-ins';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

/**
 * The redeem page: its "Nothing to Redeem" notice, and the request it builds
 * from the simulation (internals/protocol/rules.ts holds the rules; these tests check
 * the page uses them).
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;
let mockSimulate: ReturnType<typeof vi.fn>;
let mockStartFlow: ReturnType<typeof vi.fn>;
let getRawPrice: ReturnType<typeof vi.fn>;
// Whether the wallet is connected, and how its BOLD balance reads
let connected: boolean;
// What the wallet holds of BOLD; null while it is not read yet
let boldBalance: bigint | null;
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/redeem/+page.svelte')).default;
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

function redeemButton(target: HTMLElement) {
	return [...target.querySelectorAll('button')].find(
		(el) => el.textContent?.trim() === 'Redeem BOLD'
	) as HTMLButtonElement;
}

function setAmount(target: HTMLElement, value: string) {
	const input = target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('redeem page', () => {
	beforeEach(() => {
		vi.resetModules();
		connected = true;
		boldBalance = 1000n * WAD;
		mockStartFlow = vi.fn().mockResolvedValue(true);
		getRawPrice = vi.fn(() => 2000n * WAD);
		mockSimulate = vi.fn().mockResolvedValue({
			truncatedBold: 0n,
			feePct: 5n * 10n ** 15n,
			collRedeemed: [0n, 0n, 0n]
		});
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
					prices: { getRawPrice },
					shutdown: { branchesInShutdown: [], branchNamesInShutdown: '' }
				}) satisfies StateMock
		);
		vi.doMock('#lib/internals/redemption/truncate.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/redemption/truncate.js')>()),
			simulateRedemption: mockSimulate
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'says no branch can be redeemed from when the simulation finds nothing',
		async () => {
			const target = await mountPage();
			setAmount(target, '100');

			await vi.waitFor(() => expect(target.textContent).toContain('Nothing to Redeem'), {
				timeout: 3000
			});
			const text = target.textContent!.replace(/\s+/g, ' ');
			expect(text).toContain("Redemptions only draw from branches that aren't shut down");
			expect(text).toContain('above the shutdown threshold');
			expect(text).not.toContain('loans below the redemption threshold');
		},
		MOUNT_TEST_TIMEOUT
	);

	// 100 wei is within the truncation dust allowance, so the page kept the
	// request whole and enabled the button under its own notice
	it(
		'keeps the button disabled when nothing is redeemable, even for a dust amount',
		async () => {
			const target = await mountPage();
			setAmount(target, '0.0000000000000001');

			await vi.waitFor(() => expect(target.textContent).toContain('Nothing to Redeem'), {
				timeout: 3000
			});
			expect(redeemButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'clears the amount once the redemption is confirmed',
		async () => {
			mockSimulate.mockResolvedValue({
				truncatedBold: 800n * WAD,
				feePct: 7n * 10n ** 15n,
				collRedeemed: [WAD / 10n, 0n, 0n]
			});
			const target = await mountPage();
			setAmount(target, '800');
			await vi.waitFor(() => expect(redeemButton(target).disabled).toBe(false), {
				timeout: 3000
			});
			redeemButton(target).click();
			await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));

			// The wallet's BOLD is read again by the wallet state object
			// (tests/unit/state/account/walletBalances.test.ts)
			await landFlow(mockStartFlow.mock.calls[0]);

			await vi.waitFor(() =>
				expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe('')
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'submits the capped amount with the simulation it was quoted under',
		async () => {
			const collRedeemed = [WAD / 10n, 2n * WAD, 0n];
			mockSimulate.mockResolvedValue({
				truncatedBold: 600n * WAD,
				feePct: 7n * 10n ** 15n,
				collRedeemed
			});
			const target = await mountPage();
			setAmount(target, '800');

			await vi.waitFor(() => expect(target.textContent).toContain('Redemption Will Be Capped'), {
				timeout: 3000
			});
			expect(mockSimulate).toHaveBeenLastCalledWith(800n * WAD, 25);
			await vi.waitFor(() => expect(redeemButton(target).disabled).toBe(false));
			redeemButton(target).click();

			await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));
			expect(mockStartFlow.mock.calls[0]![0]).toEqual({
				recipeId: 'redeemBold',
				account: ACCOUNT,
				amount: 600n * WAD,
				maxIterationsPerCollateral: 25,
				feePct: 7n * 10n ** 15n,
				collRedeemed,
				slippageTolerance: 10n ** 15n
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// An unknown price counted as 0, so the coin and the total read $0.00
	it(
		"shows no dollar figure for a coin whose price isn't known, nor for the total",
		async () => {
			getRawPrice.mockImplementation((symbol: string) =>
				symbol === 'WSTETH' ? undefined : 2000n * WAD
			);
			mockSimulate.mockResolvedValue({
				truncatedBold: 100n * WAD,
				feePct: 5n * 10n ** 15n,
				collRedeemed: [WAD / 100n, WAD / 50n, 0n]
			});
			const target = await mountPage();
			setAmount(target, '100');

			await vi.waitFor(() => expect(target.textContent).toContain('You will receive'), {
				timeout: 3000
			});
			const values = Object.fromEntries(
				[...target.querySelectorAll('.collateral-item')].map((item) => [
					item.querySelector('.collateral-symbol')?.textContent?.trim(),
					item.querySelector('.collateral-value')?.textContent?.replace(/\s+/g, ' ').trim()
				])
			);
			expect(values).toEqual({ WETH: '$ 20.00', wstETH: '—', rETH: '$ 0.00' });
			const total = target.querySelector('.summary-row.total .summary-value');
			expect(total?.textContent?.trim()).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says a redemption of 100,000 BOLD or more may be capped by the loans it goes through',
		async () => {
			const target = await mountPage();
			setAmount(target, '99999.999999999999999999');
			await vi.waitFor(() => expect(target.textContent).toContain('Redemption Summary'));
			expect(target.textContent).not.toContain('Large Redemption');

			setAmount(target, '100000');
			await vi.waitFor(() => expect(target.textContent).toContain('Large Redemption'));
		},
		MOUNT_TEST_TIMEOUT
	);

	// The transaction carries both limits, and one that trips read as a fault:
	// the page said "You will receive" with six decimals and nothing of either
	it(
		'says how far what is received and the fee may move before the redemption fails',
		async () => {
			mockSimulate.mockResolvedValue({
				truncatedBold: 100n * WAD,
				feePct: 5n * 10n ** 15n,
				collRedeemed: [WAD / 20n, 0n, 0n]
			});
			const target = await mountPage();
			const page = () => target.textContent!.replace(/\s+/g, ' ');
			expect(page()).not.toContain('costs only gas');
			setAmount(target, '100');

			await vi.waitFor(() => expect(page()).toContain('You will receive'), { timeout: 3000 });
			expect(page()).toContain(
				'By the time it lands you may receive up to 0.1% less, or pay a fee up to 0.1 percentage points higher. If either would move further, the redemption fails and costs only gas.'
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	// They were floats: no digits past the shown ones, and the cap rounded up to
	// more than the redemption takes
	it(
		'shows its figures exactly, every digit on hover, and the cap rounded down',
		async () => {
			getRawPrice.mockReturnValue(2345n * WAD);
			mockSimulate.mockResolvedValue({
				truncatedBold: 612_345_678_900_000_000_001n,
				feePct: 7n * 10n ** 15n,
				collRedeemed: [261_130_352_409_381_663n, 0n, 0n]
			});
			const target = await mountPage();
			setAmount(target, '800');
			await vi.waitFor(() => expect(target.textContent).toContain('Redemption Will Be Capped'), {
				timeout: 3000
			});

			const figure = (within: string) => {
				const amount = target.querySelector(`${within} .amount`);
				return [amount?.textContent?.replace(/\s+/g, ''), amount?.getAttribute('title')];
			};
			expect(figure('.alert')).toEqual(['612.34', '612.345678900000000001']);
			expect(figure('.collateral-amount')).toEqual(['0.261130', '0.261130352409381663']);
			expect(figure('.summary-row:not(.total) .summary-value')).toEqual(['4.29', '4.2864197523']);
			expect(figure('.summary-row.total .summary-value')[0]).toBe('$612.35');
		},
		MOUNT_TEST_TIMEOUT
	);

	// error.message of a viem transport error carries the request URL, the
	// RPC key included, and the request body
	it(
		'describes a redemption that could not start without the raw transport error',
		async () => {
			const { HttpRequestError } = await import('viem');
			mockStartFlow.mockRejectedValue(
				new HttpRequestError({ url: 'https://rpc.example/v2/SECRET_KEY', status: 503 })
			);
			mockSimulate.mockResolvedValue({
				truncatedBold: 100n * WAD,
				feePct: 5n * 10n ** 15n,
				collRedeemed: [WAD, 0n, 0n]
			});
			const target = await mountPage();
			setAmount(target, '100');
			await vi.waitFor(() => expect(redeemButton(target).disabled).toBe(false), { timeout: 3000 });

			redeemButton(target).click();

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
			mockSimulate.mockResolvedValue({
				truncatedBold: 100n * WAD,
				feePct: 5n * 10n ** 15n,
				collRedeemed: [WAD, 0n, 0n]
			});
			const target = await mountPage();
			setAmount(target, '100');
			await vi.waitFor(() => expect(redeemButton(target).disabled).toBe(false), { timeout: 3000 });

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
		const redeemable = (amount: bigint) =>
			mockSimulate.mockResolvedValue({
				truncatedBold: amount,
				feePct: 5n * 10n ** 15n,
				collRedeemed: [WAD, 0n, 0n]
			});

		it(
			'says when the amount is not a number, and simulates nothing',
			async () => {
				const target = await mountPage();
				setAmount(target, '1.x');
				await new Promise((resolve) => setTimeout(resolve, 600));

				expect(target.textContent).toContain('Enter a number');
				expect(mockSimulate).not.toHaveBeenCalled();
				expect(redeemButton(target).disabled).toBe(true);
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
						'1000'
					)
				);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says when the wallet holds less than the amount, and will not redeem it',
			async () => {
				redeemable(1500n * WAD);
				const target = await mountPage();
				setAmount(target, '1500');

				await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
				await vi.waitFor(() => expect(mockSimulate).toHaveBeenCalled());
				await new Promise((resolve) => setTimeout(resolve, 100));
				expect(redeemButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		// The simulation takes a moment; the shortfall doesn't wait for it
		it(
			'says when the wallet holds less than the amount before the simulation is in',
			async () => {
				mockSimulate.mockReturnValue(new Promise(() => {}));
				const target = await mountPage();
				setAmount(target, '1500');

				await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
			},
			MOUNT_TEST_TIMEOUT
		);

		// A simulation that answers for an amount already typed over is not the
		// answer awaited: the page is still simulating the new amount
		it(
			'keeps simulating when the answer is for an amount that has been typed over',
			async () => {
				let answerFirst!: (simulation: unknown) => void;
				mockSimulate
					.mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
					.mockReturnValueOnce(new Promise(() => {}));
				const target = await mountPage();
				setAmount(target, '100');
				await vi.waitFor(() => expect(mockSimulate).toHaveBeenCalledTimes(1), { timeout: 3000 });
				setAmount(target, '200');
				await vi.waitFor(() => expect(mockSimulate).toHaveBeenCalledTimes(2), { timeout: 3000 });
				expect(target.textContent).toContain('Simulating redemption');

				answerFirst({
					truncatedBold: 100n * WAD,
					feePct: 5n * 10n ** 15n,
					collRedeemed: [WAD, 0n, 0n]
				});
				await new Promise((resolve) => setTimeout(resolve, 50));

				expect(target.textContent).toContain('Simulating redemption');
				expect(target.textContent).not.toContain('Preview unavailable');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'takes an amount equal to the balance',
			async () => {
				redeemable(1000n * WAD);
				const target = await mountPage();
				await vi.waitFor(() => expect(maxButton(target)).toBeDefined());
				setAmount(target, '1000');

				await vi.waitFor(() => expect(redeemButton(target).disabled).toBe(false), {
					timeout: 3000
				});
				expect(target.textContent).not.toContain('Insufficient BOLD balance');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'does not judge the amount before the balance is read',
			async () => {
				boldBalance = null;
				const target = await mountPage();
				setAmount(target, '1500');
				await new Promise((resolve) => setTimeout(resolve, 100));

				expect(target.textContent).not.toContain('Insufficient BOLD balance');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'does not judge the amount for a wallet that is not connected',
			async () => {
				connected = false;
				const target = await mountPage();
				setAmount(target, '1500');
				await new Promise((resolve) => setTimeout(resolve, 100));

				expect(target.textContent).not.toContain('Insufficient BOLD balance');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The quote goes stale in a page left open: it is read again every 12
		// seconds (the balance too, by the wallet state object)
		it(
			'simulates again every 12 seconds',
			async () => {
				vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
				try {
					redeemable(100n * WAD);
					const target = await mountPage();
					setAmount(target, '100');
					await vi.waitFor(() => expect(mockSimulate).toHaveBeenCalledTimes(1), { timeout: 3000 });

					vi.advanceTimersByTime(BLOCK_TIME_MS);

					await vi.waitFor(() => expect(mockSimulate).toHaveBeenCalledTimes(2));
				} finally {
					vi.useRealTimers();
				}
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
