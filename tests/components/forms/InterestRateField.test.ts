import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import InterestRateField from '#lib/components/forms/InterestRateField.svelte';

// Mutable stats-store mock so tests can control the risk/avg/readout inputs.
const { statsMock } = vi.hoisted(() => ({
	statsMock: {
		fetchStats: vi.fn(),
		getDebtInFront: vi.fn(),
		getAverageInterestRate: vi.fn(),
		getRateChartData: vi.fn(),
		// The field decides whether to fetch from these rather than from a
		// local "already tried" flag, so they have to be present on the mock.
		loading: false,
		lastUpdated: null as Date | null,
		error: null as Error | null
	}
}));
vi.mock('#lib/stores/index.js', () => ({ protocolStats: statsMock }));

const WAD = 10n ** 18n;

describe('InterestRateField', () => {
	beforeEach(() => {
		statsMock.fetchStats.mockReset();
		statsMock.getDebtInFront.mockReset().mockReturnValue(null);
		statsMock.getAverageInterestRate.mockReset().mockReturnValue(null);
		statsMock.getRateChartData.mockReset().mockReturnValue([]);
		statsMock.loading = false;
		statsMock.lastUpdated = null;
		statsMock.error = null;
	});

	it('renders with label', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: {
				value: '5.5',
				mode: 'manual'
			}
		});

		const label = target.querySelector('.label');
		expect(label?.textContent).toBe('Interest Rate');

		unmount(component);
	});

	it('renders mode toggle buttons', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: {
				value: '5.5',
				mode: 'manual'
			}
		});

		const buttons = target.querySelectorAll('.mode-button');
		expect(buttons.length).toBe(2);
		expect(buttons[0].textContent).toBe('Manual');
		expect(buttons[1].textContent).toBe('Delegate');

		unmount(component);
	});

	it('says which mode is on', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'delegate', branchId: 0 }
		});

		const pressed = [...target.querySelectorAll('.mode-button')].map((b) => [
			b.textContent?.trim(),
			b.getAttribute('aria-pressed')
		]);
		expect(pressed).toEqual([
			['Manual', 'false'],
			['Delegate', 'true']
		]);

		unmount(component);
	});

	it('marks manual mode as active', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: {
				value: '5.5',
				mode: 'manual'
			}
		});

		const buttons = target.querySelectorAll('.mode-button');
		expect(buttons[0].classList.contains('active')).toBe(true);
		expect(buttons[1].classList.contains('active')).toBe(false);

		unmount(component);
	});

	it('marks delegate mode as active', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: {
				value: '5.5',
				mode: 'delegate'
			}
		});

		const buttons = target.querySelectorAll('.mode-button');
		expect(buttons[0].classList.contains('active')).toBe(false);
		expect(buttons[1].classList.contains('active')).toBe(true);

		unmount(component);
	});

	it('renders input in manual mode', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: {
				value: '5.5',
				mode: 'manual'
			}
		});

		const input = target.querySelector('input');
		expect(input).toBeTruthy();
		expect(input?.value).toBe('5.5');

		unmount(component);
	});

	it('hides input in delegate mode', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: {
				value: '5.5',
				mode: 'delegate'
			}
		});

		const input = target.querySelector('input');
		expect(input).toBeFalsy();

		const delegateInfo = target.querySelector('.delegate-info');
		expect(delegateInfo).toBeTruthy();

		unmount(component);
	});

	it('renders percentage suffix in manual mode', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: {
				value: '5.5',
				mode: 'manual'
			}
		});

		const suffix = target.querySelector('.suffix');
		expect(suffix?.textContent).toBe('%');

		unmount(component);
	});

	it('does not touch the stats store without a branchId (existing mounts unaffected)', () => {
		const target = document.createElement('div');
		const component = mount(InterestRateField, { target, props: { value: '5.5', mode: 'manual' } });
		expect(statsMock.getDebtInFront).not.toHaveBeenCalled();
		expect(statsMock.getAverageInterestRate).not.toHaveBeenCalled();
		expect(target.querySelector('.risk-badge')).toBeFalsy();
		unmount(component);
	});

	it('shows the redemption-risk pill and readouts when branch data is available', () => {
		// 100 in front of 1000 total => 10% => medium redemption risk.
		statsMock.getDebtInFront.mockReturnValue({
			debtInFront: 100n * WAD,
			branchTotalDebt: 1000n * WAD
		});
		statsMock.getAverageInterestRate.mockReturnValue(6.2);

		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'manual', branchId: 0, debt: 10000n * WAD }
		});

		expect(target.querySelector('.risk-badge.medium')?.textContent?.trim()).toBe(
			'Medium redemption risk'
		);
		expect(target.textContent).toContain('Redeemable before you');
		expect(target.textContent).toContain('BOLD / year');
		expect(target.querySelector('.avg-button')?.textContent).toContain('6.2%');

		unmount(component);
	});

	it('renders the distribution slider in manual mode when a branch is provided', () => {
		statsMock.getRateChartData.mockReturnValue([
			{ rate: 5, debt: 100n * WAD },
			{ rate: 7, debt: 200n * WAD }
		]);

		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'manual', branchId: 0 }
		});

		const slider = target.querySelector('[role="slider"]');
		expect(slider).toBeTruthy();
		expect(slider?.getAttribute('aria-valuenow')).toBe('5.5');
		expect(target.querySelectorAll('svg .bar').length).toBe(2);

		unmount(component);
	});

	it('avg button applies the average rate and fires onchange', () => {
		statsMock.getAverageInterestRate.mockReturnValue(6.2);
		const onchange = vi.fn();

		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'manual', branchId: 0, onchange }
		});

		const avgBtn = target.querySelector('.avg-button') as HTMLButtonElement;
		avgBtn.click();
		flushSync();

		expect(onchange).toHaveBeenCalledWith('6.2');
		const input = target.querySelector('input');
		expect(input?.value).toBe('6.2');

		unmount(component);
	});

	it('hides the pill/avg and falls back to the hint when brackets and debt are unavailable', () => {
		statsMock.getDebtInFront.mockReturnValue(null);
		statsMock.getAverageInterestRate.mockReturnValue(null);

		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'manual', branchId: 0 }
		});
		flushSync();

		expect(target.querySelector('.risk-badge')).toBeFalsy();
		expect(target.querySelector('.avg-button')).toBeFalsy();
		// No debt + no brackets => no readouts => static hint shows.
		expect(target.querySelector('.hint')).toBeTruthy();
		// Triggered a single stats fetch to try to populate the brackets.
		expect(statsMock.fetchStats).toHaveBeenCalledTimes(1);

		unmount(component);
	});

	it('does not refetch while a stats fetch is already in flight', () => {
		statsMock.getDebtInFront.mockReturnValue(null);
		statsMock.loading = true;

		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'manual', branchId: 0 }
		});
		flushSync();

		expect(statsMock.fetchStats).not.toHaveBeenCalled();

		unmount(component);
	});

	it('does not refetch when a previous fetch already succeeded', () => {
		// Brackets genuinely empty for this branch, but the store has loaded —
		// there is nothing to gain from asking again.
		statsMock.getDebtInFront.mockReturnValue(null);
		statsMock.lastUpdated = new Date();

		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'manual', branchId: 0 }
		});
		flushSync();

		expect(statsMock.fetchStats).not.toHaveBeenCalled();

		unmount(component);
	});

	it('surfaces a failed stats fetch and retries on demand instead of latching', () => {
		// A previous fetch failed. The old code had already latched its local
		// "tried" flag, so the readouts stayed silently absent for the life of the
		// page — nothing shown, and no way back.
		statsMock.getDebtInFront.mockReturnValue(null);
		statsMock.error = new Error('Subgraph error: request failed');

		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'manual', branchId: 0 }
		});
		flushSync();

		// Does not hammer the failing endpoint on mount...
		expect(statsMock.fetchStats).not.toHaveBeenCalled();
		// ...but says so, rather than degrading silently.
		const error = target.querySelector('.stats-error');
		expect(error).toBeTruthy();
		expect(error?.textContent).toContain("couldn't be loaded");

		const retry = target.querySelector('.retry-button') as HTMLButtonElement;
		expect(retry).toBeTruthy();
		retry.click();
		flushSync();

		expect(statsMock.fetchStats).toHaveBeenCalledTimes(1);

		unmount(component);
	});

	it('shows no stats error while the brackets are usable', () => {
		statsMock.getDebtInFront.mockReturnValue({
			debtInFront: 100n * WAD,
			branchTotalDebt: 1000n * WAD
		});
		// A background refresh failed, but the readouts still have what they need.
		statsMock.error = new Error('Subgraph error: request failed');

		const target = document.createElement('div');
		const component = mount(InterestRateField, {
			target,
			props: { value: '5.5', mode: 'manual', branchId: 0 }
		});
		flushSync();

		expect(target.querySelector('.stats-error')).toBeFalsy();

		unmount(component);
	});
});
