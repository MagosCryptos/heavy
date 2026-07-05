import { describe, it, expect } from 'vitest';
import type {
	Vote,
	VoteAllocation,
	VoteAllocations,
	Initiative,
	InitiativeStatus,
	InitiativeState,
	InitiativeVoteTotals,
	InitiativeBribe,
	GovernanceState,
	GovernanceUserState,
	UserAllocation,
	KnownInitiative
} from '$lib/types';

describe('Governance Types', () => {
	describe('Vote', () => {
		it('defines for and against votes', () => {
			const forVote: Vote = 'for';
			const againstVote: Vote = 'against';

			expect(forVote).toBe('for');
			expect(againstVote).toBe('against');
		});
	});

	describe('VoteAllocation', () => {
		it('defines correct structure', () => {
			const allocation: VoteAllocation = {
				vote: 'for',
				value: 1000000000000000000000n, // 1000 LQTY
				percentage: 0.5 // 50%
			};

			expect(allocation.vote).toBe('for');
			expect(allocation.value).toBe(1000000000000000000000n);
			expect(allocation.percentage).toBe(0.5);
		});

		it('allows null vote', () => {
			const allocation: VoteAllocation = {
				vote: null,
				value: 0n,
				percentage: 0
			};

			expect(allocation.vote).toBeNull();
		});
	});

	describe('Initiative', () => {
		it('defines correct structure for non-bribe initiative', () => {
			const initiative: Initiative = {
				address: '0x1234567890123456789012345678901234567890',
				name: 'Treasury Initiative',
				group: 'Core',
				url: 'https://example.com',
				registered: true,
				isBribeInitiative: false
			};

			expect(initiative.address).toBe('0x1234567890123456789012345678901234567890');
			expect(initiative.name).toBe('Treasury Initiative');
			expect(initiative.isBribeInitiative).toBe(false);
		});

		it('defines correct structure for bribe initiative', () => {
			const initiative: Initiative = {
				address: '0x1234567890123456789012345678901234567890',
				name: 'Liquidity Mining',
				registered: true,
				isBribeInitiative: true,
				bribeToken: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd'
			};

			expect(initiative.isBribeInitiative).toBe(true);
			expect(initiative.bribeToken).toBe('0xabcdefabcdefabcdefabcdefabcdefabcdefabcd');
		});
	});

	describe('InitiativeStatus', () => {
		it('defines all valid statuses', () => {
			const statuses: InitiativeStatus[] = [
				'nonexistent',
				'warmup',
				'skip',
				'claimable',
				'claimed',
				'unregisterable',
				'disabled'
			];

			expect(statuses).toHaveLength(7);
		});
	});

	describe('InitiativeState', () => {
		it('defines correct structure', () => {
			const state: InitiativeState = {
				address: '0x1234567890123456789012345678901234567890',
				status: 'claimable',
				lastEpochClaim: 5n,
				claimableAmount: 1000000000000000000000n // 1000 BOLD
			};

			expect(state.status).toBe('claimable');
			expect(state.lastEpochClaim).toBe(5n);
		});
	});

	describe('InitiativeVoteTotals', () => {
		it('defines correct structure', () => {
			const totals: InitiativeVoteTotals = {
				address: '0x1234567890123456789012345678901234567890',
				voteLQTY: 500000000000000000000000n, // 500k LQTY
				voteOffset: 100000000000000000000000n,
				vetoLQTY: 50000000000000000000000n, // 50k LQTY
				vetoOffset: 10000000000000000000000n
			};

			expect(totals.voteLQTY).toBe(500000000000000000000000n);
			expect(totals.vetoLQTY).toBe(50000000000000000000000n);
		});
	});

	describe('InitiativeBribe', () => {
		it('defines correct structure', () => {
			const bribe: InitiativeBribe = {
				address: '0x1234567890123456789012345678901234567890',
				boldAmount: 10000000000000000000000n, // 10,000 BOLD
				tokenAmount: 5000000000000000000000n, // 5,000 tokens
				tokenAddress: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
				tokenSymbol: 'REWARD'
			};

			expect(bribe.boldAmount).toBe(10000000000000000000000n);
			expect(bribe.tokenSymbol).toBe('REWARD');
		});
	});

	describe('GovernanceState', () => {
		it('defines correct structure for voting period', () => {
			const state: GovernanceState = {
				epoch: 10n,
				epochStart: 1700000000n,
				epochEnd: 1700604800n,
				period: 'voting',
				countedVoteLQTY: 1000000000000000000000000n,
				countedVoteOffset: 200000000000000000000000n,
				secondsLeft: 500000,
				daysLeft: 5.787
			};

			expect(state.period).toBe('voting');
			expect(state.epoch).toBe(10n);
		});

		it('defines correct structure for cutoff period', () => {
			const state: GovernanceState = {
				epoch: 10n,
				epochStart: 1700000000n,
				epochEnd: 1700604800n,
				period: 'cutoff',
				countedVoteLQTY: 1000000000000000000000000n,
				countedVoteOffset: 200000000000000000000000n,
				secondsLeft: 86400,
				daysLeft: 1
			};

			expect(state.period).toBe('cutoff');
		});
	});

	describe('UserAllocation', () => {
		it('defines correct structure for vote', () => {
			const allocation: UserAllocation = {
				initiative: '0x1234567890123456789012345678901234567890',
				voteLQTY: 1000000000000000000000n, // 1000 LQTY
				voteOffset: 500000000000000000000n,
				vetoLQTY: 0n,
				vetoOffset: 0n
			};

			expect(allocation.voteLQTY).toBe(1000000000000000000000n);
			expect(allocation.vetoLQTY).toBe(0n);
		});

		it('defines correct structure for veto', () => {
			const allocation: UserAllocation = {
				initiative: '0x1234567890123456789012345678901234567890',
				voteLQTY: 0n,
				voteOffset: 0n,
				vetoLQTY: 500000000000000000000n, // 500 LQTY
				vetoOffset: 250000000000000000000n
			};

			expect(allocation.vetoLQTY).toBe(500000000000000000000n);
			expect(allocation.voteLQTY).toBe(0n);
		});
	});

	describe('GovernanceUserState', () => {
		it('defines correct structure', () => {
			const userState: GovernanceUserState = {
				unallocatedLQTY: 5000000000000000000000n, // 5000 LQTY
				unallocatedOffset: 2500000000000000000000n,
				allocatedLQTY: 3000000000000000000000n, // 3000 LQTY
				allocatedOffset: 1500000000000000000000n,
				stakedLQTY: 8000000000000000000000n, // 8000 LQTY (allocated + unallocated)
				stakedOffset: 4000000000000000000000n,
				allocations: [
					{
						initiative: '0x1111111111111111111111111111111111111111',
						voteLQTY: 2000000000000000000000n,
						voteOffset: 1000000000000000000000n,
						vetoLQTY: 0n,
						vetoOffset: 0n
					},
					{
						initiative: '0x2222222222222222222222222222222222222222',
						voteLQTY: 1000000000000000000000n,
						voteOffset: 500000000000000000000n,
						vetoLQTY: 0n,
						vetoOffset: 0n
					}
				]
			};

			expect(userState.stakedLQTY).toBe(8000000000000000000000n);
			expect(userState.allocations).toHaveLength(2);
		});
	});

	describe('KnownInitiative', () => {
		it('defines correct structure', () => {
			const known: KnownInitiative = {
				address: '0x1234567890123456789012345678901234567890',
				name: 'Official Initiative',
				group: 'Core',
				url: 'https://liquity.org'
			};

			expect(known.name).toBe('Official Initiative');
			expect(known.group).toBe('Core');
		});

		it('allows optional fields', () => {
			const known: KnownInitiative = {
				address: '0x1234567890123456789012345678901234567890',
				name: 'Minimal Initiative'
			};

			expect(known.group).toBeUndefined();
			expect(known.url).toBeUndefined();
		});
	});
});

