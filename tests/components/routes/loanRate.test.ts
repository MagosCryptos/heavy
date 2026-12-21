import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import { getAddress, parseEther } from 'viem';
import type { BranchId, Delegate, Loan } from '#lib/types/index.js';
import type { BranchTotals } from '#lib/internals/protocol/rules.js';
import type { LoanView } from '#lib/state/loans/loanView.js';
import type { StateMock } from '../../mocks/stateMock.js';

/**
 * The rate page has four submit paths (plain adjust, remove from batch, join,
 * switch) and a summary that has to describe whichever one will run. These
 * tests drive it through the real InterestRateField and DelegateModal, with
 * the flows and fee predictors stubbed.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const DELEGATE_ADDRESS = '0x2222222222222222222222222222222222222222' as const;
const WAD = 10n ** 18n;
// The chain's time, years behind the clock of whatever runs the test: the
// cooldown is the chain's to measure, so none of what follows may go by the
// device's
const CHAIN_TIME = 1_700_000_000n;

const delegate: Delegate = {
	address: DELEGATE_ADDRESS,
	name: 'Steady',
	interestRate: 90_000000000000000n, // 9%
	fee: 0.001,
	boldAmount: 1_000_000n * WAD,
	constraints: {
		minInterestRate: 50_000000000000000n,
		maxInterestRate: 150_000000000000000n,
		minInterestRateChangePeriod: 3600n
	}
};

function makeTrove(overrides: Partial<Loan> = {}): Loan {
	return {
		id: '0:123',
		troveId: '123',
		collateralIndex: 0,
		collateralSymbol: 'ETH',
		status: 'active',
		deposit: 10n * WAD,
		debt: 10_000n * WAD,
		interestRate: 55_000000000000000n, // 5.5%
		interestRatePercent: 5.5,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: false,
		// Long ago, so the plain-adjust cooldown has run out
		lastInterestRateAdjTime: 0n,
		figures: 'live',
		redemptions: null,
		...overrides
	};
}

function makeLoan(trove: Loan): LoanView {
	return {
		id: trove.id,
		troveId: trove.troveId,
		branchId: trove.collateralIndex as BranchId,
		collateralSymbol: trove.collateralSymbol,
		collateralAmount: Number(trove.deposit) / 1e18,
		debtAmount: Number(trove.debt) / 1e18,
		interestRate: trove.interestRatePercent,
		batchManager: trove.batchManager,
		ltv: 50,
		liquidationPrice: 1100,
		riskLevel: 'low'
	};
}

let mockStartFlow: ReturnType<typeof vi.fn>;
let mockPredictRemoveFromBatchFee: ReturnType<typeof vi.fn>;
// The ETH price: 10 ETH against 10,000 BOLD is a 200% collateral ratio at 2,000
let ethPrice: number | null = 2000;
// The branch's totals in the safety-mode state object; null = never read
let branchTotals: BranchTotals | null;
// The branch the totals are for; any other has none
let totalsBranch: number;
// Rate brackets for debt in front, in percent and BOLD; null = not loaded
let brackets: { rate: number; debt: bigint }[] | null;

let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole form tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage(trove: Loan, context: Record<string, unknown> = {}) {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/loan/rate/+page.svelte')).default;
	const LoanContextHost = (await import('../../mocks/LoanContextHost.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(LoanContextHost, {
		target,
		props: {
			Page,
			flowContext: standInFlowContext(mockStartFlow),
			context: { trove, loan: makeLoan(trove), liveFigures: true, ...context }
		}
	});

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};

	return target;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle() {
	for (let i = 0; i < 5; i++) await tick();
}

function compact(text: string | null | undefined) {
	return (text ?? '').replace(/\s+/g, '');
}

// A row of the before → after box: its value after the change, or before it
function previewValue(target: HTMLElement, label: string, part: 'after' | 'before' = 'after') {
	const row = [...target.querySelectorAll('.value-update')].find(
		(el) => el.querySelector('.label')?.textContent?.trim() === label
	);
	if (!row) throw new Error(`no preview row labelled ${label}`);
	return compact(row.querySelector(`.${part}`)?.textContent);
}

function clickButton(root: ParentNode, text: string) {
	const button = [...root.querySelectorAll('button')].find((el) => el.textContent?.trim() === text);
	if (!button) throw new Error(`no button "${text}"`);
	button.click();
}

function submitButton(target: HTMLElement) {
	return target.querySelector('button[type="submit"]') as HTMLButtonElement;
}

const rateInput = (target: HTMLElement) =>
	target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;

function setRate(target: HTMLElement, value: string) {
	const input = rateInput(target);
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Submits the form once it lets itself be, and waits for the flow to be started */
async function submitted(target: HTMLElement) {
	await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
	target
		.querySelector('form')!
		.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
	await settle();
}

