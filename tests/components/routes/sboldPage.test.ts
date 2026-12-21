import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

// The flow context what is mounted takes: its `start` is a test's to set, and
// starts nothing otherwise
let flowContext: ReturnType<typeof standInFlowContext<ReturnType<typeof vi.fn>>> =
	standInFlowContext(vi.fn().mockResolvedValue(true));
beforeEach(() => {
	flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
});

/**
 * The sBOLD page says why an amount can't be sent, rather than disabling
 * the button with no reason given.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;
let sbold: Record<string, unknown>;
let previewDeposit: ReturnType<typeof vi.fn>;
let previewRedeem: ReturnType<typeof vi.fn>;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/earn/sbold/+page.svelte')).default;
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

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setAmount(target: HTMLElement, value: string) {
	const input = target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The value next to a position stat's label */
function statValue(target: HTMLElement, label: string) {
	const stat = [...target.querySelectorAll('.stat')].find(
		(el) => el.querySelector('.stat-label')?.textContent?.trim() === label
	);
	return stat?.querySelector('.stat-value')?.textContent?.replace(/\s+/g, ' ').trim();
}

function button(target: HTMLElement, text: string) {
	return [...target.querySelectorAll('button')].find(
		(el) => el.textContent?.trim() === text
	) as HTMLButtonElement;
}

