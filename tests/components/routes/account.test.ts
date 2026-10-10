import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The account page's token balances. A failed read showed as a zero balance.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;
let getCollateralSurplus: ReturnType<typeof vi.fn<(branchId: number) => Promise<bigint>>>;
let startFlow: ReturnType<typeof vi.fn<() => Promise<boolean>>>;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/account/+page.svelte')).default;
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

function balanceRows(target: HTMLElement) {
	return Object.fromEntries(
		[...target.querySelectorAll('.balance-item')].map((row) => [
			row.querySelector('.token-symbol')?.textContent?.trim(),
			row.textContent?.replace(/\s+/g, ' ').trim()
		])
	);
}

describe('account page balances', () => {
	beforeEach(() => {
		vi.resetModules();
		getCollateralSurplus = vi.fn<(branchId: number) => Promise<bigint>>().mockResolvedValue(0n);
		startFlow = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);

		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				shortAddress: '0x1111…1111',
				connect: vi.fn(),
				onContextChange: () => () => {}
			}
		}));

		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			getCollateralSurplus: (branchId: number) => getCollateralSurplus(branchId),
			txContext: { startFlow: () => startFlow() }
		}));

		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>()),
			getBalance: vi.fn().mockResolvedValue({ value: 2n * WAD }),
			readContracts: vi.fn().mockResolvedValue([
				{ status: 'success', result: 3n * WAD },
				{ status: 'failure', error: new Error('429 Too Many Requests') },
				{ status: 'success', result: 1500n * WAD },
				{ status: 'success', result: 0n }
			])
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'shows a balance it couldn’t read as "—", not 0',
		async () => {
			const target = await mountPage();
			await vi.waitFor(() => expect(Object.keys(balanceRows(target))).toHaveLength(5));

			const rows = balanceRows(target);
			expect(rows.rETH).toMatch(/—$/);
			expect(rows.rETH).not.toMatch(/\d/);
			expect(rows.wstETH).toContain('3');
			expect(rows.LQTY).toMatch(/0(\.0+)? LQTY$/);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A claim whose preparation failed only went to the console
	it(
		'says why a surplus claim didn’t start',
		async () => {
			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 1 ? WAD / 2n : 0n
			);
			startFlow.mockRejectedValue(new Error('RPC unavailable'));
			const target = await mountPage();

			const claim = await vi.waitFor(() => {
				const button = [...target.querySelectorAll('button')].find(
					(b) => b.textContent?.trim() === 'Claim'
				);
				expect(button).toBeTruthy();
				return button!;
			});
			claim.click();

			await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
			expect(target.textContent).toContain('Could not prepare the transaction: RPC unavailable');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A failed read hid the section, so claimable collateral just wasn't shown
	it(
		'says when claimable collateral couldn’t be loaded, and retries',
		async () => {
			getCollateralSurplus.mockRejectedValue(new Error('429 Too Many Requests'));
			const target = await mountPage();

			await vi.waitFor(() =>
				expect(target.textContent).toContain("Couldn't load claimable collateral")
			);

			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 0 ? WAD : 0n
			);
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			await vi.waitFor(() => expect(target.querySelector('.surplus-item')).toBeTruthy());
			expect(target.textContent).not.toContain("Couldn't load claimable collateral");
		},
		MOUNT_TEST_TIMEOUT
	);
});
