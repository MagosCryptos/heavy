import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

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

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Page, { target, props: {} });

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
			fetchAll: vi.fn(),
			sboldBalance: 40n * WAD,
			boldValue: 44n * WAD,
			hasPosition: true,
			positionLoading: false,
			positionUnavailable: false,
			statsLoading: false,
			statsUnavailable: false,
			sboldRate: 1.1,
			apr: 5
		};
		previewDeposit = vi.fn().mockResolvedValue({
			sboldAmount: 0n,
			feeAmount: 0n,
			isFeeNegligible: true
		});

		previewRedeem = vi.fn().mockResolvedValue({ boldAmount: 0n });

		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				chainId: 1,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			sbold
		}));

		vi.doMock('#lib/sbold/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/sbold/index.js')>()),
			isSboldEnabled: () => true,
			previewSboldDeposit: previewDeposit,
			previewSboldRedeem: previewRedeem
		}));

		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow: vi.fn().mockResolvedValue(true), isOpen: false, flow: null }
		}));

		vi.doMock('#lib/web3/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/web3/index.js')>()),
			readBoldBalance: vi.fn().mockResolvedValue(100n * WAD)
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// A confirmed deposit spends BOLD and changes the vault and the position
	it(
		'clears the amount and reads the BOLD balance and the vault again once a deposit is confirmed',
		async () => {
			const target = await mountPage();
			setAmount(target, '10');
			await vi.waitFor(() => expect(button(target, 'Deposit BOLD').disabled).toBe(false));
			button(target, 'Deposit BOLD').click();

			const { txContext } = await import('#lib/transactions/index.js');
			const startFlow = vi.mocked(txContext.startFlow);
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			const web3 = await import('#lib/web3/index.js');
			const reads = vi.mocked(web3.readBoldBalance).mock.calls.length;
			(sbold.fetchAll as ReturnType<typeof vi.fn>).mockClear();
			startFlow.mock.calls[0]![2]!.onSuccess!();

			await vi.waitFor(() =>
				expect(vi.mocked(web3.readBoldBalance).mock.calls.length).toBe(reads + 1)
			);
			expect(sbold.fetchAll).toHaveBeenCalledTimes(1);
			expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe('');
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
			expect(statValue(target, 'Current APR')).toBe('—');
			expect(statValue(target, 'sBOLD Balance')).toContain('40');

			(sbold.fetchAll as ReturnType<typeof vi.fn>).mockClear();
			button(target, 'Retry').click();
			expect(sbold.fetchAll).toHaveBeenCalledTimes(1);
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
				boldValue: null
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
	});
});
