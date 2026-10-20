import { describe, it, expect } from 'vitest';
import { votingPower, votingPowerShare } from '#lib/internals/protocol/votingPower.js';

const WAD = 10n ** 18n;

describe('votingPowerShare', () => {
	it('is the stake’s voting power over all staked voting power at that instant', () => {
		// 10 LQTY staked since t=0 of 40 staked since t=0
		const share = votingPowerShare(
			{ stakedLQTY: 10n * WAD, stakedOffset: 0n },
			{ lqty: 40n * WAD, offset: 0n },
			1000n
		);
		expect(share).toBe(0.25);
	});

	it('is null when nothing is staked', () => {
		expect(
			votingPowerShare({ stakedLQTY: 0n, stakedOffset: 0n }, { lqty: 0n, offset: 0n }, 1000n)
		).toBeNull();
	});
});

describe('votingPower', () => {
	it('is the stake times the time, less the offset', () => {
		const stakedLQTY = 1000n * WAD;
		const offset = 500n * WAD;
		const timestamp = 1_700_000_000n;

		expect(votingPower(stakedLQTY, offset, timestamp)).toBe(stakedLQTY * timestamp - offset);
	});

	it('is nothing for nothing staked', () => {
		expect(votingPower(0n, 0n, 1_700_000_000n)).toBe(0n);
	});
});
