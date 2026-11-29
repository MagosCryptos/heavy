import { describe, it, expect, afterEach, vi } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { flushSync, mount, unmount } from 'svelte';
import type { GovernancePeriod } from '#lib/types/index.js';
import EpochTimer from '../../../src/lib/components/governance/EpochTimer.svelte';
import { createReactiveState } from '../../mocks/reactiveState.svelte.js';

/**
 * The epoch timer's period label. The period comes from the governance
 * store's clock (governance-store.test.ts: it turns at day 6 with no refetch),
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

	// It kept a second clock of its own beside the store's
	describe('on the clock it is given', () => {
		function mountAt(epochEnd: bigint, onExpire?: () => void) {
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
				},
				onExpire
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

		// The epoch rolls by the block's timestamp, so asking before the next
		// block gets the old epoch again
		it('asks for the new epoch once it has ended, and again only a block later', () => {
			const onExpire = vi.fn();
			const { component, at } = mountAt(BigInt(NOW), onExpire);
			expect(onExpire).toHaveBeenCalledTimes(1);

			at(NOW + BLOCK_TIME_MS / 1000 - 1);
			expect(onExpire).toHaveBeenCalledTimes(1);

			at(NOW + BLOCK_TIME_MS / 1000);
			expect(onExpire).toHaveBeenCalledTimes(2);
			unmount(component);
		});
	});
});
