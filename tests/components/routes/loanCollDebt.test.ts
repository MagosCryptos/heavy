import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Loan } from '#lib/types/index.js';
import type { LoanView } from '#lib/models/loan/loanView.js';
import type { BranchTotals } from '#lib/internals/protocol/rules.js';
import type { StoresMock } from '../../mocks/storesMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

/**
 * The Update Loan tab previews the position a collateral or debt change
 * leaves, and holds back a change the protocol would refuse.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

// 10 ETH against 10,000 BOLD at $2,000: 200%
function makeTrove(overrides: Partial<Loan> = {}): Loan {
	return {
		id: '0:123',
		troveId: '123',
		collateralIndex: 0,
		collateralSymbol: 'ETH',
		status: 'active',
		deposit: 10n * WAD,
		debt: 10_000n * WAD,
		interestRate: 55_000000000000000n,
		interestRatePercent: 5.5,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: false,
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
		branchId: 0,
		collateralSymbol: 'ETH',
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
let mockPredictFee: ReturnType<typeof vi.fn>;
let boldBalance: bigint;
let collateralBalance: bigint;
// The branch's totals in the safety-mode store; null = never read
let branchTotals: BranchTotals | null;
let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole form tree.
const MOUNT_TEST_TIMEOUT = 30_000;

// The fee prediction waits for typing to pause (300 ms)
const FEE_WAIT = { timeout: 2000 };

async function mountPage(trove = makeTrove(), context: Record<string, unknown> = {}) {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/loan/colldebt/+page.svelte')).default;
	const LoanContextHost = (await import('../../mocks/LoanContextHost.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(LoanContextHost, {
		target,
		props: { Page, context: { trove, loan: makeLoan(trove), liveFigures: true, ...context } }
	});

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};

	return target;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// Collateral, then debt, in page order
function fill(target: HTMLElement, values: [string, string]) {
	const inputs = target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]');
	expect(inputs).toHaveLength(2);
	values.forEach((value, i) => {
		inputs[i]!.value = value;
		inputs[i]!.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

// A row of the before → after box: its value after the change, or before it
function previewValue(target: HTMLElement, label: string, part: 'after' | 'before' = 'after') {
	const row = [...target.querySelectorAll('.value-update')].find(
		(el) => el.querySelector('.label')?.textContent?.trim() === label
	);
	if (!row) throw new Error(`no preview row labelled ${label}`);
	return row.querySelector(`.${part}`)?.textContent?.replace(/\s+/g, '');
}

function submitButton(target: HTMLElement) {
	return target.querySelector('button[type="submit"]') as HTMLButtonElement;
}

function inputs(target: HTMLElement) {
	return [...target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')];
}

async function switchToRemove(target: HTMLElement) {
	[...target.querySelectorAll('button')].find((el) => el.textContent?.trim() === 'Remove')!.click();
	await tick();
}

// The Max button of the collateral field, the first one in Remove mode
async function clickCollateralMax(target: HTMLElement) {
	[...target.querySelectorAll('button')].find((el) => el.textContent?.trim() === 'Max')!.click();
	await tick();
}

// The Max button of the repay field, the second one in Remove mode
async function clickRepayMax(target: HTMLElement) {
	const max = [...target.querySelectorAll('button')].filter(
		(el) => el.textContent?.trim() === 'Max'
	);
	max.at(-1)!.click();
	await tick();
}

describe('loan update tab', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);
		mockPredictFee = vi.fn().mockResolvedValue(0n);
		boldBalance = 50_000n * WAD;
		collateralBalance = 5n * WAD;
		branchTotals = null;

		vi.doMock('#lib/internals/web3/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/web3/index.js')>()),
			readBoldBalance: vi.fn(async () => boldBalance),
			readCollateralBalance: vi.fn(async () => collateralBalance)
		}));

		vi.doMock(
			'#lib/stores/index.js',
			() =>
				({
					wallet: {
						address: ACCOUNT,
						isConnected: true,
						chainId: 1,
						connect: vi.fn(),
						onContextChange: () => () => {}
					},
					prices: { getPrice: () => 2000, getRawPrice: () => 2000n * WAD },
					troves: { fetchLiveData: vi.fn() },
					safetyMode: { getBranchTotals: () => branchTotals }
				}) satisfies StoresMock
		);

		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow: mockStartFlow, isOpen: false, flow: null }
		}));
		vi.doMock('#lib/internals/troves/fees.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/fees.js')>()),
			predictAdjustTroveUpfrontFee: mockPredictFee
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// An on-chain refresh had failed, so the position, the collateral-ratio
	// check and Max repay ran on the subgraph's figures
	it(
		'waits for the loan’s on-chain figures before it can be submitted',
		async () => {
			const stale = await mountPage(makeTrove(), { liveFigures: false });
			fill(stale, ['1', '']);
			await tick();
			expect(submitButton(stale).disabled).toBe(true);
			cleanup?.();

			const live = await mountPage();
			fill(live, ['1', '']);
			await vi.waitFor(() => expect(submitButton(live).disabled).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);

	// startFlow builds the steps before the modal opens, so a failure there has
	// no transaction UI to show it; and until it returns a second click would
	// start a second flow
	describe('starting the flow', () => {
		async function ready() {
			const target = await mountPage();
			fill(target, ['1', '']);
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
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
				expect(submitButton(target).textContent).toContain('Add to Position');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The debt grows by the fee too, and the protocol checks the collateral
	// ratio against the debt with it
	// What a confirmed update changes on this page: the form, and the collateral
	// balance it spent (Add reads no BOLD balance). The loan's figures are read
	// again by the troves store (troves-store.test.ts), which the flow names.
	it(
		'clears the form and reads the balance again once the update is confirmed',
		async () => {
			const target = await mountPage();
			fill(target, ['1', '']);
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));

			const web3 = await import('#lib/internals/web3/index.js');
			const reads = vi.mocked(web3.readCollateralBalance).mock.calls.length;
			await landFlow(mockStartFlow.mock.calls[0]);

			await vi.waitFor(() =>
				expect(vi.mocked(web3.readCollateralBalance).mock.calls.length).toBe(reads + 1)
			);
			expect(inputs(target).map((input) => input.value)).toEqual(['', '']);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'counts the upfront fee in the new debt and LTV',
		async () => {
			mockPredictFee.mockResolvedValue(100n * WAD);
			const target = await mountPage();
			fill(target, ['', '1000']);

			await vi.waitFor(
				() => expect(previewValue(target, 'Upfront Fee')).toBe('100.00BOLD'),
				FEE_WAIT
			);
			expect(previewValue(target, 'Debt')).toBe('11,100.00BOLD');
			expect(previewValue(target, 'LTV')).toBe('55.5%');
		},
		MOUNT_TEST_TIMEOUT
	);

	// $20,000 against 17,000 BOLD is 117.6%: above the 110% MCR, under the
	// 120% a batch needs
	it(
		'refuses to borrow a batched trove under 120%',
		async () => {
			const target = await mountPage(
				makeTrove({ isInBatch: true, batchManager: '0x3333333333333333333333333333333333333333' })
			);
			fill(target, ['', '7000']);
			await tick();

			expect(target.textContent).toContain(
				'Loans in a batch need a collateral ratio of at least 120%.'
			);
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'lets a trove outside a batch borrow down to its MCR',
		async () => {
			const target = await mountPage();
			fill(target, ['', '7000']);
			await tick();

			expect(target.textContent).not.toContain('Loans in a batch');
			// 85% LTV is at risk on ETH, and asks to be acknowledged
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);

	// The approval mined and the repayment reverted; the button gave no reason
	it(
		'says when a repayment is more than the wallet holds',
		async () => {
			boldBalance = 5000n * WAD;
			const target = await mountPage();
			await switchToRemove(target);
			fill(target, ['', '6000']);

			await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Max on Remove filled the whole deposit, which the collateral-ratio check
	// then refused
	describe('Max when removing collateral', () => {
		it(
			'is what keeps the loan at its minimum collateral ratio, and the form accepts it',
			async () => {
				// 10,000 BOLD at 110% and $2,000 needs 5.5 ETH, and 0.1% more to spare
				const target = await mountPage();
				await switchToRemove(target);
				await clickCollateralMax(target);

				expect(inputs(target)[0]!.value).toBe('4.4945');
				// 90.8% LTV is at risk on ETH, and asks to be acknowledged
				await vi.waitFor(() => expect(target.querySelector('input[type="checkbox"]')).toBeTruthy());
				target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));

				// Past the 4.5 that leaves exactly 110% it is under the minimum, and refused
				fill(target, ['4.6', '']);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(true));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'grows with the repayment typed beside it',
			async () => {
				const target = await mountPage();
				await switchToRemove(target);
				fill(target, ['', '2000']);
				await tick();
				await clickCollateralMax(target);

				// 8,000 BOLD left needs 4.4044 ETH
				expect(inputs(target)[0]!.value).toBe('5.5956');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is held to MCR + BCR in a batch',
			async () => {
				const target = await mountPage(makeTrove({ isInBatch: true }));
				await switchToRemove(target);
				await clickCollateralMax(target);

				// 120% of 10,000 BOLD at $2,000 is 6 ETH, and 0.1% more
				expect(inputs(target)[0]!.value).toBe('3.994');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is not offered when nothing can leave, or without a price',
			async () => {
				// 10 ETH against 19,000 BOLD at $2,000 is under the 110% minimum
				const underwater = await mountPage(makeTrove({ debt: 19_000n * WAD }));
				await switchToRemove(underwater);
				expect(
					[...underwater.querySelectorAll('button')].filter(
						(el) => el.textContent?.trim() === 'Max'
					)
				).toHaveLength(1); // the repay field's only
				cleanup?.();

				const { prices } = await import('#lib/stores/index.js');
				(prices as unknown as { getRawPrice: () => undefined }).getRawPrice = () => undefined;
				const unpriced = await mountPage();
				await switchToRemove(unpriced);
				expect(
					[...unpriced.querySelectorAll('button')].filter((el) => el.textContent?.trim() === 'Max')
				).toHaveLength(1);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// Max filled the whole debt, which leaves 0, under the minimum debt; the
	// form refused it without saying why
	it(
		'offers to repay down to the minimum debt, or what the wallet holds',
		async () => {
			const target = await mountPage();
			await switchToRemove(target);
			await vi.waitFor(async () => {
				await clickRepayMax(target);
				expect(inputs(target)[1]!.value).toBe('8000');
			});
			expect(submitButton(target).disabled).toBe(false);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'caps the repay Max at the BOLD in the wallet',
		async () => {
			boldBalance = 5000n * WAD;
			const target = await mountPage();
			await switchToRemove(target);
			await vi.waitFor(async () => {
				await clickRepayMax(target);
				expect(inputs(target)[1]!.value).toBe('5000');
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'reads the BOLD balance again when a transaction changes the balances',
		async () => {
			boldBalance = 5000n * WAD;
			const target = await mountPage();
			await switchToRemove(target);
			await vi.waitFor(async () => {
				await clickRepayMax(target);
				expect(inputs(target)[1]!.value).toBe('5000');
			});

			boldBalance = 2000n * WAD;
			const { invalidate } = await import('#lib/utils/reactive/invalidation.js');
			await invalidate(['balances']);

			await vi.waitFor(async () => {
				await clickRepayMax(target);
				expect(inputs(target)[1]!.value).toBe('2000');
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says when added collateral is more than the wallet holds',
		async () => {
			const target = await mountPage();
			fill(target, ['6', '']);

			await vi.waitFor(() => expect(target.textContent).toContain('Insufficient ETH balance'));
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Update Loan had no risk gate: it borrowed up to exactly MCR with a
	// generic alert past 80% LTV, which on wstETH and rETH is already past
	// the at-risk line
	it(
		'asks to acknowledge a borrow into the at-risk zone, and not a repayment',
		async () => {
			const target = await mountPage();
			fill(target, ['', '7000']); // 85% LTV
			await tick();

			expect(target.textContent).toContain('I understand the liquidation risk');
			expect(submitButton(target).disabled).toBe(true);

			// From that same loan, a repayment only lowers the risk
			await switchToRemove(target);
			fill(target, ['', '100']);
			await tick();
			expect(target.textContent).not.toContain('I understand the liquidation risk');
		},
		MOUNT_TEST_TIMEOUT
	);

	// Withdrawing every coin previewed "LTV 0%" and "Low Risk"
	it(
		'calls debt against no collateral critical, with no LTV',
		async () => {
			const target = await mountPage();
			await switchToRemove(target);
			fill(target, ['10', '']);
			await tick();

			expect(previewValue(target, 'LTV')).toBe('—');
			expect(target.querySelector('.after .risk-badge')?.textContent).toContain('Critical');
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Adding collateral or repaying a zombie loan reverts until the debt is
	// back to the minimum; the page said "add collateral / repay" and then
	// disabled the button with no reason
	it(
		'tells a zombie loan to borrow back to the minimum, or close',
		async () => {
			const target = await mountPage(makeTrove({ debt: 1500n * WAD, isZombie: true }));
			fill(target, ['1', '']);
			await tick();

			expect(target.textContent).toContain(
				'Borrow enough to bring the debt back to at least 2,000 BOLD, or close the loan.'
			);
			expect(submitButton(target).disabled).toBe(true);

			fill(target, ['1', '600']);
			await tick();
			expect(target.textContent).not.toContain('Below the minimum debt');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says why a repayment past the minimum debt is refused',
		async () => {
			const target = await mountPage();
			await switchToRemove(target);
			fill(target, ['', '8500']);
			await tick();

			expect(target.textContent).toContain(
				'A loan keeps at least 2,000 BOLD of debt. To repay all of it, close the loan.'
			);
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says only that more collateral than the loan holds cannot be removed',
		async () => {
			const target = await mountPage();
			await switchToRemove(target);
			fill(target, ['11', '']);
			await tick();

			expect(target.textContent).toContain(
				'Cannot remove more collateral than you have deposited.'
			);
			expect(target.textContent).not.toContain('Underwater Position');
		},
		MOUNT_TEST_TIMEOUT
	);
	// In Safety Mode, BorrowerOperations takes borrowing only if it brings
	// the branch back to CCR, and a withdrawal only with a repayment worth as
	// much at the oracle price (:1409). Both went to the simulation.
	describe('below the critical collateral ratio', () => {
		// 1,000 ETH at $2,000 against 1.4M BOLD: 142.8%, under 150%
		const belowCcr: BranchTotals = {
			totalColl: 1000n * WAD,
			totalDebt: 1_400_000n * WAD,
			price: 2000n * WAD,
			ccr: 15n * 10n ** 17n
		};

		it(
			'refuses a withdrawal without a matching repayment, and says how much to repay',
			async () => {
				branchTotals = belowCcr;
				const target = await mountPage();
				await switchToRemove(target);
				fill(target, ['1', '']);
				await vi.waitFor(() =>
					expect(target.textContent).toContain('Branch collateral ratio too low')
				);
				expect(target.textContent).toContain('repay at least 2,000.00 BOLD');
				expect(submitButton(target).disabled).toBe(true);

				fill(target, ['1', '2000']);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'allows the same withdrawal when the branch is above CCR',
			async () => {
				branchTotals = { ...belowCcr, totalDebt: 1_200_000n * WAD };
				const target = await mountPage();
				await switchToRemove(target);
				fill(target, ['1', '']);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'refuses to borrow more, and allows adding collateral alone',
			async () => {
				branchTotals = belowCcr;
				const target = await mountPage();
				fill(target, ['1', '1000']);
				await vi.waitFor(() =>
					expect(target.textContent).toContain('Borrowing more is allowed only')
				);
				expect(submitButton(target).disabled).toBe(true);

				fill(target, ['1', '']);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);
	});
	// The preview showed only the new figures, so a change's effect had to
	// be worked out against the loan card above
	it(
		'shows each figure before and after the change, collateral and debt exactly',
		async () => {
			const target = await mountPage(
				makeTrove({ deposit: 10n * WAD + 1n, debt: 10_000n * WAD + 4_000_000_000_000_000n })
			);
			await switchToRemove(target);
			fill(target, ['1', '2000']);

			await vi.waitFor(() => expect(previewValue(target, 'Collateral')).toBe('9.0000ETH'));
			expect(previewValue(target, 'Collateral', 'before')).toBe('10.0000ETH');
			// Every digit of the result on hover
			const after = (label: string) =>
				[...target.querySelectorAll('.value-update')]
					.find((el) => el.querySelector('.label')?.textContent === label)!
					.querySelector<HTMLElement>('.after .amount')!;
			expect(after('Collateral').title).toBe('9.000000000000000001 ETH');
			expect(previewValue(target, 'Debt', 'before')).toBe('10,000.00BOLD');
			expect(previewValue(target, 'Debt')).toBe('8,000.00BOLD');
			expect(after('Debt').title).toBe('8,000.004 BOLD');
			// 10 ETH at $2,000 against 10,000 BOLD, then 9 ETH against 8,000
			expect(previewValue(target, 'LTV', 'before')).toBe('50.0%');
			expect(previewValue(target, 'LTV')).toBe('44.4%');
			expect(previewValue(target, 'Liquidation Price', 'before')).toBe('$1,100');
			expect(previewValue(target, 'Liquidation Price')).toBe('$978');
			expect(previewValue(target, 'Risk Level', 'before')).not.toBe('');
		},
		MOUNT_TEST_TIMEOUT
	);
});
