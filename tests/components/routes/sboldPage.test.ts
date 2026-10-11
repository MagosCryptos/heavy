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
			previewSboldRedeem: vi.fn().mockResolvedValue({ boldAmount: 0n })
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
});
