import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { Delegate } from '#lib/types/index.js';
import type { BranchTotals } from '#lib/internals/protocol/rules.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

/**
 * The borrow form turns typed text into the open's calldata. These tests
 * drive its submit path with the flow stubbed and check the amounts and the
 * rate it sends.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const DELEGATE_ADDRESS = '0x2222222222222222222222222222222222222222' as const;
const WAD = 10n ** 18n;

const delegate: Delegate = {
	address: DELEGATE_ADDRESS,
	name: 'Steady',
	interestRate: 50_000000000000000n, // 5%
	fee: 0.001,
	boldAmount: 1_000_000n * WAD,
	constraints: {
		minInterestRate: 10_000000000000000n,
		maxInterestRate: 150_000000000000000n,
		minInterestRateChangePeriod: 3600n
	}
};

let mockStartFlow: ReturnType<typeof vi.fn>;
let mockPredictFee: ReturnType<typeof vi.fn>;
let collateral = 'eth';
// The wallet's ETH; on the ETH branch the collateral balance is 100 ETH
let ethBalance: bigint | undefined;
// What the wallet holds of each branch's collateral: plenty
const collateralBalance = vi.fn((_branchId: number) => 10n ** 20n);
// The ETH branch's totals in the safety-mode state object; null = never read
let branchTotals: BranchTotals | null;
let priceIsStale = false;
let isShutdown = false;
let priceMissing = false;
let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole form tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/borrow/[collateral]/+page.svelte')).default;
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

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// Deposit, borrow and rate, in page order
function fill(target: HTMLElement, values: [string, string, string]) {
	const inputs = target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]');
	expect(inputs).toHaveLength(3);
	values.forEach((value, i) => {
		inputs[i]!.value = value;
		inputs[i]!.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

function submitButton(target: HTMLElement) {
	return target.querySelector('button[type="submit"]') as HTMLButtonElement;
}

function clickButton(root: ParentNode, text: string) {
	const button = [...root.querySelectorAll('button')].find((el) => el.textContent?.trim() === text);
	if (!button) throw new Error(`no button "${text}"`);
	button.click();
}

async function pickDelegate(target: HTMLElement) {
	clickButton(target, 'Delegate');
	await tick();
	clickButton(target, 'Choose a delegate');
	for (let i = 0; i < 5; i++) await tick();
	// The modal renders the delegate list once it is fetched
	clickButton(document.body, 'Choose');
	for (let i = 0; i < 5; i++) await tick();
}

function summaryValue(target: HTMLElement, label: string) {
	const item = [...target.querySelectorAll('.summary-item')].find((el) =>
		el.querySelector('.summary-label')?.textContent?.trim().startsWith(label)
	);
	return item?.querySelector('.summary-value')?.textContent?.replace(/\s+/g, '');
}

describe('borrow form: typed amounts to calldata', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);
		mockPredictFee = vi.fn().mockResolvedValue(0n);
		collateral = 'eth';
		ethBalance = undefined;
		collateralBalance.mockClear();
		branchTotals = null;
		isShutdown = false;
		priceMissing = false;

		vi.doMock('$app/state', () => ({
			page: {
				params: {
					get collateral() {
						return collateral;
					}
				},
				url: new URL('http://localhost/borrow/eth')
			}
		}));

		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: ACCOUNT,
						isConnected: true,
						chainId: 1,
						connect: vi.fn(),
						onContextChange: () => () => {},
						get ethBalance() {
							return ethBalance;
						},
						collateralBalance
					},
					prices: {
						formattedPrices: priceMissing ? {} : { ETH: 2500, WSTETH: 3000 },
						isStale: () => priceIsStale
					},
					shutdown: { isBranchShutdown: () => isShutdown },
					safetyMode: { getBranchTotals: () => branchTotals },
					protocolStats: {
						bracketsReading: false,
						bracketsError: null,
						getDebtInFront: () => null,
						getAverageInterestRate: () => null,
						getRateChartData: () => [],
						refresh: vi.fn()
					},
					delegates: {
						knownDelegatesLoading: false,
						knownDelegatesError: null,
						getKnownDelegatesForBranch: () => [
							{ groupName: 'Steady', strategy: { address: DELEGATE_ADDRESS, name: '' } }
						],
						readDelegates: vi.fn().mockResolvedValue([delegate]),
						readDelegate: vi.fn().mockResolvedValue(delegate)
					},
					liquityStats: { getAvgInterestRate: () => null }
				}) satisfies StateMock
		);

		vi.doMock('#lib/internals/troves/fees.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/fees.js')>()),
			predictOpenUpfrontFeeFor: mockPredictFee
		}));

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn()
		}));
		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>()),
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			getBalance: vi.fn().mockResolvedValue({ value: 10n ** 20n }),
			readContract: vi.fn().mockResolvedValue(10n ** 20n),
			writeContract: vi.fn()
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
		priceIsStale = false;
	});

	it.each([
		['eth', 0],
		['wsteth', 1]
	])(
		'sends exactly what was typed, comma decimals included, to the branch of the page (%s)',
		async (page, branchId) => {
			collateral = page;
			const target = await mountPage();
			// parseFloat reads '1,5' as 1 and parseEther('1,5') throws; the rate
			// went through parseEther((5.6 / 100).toString()) = 55999999999999994
			fill(target, ['1,5', '2000,5', '5.6']);
			await tick();

			expect(submitButton(target).disabled).toBe(false);
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await tick();
			await tick();

			expect(mockStartFlow).toHaveBeenCalledTimes(1);
			expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
				recipeId: 'openBorrow',
				branchId,
				collateralAmount: 15n * 10n ** 17n,
				borrowAmount: 20005n * 10n ** 17n,
				interestRate: 56n * 10n ** 15n
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// Until startFlow returns the wallet may be prompting; a second click would
	// start a second flow
	it(
		'disables the button and says Processing while the flow starts',
		async () => {
			let release!: (started: boolean) => void;
			mockStartFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
			const target = await mountPage();
			fill(target, ['1', '2000', '5.6']);
			await tick();

			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(true));
			expect(submitButton(target).textContent).toContain('Processing...');

			release(true);
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			expect(submitButton(target).textContent).toContain('Open Borrow Position');
		},
		MOUNT_TEST_TIMEOUT
	);

	// startFlow builds the steps before the modal opens, so a failure there has
	// no transaction UI to show it
	it(
		'says why when the flow cannot be prepared, and submits again',
		async () => {
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
			mockStartFlow.mockRejectedValueOnce(new Error('allowance read failed'));
			const target = await mountPage();
			fill(target, ['1', '2000', '5.6']);
			await tick();
			const submit = () =>
				target
					.querySelector('form')!
					.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

			submit();
			await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
			expect(target.textContent).toContain(
				'Could not prepare the transaction: allowance read failed'
			);
			expect(submitButton(target).disabled).toBe(false);

			submit();
			await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(2));
			await vi.waitFor(() => expect(target.textContent).not.toContain('Transaction not started'));
			logged.mockRestore();
		},
		MOUNT_TEST_TIMEOUT
	);

	// An empty form showed a liquidation price of $0.00
	it(
		'shows — for the liquidation price until there is a deposit and a debt',
		async () => {
			const target = await mountPage();
			expect(summaryValue(target, 'Liquidation Price')).toBe('—');

			// 2,000 BOLD against 1 ETH at the 110% minimum: $2,200
			fill(target, ['1', '2000', '5']);
			await tick();
			expect(summaryValue(target, 'Liquidation Price')).toBe('$2,200.00');
		},
		MOUNT_TEST_TIMEOUT
	);

	// Only the dashboard said a price wasn't the oracle's current one
	it(
		'marks the liquidation price when the price is the last one recorded',
		async () => {
			const liquidationPrice = (target: HTMLElement) =>
				[...target.querySelectorAll('.summary-item')]
					.find(
						(el) => el.querySelector('.summary-label')?.textContent?.trim() === 'Liquidation Price'
					)
					?.textContent?.replace(/\s+/g, ' ');

			expect(liquidationPrice(await mountPage())).not.toContain('last recorded');
			cleanup?.();

			priceIsStale = true;
			expect(liquidationPrice(await mountPage())).toContain('last recorded');
		},
		MOUNT_TEST_TIMEOUT
	);

	// What a confirmed open changes on this page: the form (the collateral
	// it spent is the wallet state object's to read again)
	it(
		'clears the form once the open is confirmed',
		async () => {
			const target = await mountPage();
			fill(target, ['1', '2000', '5']);
			await tick();
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await tick();
			await tick();
			expect(mockStartFlow).toHaveBeenCalledTimes(1);

			await landFlow(mockStartFlow.mock.calls[0]);

			await vi.waitFor(() => {
				const inputs = target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]');
				expect([inputs[0]!.value, inputs[1]!.value]).toEqual(['', '']);
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// The trove's debt is the borrowed BOLD plus the fee, and the protocol
	// checks the collateral ratio against that
	it(
		'counts the upfront fee in the LTV',
		async () => {
			mockPredictFee.mockResolvedValue(100n * WAD);
			const target = await mountPage();
			// $2,500 of collateral against 2,000 BOLD and a 100 BOLD fee
			fill(target, ['1', '2000', '5']);

			await vi.waitFor(() => expect(summaryValue(target, 'Upfront Fee')).toBe('100.00BOLD'), {
				timeout: 2000
			});
			expect(summaryValue(target, 'Loan to Value')).toBe('84.0%');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The summary showed an unreadable rate as 0.00%, a rate nobody typed
	it(
		'shows an unreadable rate as unknown, not 0.00%',
		async () => {
			const target = await mountPage();
			fill(target, ['1', '2000', '5.x']);
			await tick();
			expect(summaryValue(target, 'Interest Rate')).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A fee under a cent read 0.00 BOLD, the same as no fee
	it(
		'shows a fee under a cent as <0.01, with every digit on hover',
		async () => {
			mockPredictFee.mockResolvedValue(4_123_456_789_000_000n);
			const target = await mountPage();
			fill(target, ['1', '2000', '5']);
			await vi.waitFor(() => expect(summaryValue(target, 'Upfront Fee')).toBe('<0.01BOLD'), {
				timeout: 2000
			});
			const fee = [...target.querySelectorAll('.summary-item')]
				.find((el) => el.textContent?.includes('Upfront Fee'))!
				.querySelector<HTMLElement>('.amount')!;
			expect(fee.title).toBe('0.004123456789 BOLD');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A batch needs MCR + BCR, 120% on ETH; the open reverts
	// ICRBelowMCRPlusBCR under it. Liquidation is still at 110%.
	it(
		'refuses a delegated open under 120%, which a manual rate may open',
		async () => {
			const target = await mountPage();
			// $2,500 against 2,157 BOLD: 115.9%
			fill(target, ['1', '2157', '5']);
			await tick();

			// Manually it is only at risk
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			expect(target.textContent).not.toContain('Loans in a batch');

			await pickDelegate(target);

			expect(target.textContent).toContain(
				'Loans in a batch need a collateral ratio of at least 120%.'
			);
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'opens at the minimum debt of 2,000 BOLD, and not a BOLD under it',
		async () => {
			const target = await mountPage();
			fill(target, ['2', '1999', '5']);
			await tick();
			expect(submitButton(target).disabled).toBe(true);

			fill(target, ['2', '2000', '5']);
			await tick();
			expect(submitButton(target).disabled).toBe(false);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The open sends the collateral and the 0.0375 ETH gas deposit as ETH. The
	// form refused neither, and the open reverted.
	it(
		'says when the deposit, or the deposit with the gas deposit, is more than the wallet holds',
		async () => {
			const target = await mountPage();
			fill(target, ['100', '2000', '5']);
			await vi.waitFor(() =>
				expect(target.textContent).toContain('also takes a 0.0375 ETH gas deposit')
			);
			expect(submitButton(target).disabled).toBe(true);

			fill(target, ['100.5', '2000', '5']);
			await tick();
			expect(target.textContent).toContain('Insufficient ETH balance');
			expect(submitButton(target).disabled).toBe(true);

			fill(target, ['99.9', '2000', '5']);
			await tick();
			expect(submitButton(target).disabled).toBe(false);
		},
		MOUNT_TEST_TIMEOUT
	);

	// An LST open pulls the token but sends the gas deposit as ETH; without
	// it the approval mined and the open reverted
	it(
		'asks for the gas deposit in ETH on an LST branch',
		async () => {
			collateral = 'wsteth';
			ethBalance = 10n ** 16n; // 0.01 ETH
			const target = await mountPage();
			fill(target, ['1', '2000', '5']);
			await tick();

			expect(target.textContent).toContain('Not enough ETH');
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A deposit of 0 against debt previewed as "Low Risk"
	it(
		'calls a loan with no collateral critical',
		async () => {
			const target = await mountPage();
			fill(target, ['0', '2000', '5']);
			await tick();

			expect(target.querySelector('.risk-badge')?.textContent).toContain('Critical');
			expect(summaryValue(target, 'Loan to Value')).toBe('—');
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'flags text that is not a number and keeps the form from submitting',
		async () => {
			const target = await mountPage();
			fill(target, ['1abc', '2000', '5']);
			await tick();

			expect(target.textContent).toContain('Enter a number');
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);
	// Below CCR, a new loan has to bring the branch back to CCR
	// (BorrowerOperations :360). The open reverted TCRBelowCCR; on an LST
	// branch, only after the approval was mined.
	// Upstream's "Redemptions in a nutshell", after the interest rate it
	// explains
	it(
		'explains redemptions right after the interest rate',
		async () => {
			const target = await mountPage();
			const box = target.querySelector('.redemption-info')!;

			expect(box.querySelector('h3')?.textContent).toBe('Redemptions in a nutshell');
			expect(box.previousElementSibling?.classList.contains('interest-rate-field')).toBe(true);
			const link = box.querySelector('a')!;
			expect([link.href, link.target, link.rel]).toEqual([
				'https://docs.liquity.org/v2-faq/redemptions-and-delegation',
				'_blank',
				'noopener noreferrer'
			]);
		},
		MOUNT_TEST_TIMEOUT
	);

	// What decides whether Open is offered, each pinned on its own (backlog
	// N45: the logic is about to move out of the page)
	describe('what lets the loan be opened', () => {
		const maxButton = (target: HTMLElement) =>
			[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Max')!;
		const depositInput = (target: HTMLElement) =>
			target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
		const acknowledge = (target: HTMLElement) =>
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();

		describe('Max', () => {
			it(
				'leaves the gas deposit and some for gas on the ETH branch',
				async () => {
					const target = await mountPage();
					await vi.waitFor(() => expect(maxButton(target)).toBeDefined());

					maxButton(target).click();
					await tick();

					// 100 ETH, less the 0.0375 ETH gas deposit and 0.01 ETH for gas
					expect(depositInput(target).value).toBe('99.9525');
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'is the whole token balance on an LST branch',
				async () => {
					collateral = 'wsteth';
					const target = await mountPage();
					await vi.waitFor(() => expect(maxButton(target)).toBeDefined());

					maxButton(target).click();
					await tick();

					expect(depositInput(target).value).toBe('100');
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('the branch of the page', () => {
			it(
				'asks the wallet for the balance of that branch’s collateral, not the ETH branch’s',
				async () => {
					collateral = 'wsteth';
					await mountPage();

					await vi.waitFor(() => expect(collateralBalance).toHaveBeenCalledWith(1));
					expect(collateralBalance).not.toHaveBeenCalledWith(0);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'predicts the upfront fee on that branch',
				async () => {
					collateral = 'reth';
					const target = await mountPage();
					fill(target, ['1', '2000', '5']);

					await vi.waitFor(() => expect(mockPredictFee).toHaveBeenCalled(), { timeout: 2000 });
					expect(mockPredictFee.mock.calls[0]![0]).toBe(2);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'sends an unknown collateral to the ETH form',
				async () => {
					collateral = 'doge';
					await mountPage();
					const { goto } = await import('$app/navigation');

					await vi.waitFor(() =>
						expect(vi.mocked(goto)).toHaveBeenCalledWith('/borrow/eth/', { replace: true })
					);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('risk', () => {
			it(
				'judges nothing until a deposit is typed, and calls a deposit of 0 against debt liquidatable',
				async () => {
					const target = await mountPage();
					fill(target, ['', '2157', '5']);
					await tick();
					expect(target.textContent).not.toContain('Liquidation Risk');

					fill(target, ['0', '2157', '5']);
					await vi.waitFor(() => expect(target.textContent).toContain('Liquidation Risk'));
					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'needs the risk acknowledged for a loan that is only at risk',
				async () => {
					const target = await mountPage();
					// $2,500 against 2,157 BOLD: 115.9%, over the 110% minimum
					fill(target, ['1', '2157', '5']);
					await tick();
					expect(submitButton(target).disabled).toBe(true);

					acknowledge(target);
					await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'never opens a loan that is already liquidatable, and has nothing to acknowledge',
				async () => {
					const target = await mountPage();
					// $2,500 against 2,400 BOLD: 104%, under the 110% minimum
					fill(target, ['1', '2400', '5']);
					await tick();

					expect(target.querySelector('input[type="checkbox"]')).toBeNull();
					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('the rate', () => {
			it.each(['0', '0.1', '251', '5.x'])(
				'refuses a typed rate of %s',
				async (rate) => {
					const target = await mountPage();
					fill(target, ['1', '2000', rate]);
					await tick();

					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);

			// The field says why, beside the disabled button
			it(
				'says why a typed rate is refused',
				async () => {
					const target = await mountPage();
					fill(target, ['1', '2000', '5.x']);
					await tick();

					expect(target.textContent).toContain('Enter a number');
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'opens into the delegate’s batch, and into none with a typed rate',
				async () => {
					const submitForm = (target: HTMLElement) =>
						target
							.querySelector('form')!
							.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

					const manual = await mountPage();
					fill(manual, ['1', '2000', '5']);
					await tick();
					submitForm(manual);
					await tick();
					expect(mockStartFlow.mock.calls[0]![0].batchManager).toBeUndefined();
					cleanup?.();

					const delegated = await mountPage();
					fill(delegated, ['1', '2000', '5']);
					await tick();
					await pickDelegate(delegated);
					await vi.waitFor(() => expect(submitButton(delegated).disabled).toBe(false));
					submitForm(delegated);
					await tick();
					expect(mockStartFlow.mock.calls[1]![0].batchManager).toBe(DELEGATE_ADDRESS);
				},
				MOUNT_TEST_TIMEOUT
			);

			// The pick wrote the delegate's rate into the typed field, and the page
			// showed that field as the delegate's rate. Its manual rate's risk is
			// shown only in Manual, so a borrower goes back to look, types another
			// rate, and returns: the page then said 10% for a loan that opened at 5%
			it(
				'shows the picked delegate’s own rate, whatever is typed before the pick or after it',
				async () => {
					const typed = (target: HTMLElement) =>
						target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')[2]!;
					const target = await mountPage();
					fill(target, ['1', '2000', '7']);
					await tick();
					clickButton(target, 'Delegate');
					await tick();
					// Nobody's rate yet
					expect(summaryValue(target, 'Interest Rate')).toBe('—');
					clickButton(target, 'Manual');
					await tick();

					await pickDelegate(target);
					expect(summaryValue(target, 'Interest Rate')).toBe('5.00%');

					clickButton(target, 'Manual');
					await tick();
					// What was typed still stands
					expect(typed(target).value).toBe('7');
					fill(target, ['1', '2000', '10']);
					await tick();
					expect(summaryValue(target, 'Interest Rate')).toBe('10.00%');

					clickButton(target, 'Delegate');
					await tick();
					expect(summaryValue(target, 'Interest Rate')).toBe('5.00%');
					expect(
						target.querySelector('.delegate-detail')!.textContent!.replace(/\s+/g, ' ').trim()
					).toBe(`Steady ${DELEGATE_ADDRESS} Rate: 5.00 %`);

					await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
					target
						.querySelector('form')!
						.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
					await tick();
					expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
						batchManager: DELEGATE_ADDRESS,
						interestRate: 5n * 10n ** 16n
					});
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'wants a delegate picked once Delegate is chosen, and then lets it open',
				async () => {
					const target = await mountPage();
					fill(target, ['1', '2000', '5']);
					await tick();
					expect(submitButton(target).disabled).toBe(false);

					clickButton(target, 'Delegate');
					await tick();
					expect(submitButton(target).disabled).toBe(true);

					await pickDelegate(target);
					await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'predicts the fee for the delegate’s batch, not a plain rate',
				async () => {
					const target = await mountPage();
					fill(target, ['1', '2000', '5']);
					await tick();
					await pickDelegate(target);

					await vi.waitFor(() =>
						expect(mockPredictFee).toHaveBeenCalledWith(
							0,
							2000n * WAD,
							50_000000000000000n,
							DELEGATE_ADDRESS
						)
					);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		// The batch's minimum is what a delegated open falls short of; past
		// liquidation it is the risk that is said, and without a price nothing is
		describe('the batch minimum', () => {
			it(
				'is not blamed for a loan that is already liquidatable',
				async () => {
					const target = await mountPage();
					// $2,500 against 2,400 BOLD: 104%, under the 110% minimum
					fill(target, ['1', '2400', '5']);
					await tick();
					await pickDelegate(target);

					expect(target.textContent).not.toContain('Loans in a batch');
				},
				MOUNT_TEST_TIMEOUT
			);

			// wstETH loans start at MCR 120%, so a batch's minimum there is 130%
			it(
				'is the branch’s own',
				async () => {
					collateral = 'wsteth';
					const target = await mountPage();
					// $3,000 against 2,400 BOLD: 125%, over 120% and under 130%
					fill(target, ['1', '2400', '5']);
					await tick();
					await pickDelegate(target);

					expect(target.textContent).toContain(
						'Loans in a batch need a collateral ratio of at least 130%.'
					);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'is not judged without a price',
				async () => {
					priceMissing = true;
					const target = await mountPage();
					fill(target, ['1', '2000', '5']);
					await tick();
					await pickDelegate(target);

					expect(target.textContent).not.toContain('Loans in a batch');
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('what the page does not know', () => {
			it(
				'cannot open on a shut-down branch',
				async () => {
					isShutdown = true;
					const target = await mountPage();
					fill(target, ['1', '2000', '5']);
					await tick();

					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'cannot open without a live price',
				async () => {
					priceMissing = true;
					const target = await mountPage();
					fill(target, ['1', '2000', '5']);
					await tick();

					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		// A figure that flickers to a dash on every keystroke reads as a failure
		it(
			'keeps the last upfront fee on screen while the next one is predicted',
			async () => {
				mockPredictFee.mockResolvedValueOnce(100n * WAD);
				const target = await mountPage();
				fill(target, ['1', '2000', '5']);
				await vi.waitFor(() => expect(summaryValue(target, 'Upfront Fee')).toBe('100.00BOLD'), {
					timeout: 2000
				});

				mockPredictFee.mockReturnValueOnce(new Promise(() => {}));
				fill(target, ['1', '2100', '5']);
				await vi.waitFor(() => expect(mockPredictFee).toHaveBeenCalledTimes(2), { timeout: 2000 });

				expect(summaryValue(target, 'Upfront Fee')).toBe('100.00BOLD');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The branch is judged with the fee the loan will be charged
		it(
			'counts the upfront fee when it checks the branch’s collateral ratio',
			async () => {
				// 1,000 ETH at $2,500 against 1,666,000 BOLD: 150.06%. This loan, 1 ETH
				// against 2,000 BOLD, leaves 150.03%: just over. A 1,000 BOLD fee takes it
				// to 149.94%.
				branchTotals = {
					totalColl: 1000n * WAD,
					totalDebt: 1_666_000n * WAD,
					price: 2500n * WAD,
					ccr: 15n * 10n ** 17n
				};
				mockPredictFee.mockResolvedValue(1000n * WAD);
				const target = await mountPage();
				fill(target, ['1', '2000', '5']);

				await vi.waitFor(() =>
					expect(target.textContent).toContain('Branch collateral ratio too low')
				);
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	describe('below the critical collateral ratio', () => {
		// 1,000 ETH at $2,500 against 1.75M BOLD: 142.8%, under 150%
		const belowCcr: BranchTotals = {
			totalColl: 1000n * WAD,
			totalDebt: 1_750_000n * WAD,
			price: 2500n * WAD,
			ccr: 15n * 10n ** 17n
		};

		it(
			'refuses a loan that leaves the branch under CCR, and allows one that restores it',
			async () => {
				branchTotals = belowCcr;
				const target = await mountPage();
				fill(target, ['1', '2000', '5']);
				await vi.waitFor(() =>
					expect(target.textContent).toContain('Branch collateral ratio too low')
				);
				expect(target.textContent).toContain('This branch is in Safety Mode');
				expect(target.textContent).toContain('would leave it at 142.8%');
				expect(submitButton(target).disabled).toBe(true);

				// 90 ETH more lifts the branch to 155.5%
				fill(target, ['90', '2000', '5']);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'leaves the same loan alone when the branch is above CCR',
			async () => {
				branchTotals = { ...belowCcr, totalDebt: 1_500_000n * WAD };
				const target = await mountPage();
				fill(target, ['1', '2000', '5']);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
