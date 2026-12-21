import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import InitiativeRow from '#lib/components/governance/InitiativeRow.svelte';
import type { Initiative } from '#lib/types/index.js';

const initiative: Initiative = {
	address: '0x1111111111111111111111111111111111111111',
	name: 'Test Initiative',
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
				inactiveLabel: null,
				...props
			}
		});
	}

	// The names come from a file, by address: a wrong one sent votes to
	// another initiative, with nothing on the page to tell, and two the file
	// doesn't name read the same
	it('says which contract the initiative is, linked to the explorer', () => {
		const component = mountRow();
		flushSync();

		const link = document.querySelector<HTMLAnchorElement>('.initiative-header a.address-link');
		expect(link?.textContent).toBe('0x1111…1111');
		expect(link?.title).toBe(initiative.address);
		expect(link?.href).toBe(`https://etherscan.io/address/${initiative.address}`);
		unmount(component);
	});

	it('links the name to the initiative’s own page, where it has one', () => {
		const component = mountRow({ initiative: { ...initiative, url: 'https://example.com/' } });
		flushSync();

		const link = document.querySelector<HTMLAnchorElement>('.initiative-name a');
		expect([link?.textContent, link?.href, link?.rel]).toEqual([
			'Test Initiative',
			'https://example.com/',
			'noopener noreferrer'
		]);
		unmount(component);

		const without = mountRow();
		flushSync();
		expect(document.querySelector('.initiative-name')?.textContent).toBe('Test Initiative');
		expect(document.querySelector('.initiative-name a')).toBeNull();
		unmount(without);
	});

	// A token's own symbol() can claim to be any token; the address says which
	it('names a bribe token by its address as well as its symbol', () => {
		const token = '0x00000000000000000000000000000000000000aa' as const;
		const component = mountRow({
			initiative: { ...initiative, isBribeInitiative: true, bribeToken: token },
			bribe: {
				address: initiative.address,
				boldAmount: 0n,
				tokenAmount: 25n * 10n ** 18n,
				tokenAddress: token,
				tokenSymbol: 'USDC'
			}
		});
		flushSync();

		const link = document.querySelector<HTMLAnchorElement>('.bribe-info a.address-link');
		expect(document.querySelector('.bribe-info')?.textContent).toContain('USDC');
		expect(link?.href).toBe(`https://etherscan.io/address/${token}`);
		expect(link?.textContent).toBe('0x0000…00aa');
		unmount(component);
	});

	// Most have none this epoch, and read "Bribes:" with nothing after it
	it('says nothing of bribes where there are none', () => {
		const component = mountRow({
			initiative: { ...initiative, isBribeInitiative: true },
			bribe: {
				address: initiative.address,
				boldAmount: 0n,
				tokenAmount: 0n,
				tokenSymbol: 'CRV',
				tokenDecimals: 18
			}
		});
		flushSync();

		expect(document.body.textContent).not.toContain('Bribes');
		unmount(component);
	});

	// They were floats, which lose the wei and the every-digit hover
	it('shows the bribes exactly, every digit on hover', () => {
		const component = mountRow({
			initiative: { ...initiative, isBribeInitiative: true },
			bribe: {
				address: initiative.address,
				boldAmount: 1500n * 10n ** 18n + 9n,
				tokenAmount: 10n ** 18n / 8n,
				tokenSymbol: 'USDC'
			}
		});
		flushSync();

		const hovers = [...document.querySelectorAll('.bribe-info .amount')].map((el) =>
			el.getAttribute('title')
		);
		expect(hovers).toEqual(['1,500.000000000000000009 BOLD', '0.125']);
		unmount(component);
	});

	// Read as 18 decimals, a bribe of 1,000 USDC was "<0.01"
	it('shows a token bribe in the token’s own decimals', () => {
		const component = mountRow({
			initiative: { ...initiative, isBribeInitiative: true },
			bribe: {
				address: initiative.address,
				boldAmount: 0n,
				tokenAmount: 1_000_000_000n,
				tokenSymbol: 'USDC',
				tokenDecimals: 6
			}
		});
		flushSync();

		const amount = document.querySelector('.bribe-info .amount');
		expect(amount?.textContent?.trim()).toBe('1,000.00');
		unmount(component);
	});

	it('still shows a token bribe the token says nothing of, and no figure for it', () => {
		const token = '0x00000000000000000000000000000000000000aa' as const;
		const component = mountRow({
			initiative: { ...initiative, isBribeInitiative: true, bribeToken: token },
			bribe: {
				address: initiative.address,
				boldAmount: 0n,
				tokenAmount: 25n * 10n ** 18n,
				tokenAddress: token,
				tokenDecimals: null
			}
		});
		flushSync();

		expect(document.querySelector('.bribe-info')?.textContent).toContain('Unknown token');
		expect(document.querySelector('.bribe-info .amount')?.textContent?.trim()).toBe('—');
		unmount(component);
	});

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

	// A vote on a dead initiative reverts, so the row says why and offers none
	it('says why an initiative takes no votes, and locks both buttons', () => {
		const component = mountRow({ inactiveLabel: 'Disabled' });
		flushSync();

		const buttons = Array.from(document.querySelectorAll('button'));
		const forButton = buttons.find((b) => b.textContent?.trim() === 'For');
		const againstButton = buttons.find((b) => b.textContent?.trim() === 'Against');

		expect(document.querySelector('.initiative-status')?.textContent).toBe('Disabled');
		expect(forButton?.disabled).toBe(true);
		expect(againstButton?.disabled).toBe(true);
		unmount(component);
	});

	// The press that clears a vote has to stay possible, or the votes on a dead initiative are stuck
	it('leaves the pressed vote on a dead initiative clearable, and the slider locked', () => {
		const component = mountRow({
			inactiveLabel: 'Disabled',
			userVote: 'for',
			userAllocationPercent: 20
		});
		flushSync();

		const buttons = Array.from(document.querySelectorAll('button'));
		const forButton = buttons.find((b) => b.textContent?.trim() === 'For');
		const againstButton = buttons.find((b) => b.textContent?.trim() === 'Against');
		const slider = document.querySelector<HTMLInputElement>('input[type="range"]');

		expect(forButton?.disabled).toBe(false);
		expect(againstButton?.disabled).toBe(true);
		expect(slider?.disabled).toBe(true);
		unmount(component);
	});

	it('shows no status on an initiative that takes votes', () => {
		const component = mountRow({ inactiveLabel: null });
		flushSync();

		expect(document.querySelector('.initiative-status')).toBeNull();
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

	// For and Against were told apart by green and red alone
	it('labels the for and against totals in text', () => {
		const component = mountRow({
			voteTotals: {
				address: initiative.address,
				voteLQTY: 1500n * 10n ** 18n,
				voteOffset: 0n,
				vetoLQTY: 300n * 10n ** 18n,
				vetoOffset: 0n
			}
		});
		flushSync();

		const totals = [...document.querySelectorAll('.vote-totals > span')].map((el) =>
			el.textContent?.replace(/\s+/g, ' ').trim()
		);
		expect(totals).toEqual(['For 1,500 LQTY', 'Against 300 LQTY']);
		expect(document.querySelector('.vote-bar')?.getAttribute('aria-hidden')).toBe('true');
		unmount(component);
	});

	// "For 0 LQTY" is a figure, and the page had none
	it('says no figure for votes that are unread', () => {
		const component = mountRow({ voteTotals: undefined });
		flushSync();

		const totals = [...document.querySelectorAll('.vote-totals > span')].map((el) =>
			el.textContent?.replace(/\s+/g, ' ').trim()
		);
		expect(totals).toEqual(['For —', 'Against —']);
		unmount(component);
	});

	it('names the allocation slider after the vote and the initiative', () => {
		const component = mountRow({ userVote: 'against', userAllocationPercent: 40 });
		flushSync();

		const slider = document.querySelector('input[type="range"]');
		expect(slider?.getAttribute('aria-label')).toBe('Share of your votes against Test Initiative');
		expect(slider?.getAttribute('aria-valuetext')).toBe('40%');
		unmount(component);
	});

	it('says which vote is pressed', () => {
		const component = mountRow({ userVote: 'for', userAllocationPercent: 20 });
		flushSync();

		const pressed = [...document.querySelectorAll('.vote-buttons button')].map((b) => [
			b.textContent?.trim(),
			b.getAttribute('aria-pressed')
		]);
		expect(pressed).toEqual([
			['For', 'true'],
			['Against', 'false']
		]);
		unmount(component);
	});
});
