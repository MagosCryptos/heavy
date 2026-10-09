import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import InitiativeRow from '#lib/components/governance/InitiativeRow.svelte';
import type { Initiative } from '#lib/types/index.js';

const initiative: Initiative = {
	address: '0x1111111111111111111111111111111111111111',
	name: 'Test Initiative',
	registered: true,
	isBribeInitiative: false
};

describe('InitiativeRow', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	function mountRow(props: Partial<Parameters<typeof mount>[1]['props'] & object> = {}) {
		return mount(InitiativeRow, {
			target: document.body,
			props: {
				initiative,
				userVote: null,
				userAllocationPercent: 0,
				onVoteChange: vi.fn(),
				status: 'claimable',
				...props
			}
		});
	}

	it('reports the numeric slider value through onVoteChange', () => {
		const onVoteChange = vi.fn();
		const component = mountRow({ userVote: 'for', userAllocationPercent: 10, onVoteChange });
		flushSync();

		const slider = document.querySelector<HTMLInputElement>('input[type="range"]');
		expect(slider).not.toBeNull();

		slider!.value = '40';
		slider!.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();

		expect(onVoteChange).toHaveBeenCalledWith('for', 40);
		unmount(component);
	});

	it('toggles a vote off when the active vote button is pressed again', () => {
		const onVoteChange = vi.fn();
		const component = mountRow({ userVote: 'for', userAllocationPercent: 25, onVoteChange });
		flushSync();

		const forButton = Array.from(document.querySelectorAll('button')).find(
			(b) => b.textContent?.trim() === 'For'
		);
		expect(forButton).toBeDefined();
		forButton!.click();
		flushSync();

		expect(onVoteChange).toHaveBeenCalledWith(null, 0);
		unmount(component);
	});

	it('starts a vote with the default allocation when none is set', () => {
		const onVoteChange = vi.fn();
		const component = mountRow({ onVoteChange });
		flushSync();

		const forButton = Array.from(document.querySelectorAll('button')).find(
			(b) => b.textContent?.trim() === 'For'
		);
		forButton!.click();
		flushSync();

		expect(onVoteChange).toHaveBeenCalledWith('for', 10);
		unmount(component);
	});

	it('forDisabled disables only the For button, leaving Against and the slider enabled', () => {
		const component = mountRow({
			userVote: 'against',
			userAllocationPercent: 20,
			forDisabled: true
		});
		flushSync();

		const buttons = Array.from(document.querySelectorAll('button'));
		const forButton = buttons.find((b) => b.textContent?.trim() === 'For');
		const againstButton = buttons.find((b) => b.textContent?.trim() === 'Against');
		const slider = document.querySelector<HTMLInputElement>('input[type="range"]');

		expect(forButton?.disabled).toBe(true);
		expect(againstButton?.disabled).toBe(false);
		expect(slider?.disabled).toBe(false);
		unmount(component);
	});

	it('renders a cutoff note without disabling the slider when cutoffError is set', () => {
		const component = mountRow({ userVote: 'for', userAllocationPercent: 30, cutoffError: true });
		flushSync();

		expect(document.body.textContent).toContain("Upvotes can't be increased during cutoff");
		const slider = document.querySelector<HTMLInputElement>('input[type="range"]');
		expect(slider?.disabled).toBe(false);
		unmount(component);
	});
});