describe('sBOLD page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		// Read figures; a test replaces some before mounting
		sbold = {
			refresh: vi.fn(),
			sboldBalance: 40n * WAD,
			boldValue: 44n * WAD,
			// The vault is open, redeems all of it, and values what a redemption leaves
			closed: false,
			redeemable: 40n * WAD,
			valueAfterRedeem: vi.fn((sboldAmount: bigint) => (44n * (40n * WAD - sboldAmount)) / 40n),
			hasPosition: true,
			positionLoading: false,
			positionUnavailable: false,
			statsLoading: false,
			statsUnavailable: false,
			sboldRate: 1.1,
			apr: 5
		};
		// The vault's rate: 1.1 BOLD a share
		previewDeposit = vi.fn(async (boldAmount: bigint) => ({
			boldAmount,
			sboldAmount: (boldAmount * 10n) / 11n,
			feeAmount: 0n,
			isFeeNegligible: true
		}));

		previewRedeem = vi.fn(async (sboldAmount: bigint) => ({
			sboldAmount,
			boldAmount: (sboldAmount * 11n) / 10n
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
						boldBalance: 100n * WAD
					},
					sbold
				}) satisfies StateMock
		);

		vi.doMock('#lib/state/deployment/deployment.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/state/deployment/deployment.js')>()),
			isSboldEnabled: () => true
		}));
		vi.doMock('#lib/internals/sbold/vault.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/sbold/vault.js')>()),
			previewSboldDeposit: previewDeposit,
			previewSboldRedeem: previewRedeem
		}));

		flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// A confirmed deposit spends BOLD: the page clears the amount. The vault
	// and the position are the sbold state object's (sbold-state.test.ts), the
	// balance the wallet's (tests/unit/state/account/walletBalances.test.ts).
	it(
		'clears the amount once a deposit is confirmed',
		async () => {
			const target = await mountPage();
			setAmount(target, '10');
			await vi.waitFor(() => expect(button(target, 'Deposit BOLD').disabled).toBe(false));
			button(target, 'Deposit BOLD').click();

			const startFlow = vi.mocked(flowContext.start);
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			await landFlow(startFlow.mock.calls[0]);

			await vi.waitFor(() =>
				expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe('')
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says when a deposit is more than the wallet holds',
		async () => {
			const target = await mountPage();
			setAmount(target, '100.01');

			await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
			expect(button(target, 'Deposit BOLD').disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says when a redemption is more than the sBOLD held',
		async () => {
			const target = await mountPage();
			button(target, 'Redeem').click();
			await tick();
			setAmount(target, '41');
			await tick();

			expect(target.textContent).toContain('Insufficient sBOLD balance');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The value was what the vault would pay right now, so a vault that pays
	// nothing out showed a holder 0.00 BOLD and offered the redemption
	it(
		'shows what the sBOLD is worth while the vault pays nothing out, says so, and redeems none',
		async () => {
			Object.assign(sbold, { redeemable: 0n });
			const target = await mountPage();
			await tick();

			expect(statValue(target, 'BOLD Value')).toBe('44.00 BOLD');
			expect(target.textContent).toContain('The vault is not paying out right now');

			button(target, 'Redeem').click();
			await tick();
			setAmount(target, '10');
			await vi.waitFor(() => expect(previewRedeem).toHaveBeenCalled());
			await tick();

			expect(target.textContent).toContain('More than the vault redeems right now');
			expect(button(target, 'Redeem sBOLD').disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A paused vault still took the amount, and the wallet was asked to approve
	// it before the deposit was refused
	it(
		'offers no deposit while the vault takes none, and says so once, for redemptions too',
		async () => {
			Object.assign(sbold, { closed: true, redeemable: 0n });
			const target = await mountPage();
			await tick();

			expect(target.textContent).toContain('The vault takes no deposits or redemptions right now');
			expect(target.textContent).toContain("worth by the vault's own figures");
			expect(target.textContent).not.toContain('The vault is not paying out right now');

			setAmount(target, '10');
			await vi.waitFor(() => expect(target.textContent).toContain('You will receive'));
			expect(button(target, 'Deposit BOLD').disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'redeems no more than the vault pays out right now, and says how much that is',
		async () => {
			Object.assign(sbold, { redeemable: 15n * WAD });
			const target = await mountPage();
			await tick();
			expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
				'redeems at most 15.0000 sBOLD of yours'
			);

			button(target, 'Redeem').click();
			await tick();
			setAmount(target, '16');
			await vi.waitFor(() => expect(previewRedeem).toHaveBeenCalledWith(16n * WAD));
			await tick();
			expect(target.textContent).toContain('More than the vault redeems right now');
			expect(button(target, 'Redeem sBOLD').disabled).toBe(true);

			// Max filled in all that is held, which the form then refused
			button(target, 'Max').click();
			await tick();
			expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe(
				'15'
			);
			await vi.waitFor(() => expect(button(target, 'Redeem sBOLD').disabled).toBe(false));
			expect(target.textContent).not.toContain('More than the vault redeems right now');
		},
		MOUNT_TEST_TIMEOUT
	);

	// 1.99996 read "2.0000", beside a field that refused 2
	it(
		'never shows more sBOLD than is held, or than the vault redeems',
		async () => {
			Object.assign(sbold, {
				sboldBalance: 199_996n * 10n ** 13n,
				redeemable: 149_996n * 10n ** 13n
			});
			const target = await mountPage();
			await tick();

			expect(statValue(target, 'sBOLD Balance')).toBe('1.9999 sBOLD');
			expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
				'redeems at most 1.4999 sBOLD of yours'
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says nothing of a vault that redeems all the sBOLD held',
		async () => {
			const target = await mountPage();
			await tick();

			expect(target.textContent).not.toContain('The vault is not paying out');
			expect(target.textContent).not.toContain('pays out only part');
		},
		MOUNT_TEST_TIMEOUT
	);

	// It was the value less what the redemption pays, worked out on the page
	it(
		'shows the value a redemption leaves as the state object values it',
		async () => {
			(sbold.valueAfterRedeem as ReturnType<typeof vi.fn>).mockReturnValue(7n * WAD);
			const target = await mountPage();
			button(target, 'Redeem').click();
			await tick();
			setAmount(target, '10');

			await vi.waitFor(() =>
				expect(target.textContent).toMatch(/BOLD Value[\s\S]*~\s*7\.00\s*BOLD/)
			);
			expect(sbold.valueAfterRedeem).toHaveBeenCalledWith(10n * WAD);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A failed read used to look like an empty vault: an exchange rate of
	// exactly 1, no APR, and "—" for a holder's sBOLD
	it(
		"says when the vault's figures couldn't be loaded, and retries",
		async () => {
			Object.assign(sbold, { statsUnavailable: true, sboldRate: null, apr: null });
			const target = await mountPage();
			await tick();

			expect(target.textContent).toContain("Couldn't load the vault's figures");
			expect(statValue(target, 'Exchange Rate')).toBe('—');
			expect(statValue(target, 'APR (1d avg)')).toBe('—');
			expect(statValue(target, 'sBOLD Balance')).toContain('40');

			(sbold.refresh as ReturnType<typeof vi.fn>).mockClear();
			button(target, 'Retry').click();
			expect(sbold.refresh).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"says when the position couldn't be loaded, and redeems nothing until it is",
		async () => {
			Object.assign(sbold, {
				positionUnavailable: true,
				hasPosition: false,
				sboldBalance: null,
				boldValue: null,
				redeemable: null,
				valueAfterRedeem: () => null
			});
			const target = await mountPage();
			await tick();

			expect(target.textContent).toContain("Couldn't load your sBOLD position");
			expect(statValue(target, 'sBOLD Balance')).toBe('—');
			expect(statValue(target, 'Exchange Rate')).toContain('1.1');

			button(target, 'Redeem').click();
			await tick();
			setAmount(target, '1');
			await tick();
			expect(button(target, 'Redeem sBOLD').disabled).toBe(true);
			expect(target.textContent).not.toContain('Insufficient sBOLD balance');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The vault takes no minimum out, so the flow holds the figure the form
	// showed and refuses a send that would fall short of it
	describe('what the flow is held to', () => {
		const flowRequest = async () => {
			const startFlow = vi.mocked(flowContext.start);
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			return startFlow.mock.calls[0]![0];
		};

		it(
			'sends the deposit with the sBOLD it previewed',
			async () => {
				const target = await mountPage();
				setAmount(target, '11');
				await vi.waitFor(() => expect(button(target, 'Deposit BOLD').disabled).toBe(false));
				button(target, 'Deposit BOLD').click();

				expect(await flowRequest()).toMatchObject({
					recipeId: 'sboldDeposit',
					boldAmount: 11n * WAD,
					expectedSbold: 10n * WAD
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'sends the redemption with the BOLD it previewed',
			async () => {
				const target = await mountPage();
				button(target, 'Redeem').click();
				await tick();
				setAmount(target, '10');
				await vi.waitFor(() => expect(button(target, 'Redeem sBOLD').disabled).toBe(false));
				button(target, 'Redeem sBOLD').click();

				expect(await flowRequest()).toMatchObject({
					recipeId: 'sboldRedeem',
					sboldAmount: 10n * WAD,
					expectedBold: 11n * WAD
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'holds the deposit until the preview for this amount is in, and without one',
			async () => {
				previewDeposit.mockImplementation(() => new Promise(() => {}));
				const target = await mountPage();
				setAmount(target, '10');
				await vi.waitFor(() => expect(previewDeposit).toHaveBeenCalled());
				expect(button(target, 'Deposit BOLD').disabled).toBe(true);
				cleanup?.();

				previewDeposit.mockRejectedValue(new Error('fetch failed'));
				const failed = await mountPage();
				setAmount(failed, '10');
				await vi.waitFor(() => expect(failed.textContent).toContain('Preview unavailable'));
				expect(button(failed, 'Deposit BOLD').disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		// The last preview stays up while the next loads, for another amount
		it(
			'holds the deposit while the preview on screen is for another amount',
			async () => {
				const target = await mountPage();
				setAmount(target, '10');
				await vi.waitFor(() => expect(button(target, 'Deposit BOLD').disabled).toBe(false));

				previewDeposit.mockImplementation(() => new Promise(() => {}));
				setAmount(target, '12');
				await vi.waitFor(() => expect(previewDeposit).toHaveBeenCalledTimes(2));

				expect(button(target, 'Deposit BOLD').disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	it(
		'says when a deposit preview fails',
		async () => {
			previewDeposit.mockRejectedValue(new Error('fetch failed'));
			const target = await mountPage();
			setAmount(target, '10');

			await vi.waitFor(() => expect(target.textContent).toContain('Preview unavailable'));
		},
		MOUNT_TEST_TIMEOUT
	);
	// The preview said what the deposit or redemption returns, not what the
	// position becomes
	// startFlow builds the steps before the modal opens, so a failure there has
	// no transaction UI to show it; and until it returns a second click would
	// start a second flow
	describe('starting a flow', () => {
		const actions = [
			{
				name: 'deposit',
				label: 'Deposit BOLD',
				prepare: async (target: HTMLElement) => setAmount(target, '10')
			},
			{
				name: 'redeem',
				label: 'Redeem sBOLD',
				prepare: async (target: HTMLElement) => {
					button(target, 'Redeem').click();
					await tick();
					setAmount(target, '10');
				}
			}
		];

		async function start(action: (typeof actions)[number]) {
			const startFlow = vi.mocked(flowContext.start);
			const target = await mountPage();
			await action.prepare(target);
			await vi.waitFor(() => expect(button(target, action.label).disabled).toBe(false));
			return { target, startFlow };
		}

		it.each(actions)(
			'says why the $name could not be prepared, and goes again',
			async (action) => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				vi.mocked(flowContext.start).mockRejectedValueOnce(new Error('allowance read failed'));
				const { target, startFlow } = await start(action);

				button(target, action.label).click();
				await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
				expect(target.textContent).toContain(
					'Could not prepare the transaction: allowance read failed'
				);
				expect(button(target, action.label).disabled).toBe(false);

				button(target, action.label).click();
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(2));
				await vi.waitFor(() => expect(target.textContent).not.toContain('Transaction not started'));
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);

		it.each(actions)(
			'disables the $name button and says Processing while the flow starts',
			async (action) => {
				let release!: (started: boolean) => void;
				vi.mocked(flowContext.start).mockReturnValueOnce(
					new Promise<boolean>((resolve) => (release = resolve))
				);
				const { target } = await start(action);

				button(target, action.label).click();
				await vi.waitFor(() => expect(button(target, 'Processing...')?.disabled).toBe(true));

				release(true);
				await vi.waitFor(() => expect(button(target, action.label)?.disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	describe('before → after', () => {
		function row(target: HTMLElement, label: string, part: 'before' | 'after') {
			const el = [...target.querySelectorAll('.value-update')].find(
				(r) => r.querySelector('.label')?.textContent?.trim() === label
			);
			return el?.querySelector(`.${part}`)?.textContent?.replace(/\s+/g, '');
		}

		it(
			'shows the sBOLD balance and BOLD value a deposit leaves',
			async () => {
				// 11 BOLD in, 0.1 of fee: 9.9 sBOLD at 1.1
				previewDeposit.mockResolvedValue({
					boldAmount: 11n * WAD,
					sboldAmount: 99n * 10n ** 17n,
					feeAmount: 10n ** 17n,
					isFeeNegligible: false
				});
				const target = await mountPage();
				setAmount(target, '11');

				await vi.waitFor(() => expect(row(target, 'sBOLD Balance', 'after')).toBe('~49.9000sBOLD'));
				expect(row(target, 'sBOLD Balance', 'before')).toBe('40.0000sBOLD');
				expect(row(target, 'BOLD Value', 'before')).toBe('44.00BOLD');
				expect(row(target, 'BOLD Value', 'after')).toBe('~54.90BOLD');
				expect(row(target, 'Entry Fee', 'after')).toBe('0.1000BOLD');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'shows what a redemption leaves',
			async () => {
				previewRedeem.mockResolvedValue({ sboldAmount: 10n * WAD, boldAmount: 11n * WAD });
				const target = await mountPage();
				button(target, 'Redeem').click();
				await tick();
				setAmount(target, '10');

				await vi.waitFor(() => expect(row(target, 'sBOLD Balance', 'after')).toBe('30.0000sBOLD'));
				expect(row(target, 'BOLD Value', 'after')).toBe('~33.00BOLD');
				expect(row(target, 'You will receive', 'after')).toBe('11.00BOLD');
			},
			MOUNT_TEST_TIMEOUT
		);

		it.each([
			['Deposit', '~2.9999sBOLD'],
			['Redeem', '0.9999sBOLD']
		])(
			'never shows more sBOLD than is held, before or after: %s',
			async (tab, after) => {
				Object.assign(sbold, { sboldBalance: 199_996n * 10n ** 13n });
				previewDeposit.mockResolvedValue({
					boldAmount: WAD,
					sboldAmount: WAD,
					feeAmount: 0n,
					isFeeNegligible: true
				});
				previewRedeem.mockResolvedValue({ sboldAmount: WAD, boldAmount: WAD });
				const target = await mountPage();
				button(target, tab).click();
				await tick();
				setAmount(target, '1');

				await vi.waitFor(() => expect(row(target, 'sBOLD Balance', 'after')).toBe(after));
				expect(row(target, 'sBOLD Balance', 'before')).toBe('1.9999sBOLD');
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
