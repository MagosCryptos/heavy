import { describe, it, expect, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { GovernancePeriod } from '#lib/types/index.js';
import EpochTimer from '../../../src/lib/components/governance/EpochTimer.svelte';
import { createReactiveState } from '../../mocks/reactiveState.svelte.js';

/**
 * The epoch timer: what is left of the upvotes and of the epoch, by the chain's
 * time. The time and the period come from the governance state object
 * (governance-state.test.ts: the period turns at day 6), so a page left open
 * across the cutoff says the upvotes are closed.
 */

// Years behind the clock of whatever runs the test
const EPOCH_START = 1_700_000_000n;
const HOUR = 3_600n;
const DAY = 24n * HOUR;

let unmountTimer: (() => void) | undefined;

/** The timer at a time of the epoch, with what it says and a way to move the time on */
function mountTimer(sinceStart: bigint, period: GovernancePeriod | null = 'voting') {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const props = createReactiveState({
		period,
		blockTime: (EPOCH_START + sinceStart) as bigint | null,
		governanceState: {
			epoch: 5n,
			epochStart: EPOCH_START,
			cutoffStart: EPOCH_START + 6n * DAY,
			epochEnd: EPOCH_START + 7n * DAY,
			countedVoteLQTY: 0n,
			countedVoteOffset: 0n
		}
	});
	const component = mount(EpochTimer, { target, props });
	flushSync();
	unmountTimer = () => unmount(component);
	return {
		target,
		says: () =>
			Object.fromEntries(
				[...target.querySelectorAll('.timer-info')].map((info) => [
					info.querySelector('.timer-label')?.textContent,
					info.querySelector('.timer-value')?.textContent?.trim()
				])
			),
		at: (time: bigint | null) => {
			props.blockTime = time === null ? null : EPOCH_START + time;
			flushSync();
		}
	};
}

describe('EpochTimer', () => {
	afterEach(() => {
		unmountTimer?.();
		document.body.innerHTML = '';
	});

	// It counted down to the epoch's end alone, under "Voting Period": with
	// "1d 3h" on it, upvotes closed in three hours
	it('counts down to the close of the upvotes, and to the end of the epoch', () => {
		const { says } = mountTimer(5n * DAY + 21n * HOUR);

		expect(says()).toEqual({ 'Upvotes close in': '3h 0m', 'Epoch ends in': '1d 3h' });
	});

	it('says the upvotes are closed once the period says so, whatever the time', () => {
		const { says, target } = mountTimer(6n * DAY, 'cutoff');

		expect(says()).toEqual({ Upvotes: 'Closed', 'Epoch ends in': '1d 0h' });
		expect(target.querySelector('.timer-value.cutoff')?.textContent?.trim()).toBe('Closed');
	});

	// The clock moves once a block: the last hour counts in minutes. It kept a
	// second clock of its own beside the state object's
	it('counts down as the clock moves, in whole minutes in the last hour', () => {
		const { says, at } = mountTimer(6n * DAY - 37n * 60n - 20n);
		expect(says()['Upvotes close in']).toBe('37m');

		at(6n * DAY - 30n);

		expect(says()['Upvotes close in']).toBe('<1m');
	});

	it('says it is loading until the time is known, not that a period is on', () => {
		const { target, says, at } = mountTimer(HOUR);
		at(null);

		expect(target.textContent).toContain('Loading governance state');
		expect(says()).toEqual({});
	});
});
