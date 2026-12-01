import { describe, it, expect } from 'vitest';
import { calculateUnstakingStrategy, unstakeVoteEffect } from '#lib/internals/protocol/rules.js';
import type { Address, InitiativeStatus } from '#lib/types/index.js';

const INIT_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Address;
const INIT_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Address;

describe('calculateUnstakingStrategy', () => {
	function userStates(unallocated: bigint, allocated: bigint) {
		return {
			unallocatedLQTY: unallocated,
			unallocatedOffset: 0n,
			allocatedLQTY: allocated,
			allocatedOffset: 0n,
			stakedLQTY: unallocated + allocated,
			stakedOffset: 0n
		};
	}

	function alloc(initiative: Address, voteLQTY: bigint, vetoLQTY: bigint) {
		return { initiative, voteLQTY, voteOffset: 0n, vetoLQTY, vetoOffset: 0n };
	}

	it('needs nothing when there are no allocations', () => {
		const strategy = calculateUnstakingStrategy(userStates(500n, 0n), [], 300n, {});
		expect(strategy).toEqual({ kind: 'withdraw' });
	});

	it('needs nothing when unallocated LQTY covers the amount', () => {
		const strategy = calculateUnstakingStrategy(
			userStates(500n, 100n),
			[alloc(INIT_A, 100n, 0n)],
			300n,
			{ [INIT_A]: { status: 'claimable' } }
		);
		expect(strategy).toEqual({ kind: 'withdraw' });
	});

	it('needs reset only when no allocated initiative is active', () => {
		const strategy = calculateUnstakingStrategy(
			userStates(0n, 500n),
			[alloc(INIT_A, 500n, 0n)],
			300n,
			{ [INIT_A]: { status: 'disabled' } }
		);
		expect(strategy).toEqual({ kind: 'reset' });
	});

	it('treats an initiative with an unknown status as inactive', () => {
		const strategy = calculateUnstakingStrategy(
			userStates(0n, 500n),
			[alloc(INIT_A, 500n, 0n)],
			300n,
			{}
		);
		expect(strategy).toEqual({ kind: 'reset' });
	});

	it('scales allocations proportionally and preserves vote direction', () => {
		const strategy = calculateUnstakingStrategy(
			userStates(0n, 1000n),
			[alloc(INIT_A, 600n, 0n), alloc(INIT_B, 0n, 400n)],
			750n, // remaining 250, active total 1000 -> scale by 1/4
			{ [INIT_A]: { status: 'claimable' }, [INIT_B]: { status: 'claimable' } }
		);
		expect(strategy).toEqual({
			kind: 'reallocate',
			allocations: [
				{ initiative: INIT_A, vote: 'for', amount: 150n },
				{ initiative: INIT_B, vote: 'against', amount: 100n }
			]
		});
	});

	it('needs reset only when every allocation scales to zero', () => {
		const strategy = calculateUnstakingStrategy(
			userStates(0n, 1000n),
			[alloc(INIT_A, 600n, 0n), alloc(INIT_B, 0n, 400n)],
			999n, // remaining 1 -> both scale to 0
			{ [INIT_A]: { status: 'claimable' }, [INIT_B]: { status: 'claimable' } }
		);
		expect(strategy).toEqual({ kind: 'reset' });
	});

	// What the form tells the user before the wallet: the same decision, from
	// the state objects' figures
	describe('unstakeVoteEffect', () => {
		const withAllocations = (unallocated: bigint, allocations: ReturnType<typeof alloc>[]) => ({
			...userStates(
				unallocated,
				allocations.reduce((sum, a) => sum + a.voteLQTY + a.vetoLQTY, 0n)
			),
			allocations
		});
		const open = {
			[INIT_A]: { status: 'claimable' },
			[INIT_B]: { status: 'claimable' }
		} as Record<Address, { status: InitiativeStatus }>;

		it('leaves the votes alone when there are none, or unallocated LQTY covers it', () => {
			expect(unstakeVoteEffect(withAllocations(500n, []), open, 300n)).toBe('none');
			expect(unstakeVoteEffect(withAllocations(300n, [alloc(INIT_A, 700n, 0n)]), open, 300n)).toBe(
				'none'
			);
		});

		it('resets every vote on a full unstake', () => {
			expect(unstakeVoteEffect(withAllocations(0n, [alloc(INIT_A, 700n, 0n)]), open, 700n)).toBe(
				'reset'
			);
		});

		it('casts them again on the initiatives still open', () => {
			const state = withAllocations(0n, [alloc(INIT_A, 600n, 0n), alloc(INIT_B, 0n, 400n)]);

			expect(unstakeVoteEffect(state, open, 500n)).toBe('recast');
			// Every initiative closed: nothing to cast again on
			expect(
				unstakeVoteEffect(
					state,
					{ [INIT_A]: { status: 'disabled' }, [INIT_B]: { status: 'disabled' } },
					500n
				)
			).toBe('reset');
		});

		it('does not claim to know while the initiatives’ states are unread', () => {
			expect(unstakeVoteEffect(withAllocations(0n, [alloc(INIT_A, 700n, 0n)]), {}, 300n)).toBe(
				'unknown'
			);
		});
	});
});
