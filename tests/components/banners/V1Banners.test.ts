import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';

/**
 * What the connected account still holds in Liquity V1: an LQTY stake, and
 * LQTY its Stability Pool deposit earned. Heavy didn't say (upstream shows
 * both as banners).
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const OTHER = '0x2222222222222222222222222222222222222222' as const;
const WAD = 10n ** 18n;

let wallet: ReturnType<typeof createReactiveWallet>;
let readV1Stake: ReturnType<typeof vi.fn<(account: string) => Promise<bigint>>>;
let readV1StabilityPoolLqtyGain: ReturnType<typeof vi.fn<(account: string) => Promise<bigint>>>;
let cleanup: (() => void) | null = null;

async function mountBanner(name: 'V1StakingBanner' | 'V1StabilityPoolBanner') {
	const { mount, unmount, flushSync } = await import('svelte');
	const Banner = (await import(`../../../src/lib/components/banners/${name}.svelte`)).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Banner, { target });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return { target, flushSync };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
	vi.resetModules();
	const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
	wallet = createReactiveWallet(ACCOUNT);
	readV1Stake = vi.fn<(account: string) => Promise<bigint>>().mockResolvedValue(0n);
	readV1StabilityPoolLqtyGain = vi.fn<(account: string) => Promise<bigint>>().mockResolvedValue(0n);
	vi.doMock('#lib/stores/index.js', () => ({ wallet }));
	vi.doMock('#lib/internals/legacy/v1.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/internals/legacy/v1.js')>()),
		readV1Stake: (account: string) => readV1Stake(account),
		readV1StabilityPoolLqtyGain: (account: string) => readV1StabilityPoolLqtyGain(account)
	}));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('V1StakingBanner', () => {
	it('says how much LQTY the account has staked in V1, linking the docs', async () => {
		readV1Stake.mockResolvedValue(1234n * WAD + WAD / 2n);
		const { target } = await mountBanner('V1StakingBanner');

		await vi.waitFor(() => expect(target.querySelector('.info-banner')).toBeTruthy());
		expect(readV1Stake).toHaveBeenCalledWith(ACCOUNT);
		expect(target.querySelector('.message')?.textContent?.trim()).toBe(
			'You have 1,234.50 LQTY staked in Liquity V1.'
		);
		expect(target.querySelector('.link-label-mobile')?.textContent).toBe(
			'1,234.50 LQTY in V1: migrate to V2'
		);
		expect(target.querySelector('a.link')?.getAttribute('href')).toBe(
			'https://docs.liquity.org/v2-faq/lqty-staking'
		);
	});

	it('stays hidden without a stake or a wallet', async () => {
		const { target, flushSync } = await mountBanner('V1StakingBanner');
		await settle();
		expect(target.querySelector('.info-banner')).toBeNull();

		readV1Stake.mockResolvedValue(WAD);
		wallet.address = undefined;
		flushSync();
		await settle();
		expect(target.querySelector('.info-banner')).toBeNull();
	});

	it("reads the new account's stake on a switch", async () => {
		readV1Stake.mockImplementation(async (account) => (account === OTHER ? WAD : 0n));
		const { target, flushSync } = await mountBanner('V1StakingBanner');
		await settle();
		expect(target.querySelector('.info-banner')).toBeNull();

		wallet.address = OTHER;
		flushSync();
		await vi.waitFor(() => expect(target.querySelector('.info-banner')).toBeTruthy());
	});
});

describe('V1StabilityPoolBanner', () => {
	it('says how much LQTY the V1 Stability Pool deposit earned, above 1,000', async () => {
		readV1StabilityPoolLqtyGain.mockResolvedValue(2500n * WAD + WAD / 3n);
		const { target } = await mountBanner('V1StabilityPoolBanner');

		await vi.waitFor(() => expect(target.querySelector('.info-banner')).toBeTruthy());
		expect(readV1StabilityPoolLqtyGain).toHaveBeenCalledWith(ACCOUNT);
		expect(target.querySelector('.message')?.textContent?.trim()).toBe(
			'You have 2,500 unclaimed LQTY in the Liquity V1 Stability Pool.'
		);
		expect(target.querySelector('.link-label-mobile')?.textContent).toBe(
			'2,500 LQTY unclaimed in V1: claim and stake'
		);
	});

	it('stays hidden at 1,000 LQTY or less', async () => {
		readV1StabilityPoolLqtyGain.mockResolvedValue(1000n * WAD);
		const { target } = await mountBanner('V1StabilityPoolBanner');
		await settle();

		expect(readV1StabilityPoolLqtyGain).toHaveBeenCalled();
		expect(target.querySelector('.info-banner')).toBeNull();
	});
});
