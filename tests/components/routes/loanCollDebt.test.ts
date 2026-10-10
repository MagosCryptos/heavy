import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FormattedTrove } from '#lib/graphql/index.js';
import type { LoanView } from '#lib/utils/loanView.js';

/**
 * The Update Loan tab previews the position a collateral or debt change
 * leaves, and holds back a change the protocol would refuse.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

// 10 ETH against 10,000 BOLD at $2,000: 200%
function makeTrove(overrides: Partial<FormattedTrove> = {}): FormattedTrove {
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
		collateralRatio: null,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: false,
		lastInterestRateAdjTime: 0n,
		...overrides
	};
}

function makeLoan(trove: FormattedTrove): LoanView {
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
let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole form tree.
const MOUNT_TEST_TIMEOUT = 30_000;

// The fee prediction waits for typing to pause (300 ms)
const FEE_WAIT = { timeout: 2000 };

async function mountPage(trove = makeTrove()) {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/loan/colldebt/+page.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Page, {
		target,
		props: {},
		context: new Map([['loan', { trove, loan: makeLoan(trove) }]])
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

function previewValue(target: HTMLElement, label: string) {
	const item = [...target.querySelectorAll('.preview-item')].find(
		(el) => el.querySelector('.preview-label')?.textContent?.trim() === label
	);
	if (!item) throw new Error(`no preview tile labelled ${label}`);
	return item.querySelector('.preview-value')?.textContent?.replace(/\s+/g, '');
}

function submitButton(target: HTMLElement) {
	return target.querySelector('button[type="submit"]') as HTMLButtonElement;
}

describe('loan update tab', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);
		mockPredictFee = vi.fn().mockResolvedValue(0n);

		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				isSafe: false,
				chainId: 1,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			prices: { getPrice: () => 2000 },
			troves: { fetchLiveData: vi.fn() }
		}));

		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow: mockStartFlow, isOpen: false, flow: null },
			predictAdjustTroveUpfrontFee: mockPredictFee,
			getAdjustTroveFlowDefinition: vi.fn(() => ({
				title: 'Adjust',
				getSteps: vi.fn(),
				getSuccessMessage: () => 'ok'
			}))
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// The debt grows by the fee too, and the protocol checks the collateral
	// ratio against the debt with it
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
			expect(previewValue(target, 'New Debt')).toBe('11,100.00BOLD');
			expect(previewValue(target, 'New LTV')).toBe('55.5%');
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
			expect(submitButton(target).disabled).toBe(false);
		},
		MOUNT_TEST_TIMEOUT
	);
});