describe('Governance Calculations', () => {
	it('calculates voting power from LQTY, offset, and timestamp', () => {
		// votingPower(t) = lqty * t - offset
		const lqty = 1000000000000000000000n; // 1000 LQTY
		const offset = 500000000000000000000n;
		const timestamp = 1700000000n;

		const votingPower = lqty * timestamp - offset;

		// Expected: 1000 * 1700000000 - 500 = 1,699,999,999,999,500
		expect(votingPower).toBe(1700000000000000000000000000000n - 500000000000000000000n);
	});

	it('calculates percentage of total votes', () => {
		const userVotes = 1000000000000000000000n; // 1000 LQTY
		const totalVotes = 10000000000000000000000n; // 10000 LQTY

		const percentage = Number((userVotes * 10000n) / totalVotes) / 100;

		expect(percentage).toBe(10); // 10%
	});

	it('calculates epoch duration', () => {
		const epochDuration = 604800n; // 7 days in seconds
		const days = Number(epochDuration) / 86400;

		expect(days).toBe(7);
	});

	it('determines voting vs cutoff period', () => {
		const epochVotingCutoff = 518400n; // 6 days
		const secondsWithinEpoch1 = 400000n; // Within voting period
		const secondsWithinEpoch2 = 600000n; // Within cutoff period

		const period1 = secondsWithinEpoch1 > epochVotingCutoff ? 'cutoff' : 'voting';
		const period2 = secondsWithinEpoch2 > epochVotingCutoff ? 'cutoff' : 'voting';

		expect(period1).toBe('voting');
		expect(period2).toBe('cutoff');
	});
});

describe('VoteAllocations Record', () => {
	it('stores multiple vote allocations by address', () => {
		const allocations: VoteAllocations = {
			'0x1111111111111111111111111111111111111111': {
				vote: 'for',
				value: 500000000000000000000n,
				percentage: 0.5
			},
			'0x2222222222222222222222222222222222222222': {
				vote: 'against',
				value: 300000000000000000000n,
				percentage: 0.3
			}
		};

		expect(Object.keys(allocations)).toHaveLength(2);
		expect(allocations['0x1111111111111111111111111111111111111111']?.vote).toBe('for');
		expect(allocations['0x2222222222222222222222222222222222222222']?.vote).toBe('against');
	});

	it('calculates total allocation percentage', () => {
		const allocations: VoteAllocations = {
			'0x1111111111111111111111111111111111111111': {
				vote: 'for',
				value: 0n,
				percentage: 0.4
			},
			'0x2222222222222222222222222222222222222222': {
				vote: 'for',
				value: 0n,
				percentage: 0.35
			}
		};

		const totalPercentage = Object.values(allocations).reduce(
			(sum, v) => sum + (v?.percentage ?? 0),
			0
		);

		expect(totalPercentage).toBe(0.75); // 75%
	});
});