async function pickDelegate(target: HTMLElement) {
	clickButton(target, 'Delegate');
	await tick();
	clickButton(target, 'Choose a delegate');
	await settle();
	// The modal renders the delegate list asynchronously once fetched
	clickButton(document.body, 'Choose');
	await settle();
}

// What the chain says the delegate's rate is, once it is read again after the pick
let delegateRateNow: bigint;
let readBlockTime: () => Promise<bigint>;

describe('loan rate page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);
		mockPredictRemoveFromBatchFee = vi.fn().mockResolvedValue(0n);
		delegateRateNow = delegate.interestRate;
		readBlockTime = async () => CHAIN_TIME;
		ethPrice = 2000;
		branchTotals = null;
		totalsBranch = 0;
		brackets = null;

		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: ACCOUNT,
						isConnected: true,
						chainId: 1,
						connect: vi.fn(),
						onContextChange: () => () => {}
					},
					troves: { refreshLive: vi.fn() },
					prices: { getPrice: () => ethPrice },
					safetyMode: {
						getBranchTotals: (branchId: number) => (branchId === totalsBranch ? branchTotals : null)
					},
					protocolStats: {
						bracketsReading: false,
						bracketsError: null,
						// As the stats state object does: the debt of brackets under the rate
						// The rate is an 18-decimal fraction; the brackets here are percents
						getDebtInFront: (_branch: number, rate: bigint) =>
							brackets && {
								debtInFront: brackets
									.filter((b) => BigInt(Math.round(b.rate * 10)) * 10n ** 15n < rate)
									.reduce((sum, b) => sum + b.debt, 0n),
								branchTotalDebt: brackets.reduce((sum, b) => sum + b.debt, 0n)
							},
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
						readDelegate: vi.fn(async () => ({ ...delegate, interestRate: delegateRateNow }))
					}
				}) satisfies StateMock
		);

		vi.doMock('#lib/internals/web3/blockTime.js', () => ({ readBlockTime: () => readBlockTime() }));
		vi.doMock('#lib/internals/troves/fees.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/fees.js')>()),
			predictAdjustInterestRateUpfrontFee: vi.fn().mockResolvedValue(0n),
			predictJoinBatchUpfrontFee: vi.fn().mockResolvedValue(42n * WAD),
			predictRemoveFromBatchUpfrontFee: mockPredictRemoveFromBatchFee
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	describe('delegate mode', () => {
		it(
			"summarises the delegate's rate, not the text field's",
			async () => {
				const target = await mountPage(makeTrove());
				await pickDelegate(target);
				expect(previewValue(target, 'Interest Rate (delegate)')).toBe('9.00%');

				// The pick leaves the text field alone, which holds the seeded 5.5%;
				// another rate typed there since doesn't become the delegate's
				clickButton(target, 'Manual');
				await tick();
				expect(rateInput(target).value).toBe('5.5');
				setRate(target, '7');
				await tick();
				expect(previewValue(target, 'Interest Rate')).toBe('7.00%');
				clickButton(target, 'Delegate');
				await tick();

				// The trove will end up at the delegate's 9%
				expect(previewValue(target, 'Interest Rate (delegate)', 'before')).toBe('5.50%');
				expect(previewValue(target, 'Interest Rate (delegate)')).toBe('9.00%');
				expect(target.querySelector('.delegate-rate')!.textContent).toContain('9.00');
				expect(previewValue(target, 'Yearly Interest', 'before')).toBe('~550.00BOLD');
				expect(previewValue(target, 'Yearly Interest')).toBe('~900.00BOLD');
				// Not in a batch yet: no fee before
				expect(previewValue(target, 'Management Fee', 'before')).toBe('0.00%/year');
				expect(previewValue(target, 'Management Fee')).toBe('0.10%/year');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The loan takes the batch's rate as it is when the change lands, and the
		// batch's manager may move it while the page is open: the figures were
		// those of the pick
		it(
			'follows the delegate’s rate when its manager moves it after the pick, in the review too',
			async () => {
				delegateRateNow = 80_000000000000000n;
				const target = await mountPage(makeTrove());
				await pickDelegate(target);

				await vi.waitFor(() =>
					expect(previewValue(target, 'Interest Rate (delegate)')).toBe('8.00%')
				);
				await submitted(target);
				expect(mockStartFlow.mock.calls[0]![1].review).toContainEqual({
					label: 'Interest rate',
					value: '5.50% → 8.00%'
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'shows no rate before a delegate is picked',
			async () => {
				const target = await mountPage(makeTrove());
				clickButton(target, 'Delegate');
				await tick();

				expect(previewValue(target, 'Interest Rate (delegate)')).toBe('—');
				expect(previewValue(target, 'Yearly Interest')).toBe('—');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The fee preview and the checks ran on the subgraph's debt
		it(
			'waits for the loan’s on-chain figures before it can be submitted',
			async () => {
				const stale = await mountPage(makeTrove(), { liveFigures: false });
				await pickDelegate(stale);
				expect(submitButton(stale).disabled).toBe(true);
				cleanup?.();

				const live = await mountPage(makeTrove());
				await pickDelegate(live);
				expect(submitButton(live).disabled).toBe(false);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			"joins the delegate picked in the field's own picker",
			async () => {
				const target = await mountPage(makeTrove());
				await pickDelegate(target);
				await vi.waitFor(() => expect(target.textContent).toContain('42.00'));

				expect(submitButton(target).disabled).toBe(false);
				target
					.querySelector('form')!
					.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
				await settle();

				expect(mockStartFlow).toHaveBeenCalledTimes(1);
				expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
					recipeId: 'setBatchManager',
					batchManager: DELEGATE_ADDRESS,
					shownFee: 42n * WAD
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		// The page reads the delegate the loan is with, lowercased as the chain
		// read and the subgraph give it. Pasted with its checksum's capitals it
		// is the same delegate, and showed nothing until a read of its own landed
		it(
			'shows a pasted delegate the loan is with at once, whatever its case',
			async () => {
				const manager = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
				const target = await mountPage(makeTrove({ isInBatch: true, batchManager: manager }));
				await settle();
				const { delegates } = await import('#lib/state/index.js');
				// The modal reads it again too, and that read doesn't come back
				vi.mocked(delegates.readDelegate).mockImplementation(() => new Promise(() => {}));

				clickButton(target, 'Delegate');
				await tick();
				clickButton(target, 'Choose a delegate');
				await settle();
				const search = document.body.querySelector<HTMLInputElement>(
					'input[aria-label="Search delegates by name or address"]'
				)!;
				search.value = getAddress(manager);
				search.dispatchEvent(new Event('input', { bubbles: true }));
				await settle();

				expect(document.body.querySelector('.custom-delegate-section')).not.toBeNull();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'does not offer the delegate the loan is with',
			async () => {
				const target = await mountPage(
					makeTrove({ isInBatch: true, batchManager: DELEGATE_ADDRESS })
				);
				clickButton(target, 'Delegate');
				await tick();
				clickButton(target, 'Choose a delegate');

				await vi.waitFor(() => expect(document.body.textContent).toContain('Your delegate'));
				expect(() => clickButton(document.body, 'Choose')).toThrow('no button "Choose"');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'switches to the picked delegate when already in a batch',
			async () => {
				const target = await mountPage(
					makeTrove({ isInBatch: true, batchManager: '0x3333333333333333333333333333333333333333' })
				);
				await pickDelegate(target);
				await vi.waitFor(() => expect(target.textContent).toContain('42.00'));

				target
					.querySelector('form')!
					.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
				await settle();

				expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
					recipeId: 'switchBatchManager',
					newBatchManager: DELEGATE_ADDRESS,
					newInterestRate: delegate.interestRate,
					shownFee: 42n * WAD
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		// Joining charges the fee, then needs MCR + BCR: 120% on ETH. At 1,165
		// the loan is at 116.5%, 116.0% with the 42 BOLD fee: fine on its own,
		// refused by a batch with ICRBelowMCRPlusBCR.
		it(
			'refuses a join that would leave the loan under MCR + BCR',
			async () => {
				ethPrice = 1165;
				const target = await mountPage(makeTrove());
				await pickDelegate(target);

				expect(target.textContent).toContain(
					'Loans in a batch need a collateral ratio of at least 120%.'
				);
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		// $12,020 is 120.2% of 10,000 BOLD, and 119.7% once the 42 BOLD fee is on
		// the debt, which is what a batch is asked for
		it(
			'counts the fee it charges when it holds a join to that minimum',
			async () => {
				ethPrice = 1202;
				const target = await mountPage(makeTrove());
				await pickDelegate(target);

				await vi.waitFor(() => expect(target.textContent).toContain('Loans in a batch need'));
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		// wstETH loans start at MCR 120%, so a batch's minimum there is 130%
		it(
			'holds a join to the minimum of its own branch',
			async () => {
				// $12,650 against 10,042 BOLD with the fee: 126%, over 120% and under 130%
				ethPrice = 1265;
				const target = await mountPage(
					makeTrove({ collateralIndex: 1, collateralSymbol: 'WSTETH' })
				);
				await pickDelegate(target);

				expect(target.textContent).toContain(
					'Loans in a batch need a collateral ratio of at least 130%.'
				);
			},
			MOUNT_TEST_TIMEOUT
		);

		// A loan at 116.5% is fine for a plain rate change; only a batch asks for
		// 120%, so the batch's warning is about the delegate path alone
		it(
			'does not call a loan under MCR + BCR short of a batch it is not joining',
			async () => {
				ethPrice = 1165;
				const target = await mountPage(makeTrove());

				expect(target.textContent).not.toContain('Loans in a batch need');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The delegate stays picked behind the field when the user goes back to
		// typing a rate, which joins no batch
		it(
			'takes the batch minimum back when the user returns to a typed rate',
			async () => {
				ethPrice = 1165;
				const target = await mountPage(makeTrove());
				await pickDelegate(target);
				expect(target.textContent).toContain('Loans in a batch need');

				clickButton(target, 'Manual');
				await tick();

				expect(target.textContent).not.toContain('Loans in a batch need');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says nothing of the batch minimum until a delegate is picked',
			async () => {
				ethPrice = 1165;
				const target = await mountPage(makeTrove());
				clickButton(target, 'Delegate');
				await tick();

				expect(target.textContent).not.toContain('Loans in a batch need');
			},
			MOUNT_TEST_TIMEOUT
		);

		// Without a price the collateral can't be valued; the simulation is the
		// judge, and the page doesn't call the loan short on a guess
		it(
			'does not judge the batch minimum without a price',
			async () => {
				ethPrice = null;
				const target = await mountPage(makeTrove());
				await pickDelegate(target);

				expect(target.textContent).not.toContain('Loans in a batch need');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'warns that joining is charged even when the cooldown has run out',
			async () => {
				const target = await mountPage(makeTrove());
				await pickDelegate(target);

				expect(target.textContent).toContain('Delegating is not free');
				expect(target.textContent).not.toContain('No upfront fee');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// "Add debt or collateral" both revert on a zombie loan; only borrowing
	// back over the minimum, or closing, gets out of it
	it(
		'tells a zombie loan to borrow back to the minimum, or close',
		async () => {
			const target = await mountPage(makeTrove({ debt: 1500n * WAD, isZombie: true }));
			await tick();

			expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
				'borrow enough to bring the debt back to at least 2,000 BOLD, or close the loan'
			);
			expect(target.textContent).not.toContain('Add debt or collateral');
		},
		MOUNT_TEST_TIMEOUT
	);

	// BorrowerOperations takes 0.5% to 250%, and refuses any change of a loan a
	// redemption left under the minimum debt
	it(
		'takes a typed rate within the protocol’s bounds only, and none for a zombie loan',
		async () => {
			const target = await mountPage(makeTrove());
			for (const [rate, takes] of [
				['0.4', false],
				['0.5', true],
				['250', true],
				['250.1', false]
			] as const) {
				setRate(target, rate);
				await tick();
				expect([rate, !submitButton(target).disabled]).toEqual([rate, takes]);
			}
			cleanup?.();

			const zombie = await mountPage(makeTrove({ debt: 1500n * WAD, isZombie: true }));
			setRate(zombie, '7');
			await tick();
			expect(submitButton(zombie).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	describe('leaving a delegate', () => {
		// A batch rate whose percentage does not survive a Number round-trip:
		// parsing the displayed value back gives a different bigint.
		const batchRate = 55_123456789012345n;
		const batchedTrove = () =>
			makeTrove({
				isInBatch: true,
				batchManager: '0x3333333333333333333333333333333333333333',
				interestRate: batchRate,
				interestRatePercent: (Number(batchRate) / 1e18) * 100,
				// A day ago: inside the cooldown, where any rate change is charged
				lastInterestRateAdjTime: CHAIN_TIME - 86400n
			});

		function submit(target: HTMLElement) {
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		}

		it(
			"shows the delegate's management fee going to none",
			async () => {
				const target = await mountPage(batchedTrove());
				await vi.waitFor(() =>
					expect(previewValue(target, 'Management Fee', 'before')).toBe('0.10%/year')
				);
				expect(previewValue(target, 'Management Fee')).toBe('0.00%/year');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			"leaves at the batch's exact rate when the rate is unchanged",
			async () => {
				const displayed = (Number(batchRate) / 1e18) * 100;
				// Precondition: re-parsing the displayed rate would miss the batch's
				// rate, fail the contract's equality test and be charged the fee.
				expect(parseEther((displayed / 100).toString())).not.toBe(batchRate);

				const target = await mountPage(batchedTrove());
				await tick();

				const button = submitButton(target);
				expect(button.disabled).toBe(false);
				expect(button.textContent?.trim()).toBe('Remove Delegate');

				submit(target);
				await settle();

				expect(mockStartFlow).toHaveBeenCalledTimes(1);
				expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
					recipeId: 'removeFromBatch',
					newInterestRate: batchRate,
					// The page says it is free, inside the cooldown too: the recipe holds it to that
					shownFee: 0n
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'quotes the fee for the exact rate it will send',
			async () => {
				await mountPage(batchedTrove());
				// The fee prediction is debounced
				await new Promise((resolve) => setTimeout(resolve, 350));

				expect(mockPredictRemoveFromBatchFee).toHaveBeenCalledWith(0, 123n, batchRate);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says the exit is free even inside the cooldown',
			async () => {
				const target = await mountPage(batchedTrove());
				await tick();

				expect(target.textContent).toContain('Leaving your delegate at its current rate is free');
				expect(target.textContent).not.toContain('This change is not free');
			},
			MOUNT_TEST_TIMEOUT
		);

		// Free whenever it lands, so it turns on no time. The page had the word of
		// it, and the button, wait for the chain's, which only another rate needs
		it(
			'says the exit is free, and sends it, with the chain’s time unread',
			async () => {
				readBlockTime = () => new Promise(() => {});
				const target = await mountPage(batchedTrove());
				await tick();
				expect(target.textContent).toContain('Leaving your delegate at its current rate is free');

				setRate(target, '6');
				await tick();
				expect(target.textContent).not.toContain('No upfront fee');
				expect(submitButton(target).disabled).toBe(true);

				setRate(target, '5.51');
				await submitted(target);
				expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
					recipeId: 'removeFromBatch',
					newInterestRate: batchRate,
					shownFee: 0n
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		// Until then the rate in hand is the subgraph's, which can trail the
		// delegate's own change of it
		it(
			'calls no exit free before the loan’s on-chain figures are in',
			async () => {
				const target = await mountPage(batchedTrove(), { liveFigures: false });
				await settle();

				expect(target.textContent).not.toContain('is free at any time');
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		// Leaving at the delegate's rate is free and at another is not. While the
		// fee of the rate just typed was on its way, the review said the other's:
		// "0.00 BOLD, added to your debt"
		it(
			'sends the entered rate when leaving at a new one, with the fee of that one',
			async () => {
				mockPredictRemoveFromBatchFee.mockImplementation(
					async (_branch: BranchId, _trove: bigint, rate: bigint) =>
						rate === batchRate ? 0n : 12n * WAD
				);
				const target = await mountPage(batchedTrove());
				await vi.waitFor(() => expect(previewValue(target, 'Upfront Fee')).toBe('0.00BOLD'));
				setRate(target, '6');
				await tick();

				expect(submitButton(target).textContent?.trim()).toBe('Remove Delegate & Set Rate');
				expect(target.textContent).toContain('This change is not free');

				submit(target);
				await settle();
				await vi.waitFor(() => expect(previewValue(target, 'Upfront Fee')).toBe('12.00BOLD'));
				submit(target);
				await settle();

				const sent = mockStartFlow.mock.calls.map(([request, { review }]) => ({
					...request,
					said: review.at(-1).value
				}));
				const leave = { recipeId: 'removeFromBatch', newInterestRate: parseEther('0.06') };
				expect(sent).toMatchObject([
					{ ...leave, shownFee: null, said: 'About a week of interest on your whole debt' },
					{ ...leave, shownFee: 12n * WAD, said: '12.00 BOLD, added to your debt' }
				]);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'still requires a change for a trove that is not delegated',
			async () => {
				const target = await mountPage(makeTrove());
				await tick();

				expect(submitButton(target).disabled).toBe(true);
				expect(target.textContent).not.toContain('Leaving your delegate');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'offers a zombie loan no exit, free or not',
			async () => {
				const target = await mountPage({ ...batchedTrove(), isZombie: true });
				await tick();

				expect(submitButton(target).disabled).toBe(true);
				expect(target.textContent).toContain('Interest rate locked');
				expect(target.textContent).not.toContain('Leaving your delegate');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	describe('exact rates', () => {
		function submit(target: HTMLElement) {
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		}

		function rateInput(target: HTMLElement) {
			return target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
		}

		it.each([
			// parseEther((5.6 / 100).toString()) sent 55999999999999994
			['5.6', 56_000000000000000n],
			// parseFloat('4,5') read 4
			['4,5', 45_000000000000000n],
			// a 0.01-point change used to count as "unchanged" and was refused
			['5.51', 55_100000000000000n]
		])(
			'submits a rate of %s percent as exactly %s',
			async (typed, expected) => {
				const target = await mountPage(makeTrove());
				setRate(target, typed);
				await tick();

				expect(submitButton(target).disabled).toBe(false);
				submit(target);
				await settle();

				expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
					recipeId: 'adjustInterestRate',
					newInterestRate: expected
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'seeds the field with the current rate, without float noise',
			async () => {
				// (Number(7e16) / 1e18) * 100 is 7.000000000000001
				const target = await mountPage(
					makeTrove({ interestRate: 70_000000000000000n, interestRatePercent: 7.000000000000001 })
				);
				await tick();

				expect(rateInput(target).value).toBe('7');
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'flags a rate that is not a number and refuses to submit it',
			async () => {
				const target = await mountPage(makeTrove());
				setRate(target, '6abc');
				await tick();

				expect(target.textContent).toContain('Enter a number');
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The summary showed only the new rate and its yearly interest; the
	// redemption risk a rate change is mostly about wasn't in it
	it(
		'shows the debt in front and redemption risk at the current rate and the new one',
		async () => {
			// 1M BOLD under 4%, 2M at 5.5% (this loan's 10,000 among it), 3M at 7%
			brackets = [
				{ rate: 3, debt: 1_000_000n * WAD },
				{ rate: 5.5, debt: 2_000_000n * WAD },
				{ rate: 7, debt: 3_000_000n * WAD }
			];
			const target = await mountPage(makeTrove());
			setRate(target, '8');
			await vi.waitFor(() => expect(previewValue(target, 'Interest Rate')).toBe('8.00%'));

			expect(previewValue(target, 'Debt in Front', 'before')).toBe('1,000,000BOLD');
			// Everything is ahead now, except the loan's own debt, which moves with it
			expect(previewValue(target, 'Debt in Front')).toBe('5,990,000BOLD');
			expect(previewValue(target, 'Redemption Risk', 'before')).toContain('Medium');
			expect(previewValue(target, 'Redemption Risk')).toContain('Low');
			expect(previewValue(target, 'Yearly Interest')).toBe('~800.00BOLD');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A change that charges the upfront fee shows it in a review before the
	// wallet; one that is free asks for nothing more
	describe('the review before a change that charges a fee', () => {
		const submit = (target: HTMLElement) =>
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		const recentlyAdjusted = () => makeTrove({ lastInterestRateAdjTime: CHAIN_TIME - 23n * 3600n });

		it(
			'shows the rate and the fee for a manual change inside the cooldown',
			async () => {
				const fees = await import('#lib/internals/troves/fees.js');
				vi.mocked(fees.predictAdjustInterestRateUpfrontFee).mockResolvedValue(12n * WAD);
				const target = await mountPage(recentlyAdjusted());
				setRate(target, '7');
				await vi.waitFor(() => expect(target.textContent).toContain('12.00'));
				submit(target);
				await settle();

				expect(mockStartFlow.mock.calls[0]![1].review).toEqual([
					{ label: 'Interest rate', value: '5.50% → 7.00%' },
					{ label: 'Upfront fee', value: '12.00 BOLD, added to your debt' }
				]);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says so when the fee is not yet predicted',
			async () => {
				const fees = await import('#lib/internals/troves/fees.js');
				vi.mocked(fees.predictAdjustInterestRateUpfrontFee).mockRejectedValue(new Error('rpc'));
				vi.spyOn(console, 'error').mockImplementation(() => {});
				const target = await mountPage(recentlyAdjusted());
				setRate(target, '7');
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				submit(target);
				await settle();

				expect(mockStartFlow.mock.calls[0]![1].review).toContainEqual({
					label: 'Upfront fee',
					value: 'About a week of interest on your whole debt'
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'names the delegate, and the fee, for a join',
			async () => {
				const target = await mountPage(makeTrove());
				await pickDelegate(target);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				await vi.waitFor(() => expect(target.textContent).toContain('42.00'));
				submit(target);
				await settle();

				expect(mockStartFlow.mock.calls[0]![1].review).toEqual([
					{ label: 'Delegate', value: 'Steady' },
					{ label: 'Interest rate', value: '5.50% → 9.00%' },
					{ label: 'Upfront fee', value: '42.00 BOLD, added to your debt' }
				]);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'asks for no review when the change is free',
			async () => {
				const target = await mountPage(makeTrove());
				setRate(target, '7');
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				submit(target);
				await settle();

				expect(mockStartFlow).toHaveBeenCalledTimes(1);
				expect(mockStartFlow.mock.calls[0]![1].review).toBeUndefined();
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// startFlow builds the steps before the modal opens, so a failure there has
	// no transaction UI to show it; and until it returns a second click would
	// start a second flow
	describe('starting the flow', () => {
		async function ready() {
			const target = await mountPage(makeTrove());
			setRate(target, '5.6');
			await tick();
			expect(submitButton(target).disabled).toBe(false);
			return target;
		}

		it(
			'says why the flow could not be prepared, and goes again',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				mockStartFlow.mockRejectedValueOnce(new Error('allowance read failed'));
				const target = await ready();

				target
					.querySelector('form')!
					.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
				await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
				expect(target.textContent).toContain(
					'Could not prepare the transaction: allowance read failed'
				);
				expect(submitButton(target).disabled).toBe(false);

				target
					.querySelector('form')!
					.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
				await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(2));
				await vi.waitFor(() => expect(target.textContent).not.toContain('Transaction not started'));
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'disables the button and says Processing while the flow starts',
			async () => {
				let release!: (started: boolean) => void;
				mockStartFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
				const target = await ready();

				target
					.querySelector('form')!
					.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(true));
				expect(submitButton(target).textContent).toContain('Processing...');

				release(true);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(submitButton(target).textContent).toContain('Update Interest Rate');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	describe('manual mode', () => {
		it(
			'confirms a change is free once the cooldown has run out',
			async () => {
				const target = await mountPage(makeTrove());
				setRate(target, '6');
				await tick();

				expect(previewValue(target, 'Interest Rate')).toBe('6.00%');
				expect(target.textContent).toContain('No upfront fee');
				expect(target.textContent).not.toContain('Delegating is not free');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The page went by the device's clock. One ahead of the chain had it say
		// "this one is free" and ask for no confirmation, beside the fee the
		// chain predicted, which was then charged; one behind warned of a fee
		// that was not
		it(
			'goes by the chain’s time, not the device’s, for whether a change is free',
			async () => {
				const daysAgo = (days: number, chainTime: bigint) =>
					makeTrove({ lastInterestRateAdjTime: chainTime - BigInt(days * 86400) });

				const fees = await import('#lib/internals/troves/fees.js');
				vi.mocked(fees.predictAdjustInterestRateUpfrontFee).mockResolvedValue(12n * WAD);
				// The device's clock says the cooldown ended years ago
				const charged = await mountPage(daysAgo(5, CHAIN_TIME));
				setRate(charged, '6');
				await vi.waitFor(() => expect(charged.textContent).toContain('This change is not free'));
				expect(charged.textContent).toContain('Waiting 2d 0h avoids it');
				expect(charged.textContent).not.toContain('No upfront fee');
				await vi.waitFor(() => expect(charged.textContent).toContain('12.00'));
				await submitted(charged);
				expect(mockStartFlow.mock.calls[0]![0].shownFee).toBe(12n * WAD);
				expect(mockStartFlow.mock.calls[0]![1].review).toBeDefined();
				cleanup?.();

				// The device's clock says it has years to go
				const ahead = BigInt(Math.floor(Date.now() / 1000)) + 100n * 86400n;
				readBlockTime = async () => ahead;
				vi.resetModules();
				const free = await mountPage(daysAgo(8, ahead));
				setRate(free, '6');
				await vi.waitFor(() => expect(free.textContent).toContain('No upfront fee'));
				expect(free.textContent).not.toContain('This change is not free');
				await submitted(free);
				expect(mockStartFlow.mock.calls[1]![0].shownFee).toBe(0n);
				expect(mockStartFlow.mock.calls[1]![1].review).toBeUndefined();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says nothing of the fee, and sends nothing, until it has the chain’s time',
			async () => {
				let answer!: (time: bigint) => void;
				readBlockTime = () => new Promise((resolve) => (answer = resolve));
				const target = await mountPage(makeTrove());
				setRate(target, '6');
				await settle();
				expect(target.textContent).not.toContain('No upfront fee');
				expect(target.textContent).not.toContain('This change is not free');
				expect(submitButton(target).disabled).toBe(true);

				answer(CHAIN_TIME);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(target.textContent).toContain('No upfront fee');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// Every change that charges the upfront fee also needs the branch to end
	// at CCR or above (_applyUpfrontFee), so in Safety Mode it reverts: a
	// rate change inside the cooldown, and any delegate join or switch
	describe('below the critical collateral ratio', () => {
		// 1,000 ETH at $2,000 against 1.4M BOLD: 142.8%, under 150%
		const belowCcr: BranchTotals = {
			totalColl: 1000n * WAD,
			totalDebt: 1_400_000n * WAD,
			price: 2000n * WAD,
			ccr: 15n * 10n ** 17n
		};
		// 23 hours ago: inside the 7-day cooldown, with 6 days and an hour left,
		// so the "6d" the page prints doesn't hang on the clock's next second
		const recentlyAdjusted = () => makeTrove({ lastInterestRateAdjTime: CHAIN_TIME - 23n * 3600n });

		it(
			'refuses a rate change inside the cooldown, and says when it is free',
			async () => {
				branchTotals = belowCcr;
				const target = await mountPage(recentlyAdjusted());
				setRate(target, '7');
				await vi.waitFor(() =>
					expect(target.textContent).toContain('Branch collateral ratio too low')
				);
				expect(target.textContent).toContain("isn't allowed until the branch is back at 150%");
				expect(target.textContent).toContain('The rate can be changed without a fee in 6d');
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		// $2M against 1,333,330 BOLD is a hair over 150%, and under it once the
		// 12 BOLD the change costs are on the debt
		it(
			'refuses a change whose fee alone would take the branch under',
			async () => {
				const fees = await import('#lib/internals/troves/fees.js');
				vi.mocked(fees.predictAdjustInterestRateUpfrontFee).mockResolvedValue(12n * WAD);
				branchTotals = { ...belowCcr, totalDebt: 1_333_330n * WAD };
				const target = await mountPage(recentlyAdjusted());
				setRate(target, '7');

				await vi.waitFor(() =>
					expect(target.textContent).toContain('Branch collateral ratio too low')
				);
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			"judges a loan against its own branch's totals",
			async () => {
				const onWsteth = () =>
					makeTrove({
						collateralIndex: 1,
						collateralSymbol: 'WSTETH',
						lastInterestRateAdjTime: CHAIN_TIME - 23n * 3600n
					});

				// ETH is under CCR; this loan is on wstETH, which is not
				branchTotals = belowCcr;
				const other = await mountPage(onWsteth());
				setRate(other, '7');
				await vi.waitFor(() => expect(submitButton(other).disabled).toBe(false));
				expect(other.textContent).not.toContain('Branch collateral ratio too low');
				cleanup?.();

				totalsBranch = 1;
				const own = await mountPage(onWsteth());
				setRate(own, '7');
				await vi.waitFor(() =>
					expect(own.textContent).toContain('Branch collateral ratio too low')
				);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'allows the same change above CCR, and a change after the cooldown below it',
			async () => {
				branchTotals = { ...belowCcr, totalDebt: 1_200_000n * WAD };
				const above = await mountPage(recentlyAdjusted());
				setRate(above, '7');
				await vi.waitFor(() => expect(submitButton(above).disabled).toBe(false));
				expect(above.textContent).not.toContain('Branch collateral ratio too low');
				cleanup?.();

				// lastInterestRateAdjTime 0: the cooldown ended long ago
				branchTotals = belowCcr;
				const free = await mountPage(makeTrove());
				setRate(free, '7');
				await vi.waitFor(() => expect(submitButton(free).disabled).toBe(false));
				expect(free.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'refuses joining a delegate, which always charges the fee',
			async () => {
				branchTotals = belowCcr;
				const target = await mountPage(makeTrove());
				await pickDelegate(target);
				await vi.waitFor(() =>
					expect(target.textContent).toContain(
						'Joining or switching a delegate always charges one.'
					)
				);
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			"allows leaving a delegate at the batch's rate inside the cooldown",
			async () => {
				branchTotals = belowCcr;
				const target = await mountPage(
					makeTrove({
						isInBatch: true,
						batchManager: '0x3333333333333333333333333333333333333333',
						lastInterestRateAdjTime: CHAIN_TIME - 86400n
					})
				);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(submitButton(target).textContent?.trim()).toBe('Remove Delegate');
				expect(target.textContent).not.toContain('Branch collateral ratio too low');

				// At another rate, the cooldown charges the fee
				setRate(target, '7');
				await vi.waitFor(() =>
					expect(target.textContent).toContain('Leaving your delegate at its current rate is free')
				);
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
