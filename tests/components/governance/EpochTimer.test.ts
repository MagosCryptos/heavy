import { describe, it, expect, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { GovernancePeriod } from '#lib/types/index.js';
import EpochTimer from '../../../src/lib/components/governance/EpochTimer.svelte';
import { createReactiveState } from '../../mocks/reactiveState.svelte.js';

/**
 * The epoch timer: its period label, and the countdown by the chain's time.
 * Both come from the governance state object (governance-state.test.ts: the
 * period turns at day 6), so a page left open across the cutoff says "Voting
 * Cutoff".
 */

// The chain's time, years behind the clock of whatever runs the test
const NOW = 1_700_000_000n;
const EPOCH_START = NOW - 3600n;

function mountTimer(period: GovernancePeriod | null) {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(EpochTimer, {
		target,
		props: {
			period,
			blockTime: NOW,
			governanceState: {
				epoch: 5n,
				epochStart: EPOCH_START,
				epochEnd: EPOCH_START + 604_800n,
				countedVoteLQTY: 0n,
				countedVoteOffset: 0n
			}
		}
	});
	flushSync();
	return { target, component };
}

describe('EpochTimer', () => {
	afterEach(() => {
		document.body.innerHTML = '';
	});

	it('labels the voting period', () => {
		const { target, component } = mountTimer('voting');

		expect(target.querySelector('.timer-label')?.textContent).toBe('Voting Period');
		expect(target.querySelector('.timer-value')?.classList.contains('cutoff')).toBe(false);
		unmount(component);
	});

	it('labels the cutoff, whatever the time of the epoch says', () => {
		// An hour into the epoch by the time it is given: only the period decides
		const { target, component } = mountTimer('cutoff');

		expect(target.querySelector('.timer-label')?.textContent).toBe('Voting Cutoff');
		expect(target.querySelector('.timer-value')?.classList.contains('cutoff')).toBe(true);
		unmount(component);
	});

	// It kept a second clock of its own beside the state object's
	describe('by the time it is given', () => {
		function mountAt(epochEnd: bigint) {
			const target = document.createElement('div');
			document.body.appendChild(target);
			const props = createReactiveState({
				period: 'voting' as GovernancePeriod | null,
				blockTime: NOW as bigint | null,
				governanceState: {
					epoch: 5n,
					epochStart: EPOCH_START,
					epochEnd,
					countedVoteLQTY: 0n,
					countedVoteOffset: 0n
				}
			});
			const component = mount(EpochTimer, { target, props });
			flushSync();
			const at = (blockTime: bigint | null) => {
				props.blockTime = blockTime;
				flushSync();
			};
			return { target, component, at };
		}

		// The clock moves once a block: the last hour counts in minutes
		it('counts down as the clock moves, in whole minutes in the last hour', () => {
			const { target, component, at } = mountAt(NOW + 37n * 60n + 20n);
			expect(target.querySelector('.timer-value')?.textContent?.trim()).toBe('37m');

			at(NOW + 37n * 60n - 30n);

			expect(target.querySelector('.timer-value')?.textContent?.trim()).toBe('<1m');
			unmount(component);
		});

		it('says it is loading until the time is known, not that a period is on', () => {
			const { target, component, at } = mountAt(NOW + 3600n);
			at(null);

			expect(target.textContent).toContain('Loading governance state');
			expect(target.textContent).not.toContain('Voting');
			unmount(component);
		});
	});
});
