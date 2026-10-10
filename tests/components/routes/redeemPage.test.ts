import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The redeem page's "Nothing to Redeem" notice. It blamed "loans below the
 * redemption threshold"; the cause is branch-level: CollateralRegistry only
 * redeems from branches that aren't shut down and whose TCR is above the
 * shutdown threshold.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/redeem/+page.svelte')).default;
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

function setAmount(target: HTMLElement, value: string) {
	const input = target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('redeem page', () => {
	beforeEach(() => {
		vi.resetModules();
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
			shutdown: { branchesInShutdown: [], branchNamesInShutdown: '' }
		}));
		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow: vi.fn().mockResolvedValue(true), isOpen: false, flow: null },
			simulateRedemption: vi.fn().mockResolvedValue({
				truncatedBold: 0n,
				feePct: 5n * 10n ** 15n,
				collRedeemed: [0n, 0n, 0n]
			})
		}));
		vi.doMock('#lib/web3/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/web3/index.js')>()),
			readBoldBalance: vi.fn().mockResolvedValue(1000n * WAD)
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
});
