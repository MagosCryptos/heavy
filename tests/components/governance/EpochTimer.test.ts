import { describe, it, expect, afterEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import EpochTimer from '../../../src/lib/components/governance/EpochTimer.svelte';

/**
 * The epoch timer's period label. It showed the period from the last fetch,
 * so a page left open across day 6 said "Voting Period" through the cutoff.
 */

describe('EpochTimer', () => {
	afterEach(() => {
		vi.useRealTimers();
		document.body.innerHTML = '';
	});

	it('turns to "Voting Cutoff" when the clock crosses day 6', () => {
		vi.useFakeTimers();
		const now = Math.floor(Date.now() / 1000);
		// 10 s before the cutoff
		const epochStart = BigInt(now) - 518_400n + 10n;
		const target = document.createElement('div');
		document.body.appendChild(target);
		const component = mount(EpochTimer, {
			target,
			props: {
				governanceState: {
					epoch: 5n,
					epochStart,
					epochEnd: epochStart + 604_800n,
					countedVoteLQTY: 0n,
					countedVoteOffset: 0n
				}
			}
		});
		flushSync();
		const label = () => target.querySelector('.timer-label')?.textContent;
		expect(label()).toBe('Voting Period');

		vi.advanceTimersByTime(11_000);
		flushSync();

		expect(label()).toBe('Voting Cutoff');
		expect(target.querySelector('.timer-value')?.classList.contains('cutoff')).toBe(true);
		unmount(component);
	});
});
