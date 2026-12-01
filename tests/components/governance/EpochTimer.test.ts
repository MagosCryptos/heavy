import { describe, it, expect, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { GovernancePeriod } from '#lib/types/index.js';
import EpochTimer from '../../../src/lib/components/governance/EpochTimer.svelte';
import { createReactiveState } from '../../mocks/reactiveState.svelte.js';

/**
 * The epoch timer's period label. The period comes from the governance
 * state object's clock (governance-state.test.ts: it turns at day 6 with no refetch),
 * so a page left open across the cutoff says "Voting Cutoff".
 */

const NOW = Math.floor(Date.now() / 1000);
const EPOCH_START = BigInt(NOW) - 3600n;

function mountTimer(period: GovernancePeriod | null) {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(EpochTimer, {
		target,
		props: {
			period,
			nowSec: NOW,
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

	it('labels the cutoff, whatever the clock of the epoch says', () => {
		// An hour into the epoch, as the clock sees it: only the period it is given decides
		const { target, component } = mountTimer('cutoff');

		expect(target.querySelector('.timer-label')?.textContent).toBe('Voting Cutoff');
		expect(target.querySelector('.timer-value')?.classList.contains('cutoff')).toBe(true);
		unmount(component);
	});

	// It kept a second clock of its own beside the state object's
	describe('on the clock it is given', () => {
		function mountAt(epochEnd: bigint) {
			const target = document.createElement('div');
			document.body.appendChild(target);
			const props = createReactiveState({
				period: 'voting' as GovernancePeriod | null,
				nowSec: NOW,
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
			const at = (nowSec: number) => {
				props.nowSec = nowSec;
				flushSync();
			};
			return { target, component, at };
		}

		// The clock moves once a block: the last hour counts in minutes
		it('counts down as the clock moves, in whole minutes in the last hour', () => {
			const { target, component, at } = mountAt(BigInt(NOW + 37 * 60 + 20));
			expect(target.querySelector('.timer-value')?.textContent?.trim()).toBe('37m');

			at(NOW + 37 * 60 - 30);

			expect(target.querySelector('.timer-value')?.textContent?.trim()).toBe('<1m');
			unmount(component);
		});
	});
});
