import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The account page's token balances. A failed read showed as a zero balance.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;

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
			getCollateralSurplus: vi.fn().mockResolvedValue(0n)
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
});
