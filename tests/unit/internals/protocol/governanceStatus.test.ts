import { describe, it, expect } from 'vitest';
import {
	initiativeStatusFromNumber,
	isInitiativeStatusActive,
	INITIATIVE_STATUS_LABELS,
	filterVoteAllocationsForSubmission
} from '#lib/internals/protocol/governanceStatus.js';
import type { Address, InitiativeStatus, VoteAllocations } from '#lib/types/index.js';

const INIT_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Address;
const INIT_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Address;
const INIT_C = '0xcccccccccccccccccccccccccccccccccccccccc' as Address;

describe('governance status helpers', () => {
	describe('initiativeStatusFromNumber', () => {
		it.each([
			[0, 'nonexistent'],
			[1, 'warmup'],
			[2, 'skip'],
			[3, 'claimable'],
			[4, 'claimed'],
			[5, 'unregisterable'],
			[6, 'disabled']
		])('maps %i to %s', (num, status) => {
			expect(initiativeStatusFromNumber(num)).toBe(status);
		});

		it('falls back to nonexistent for out-of-range values', () => {
			expect(initiativeStatusFromNumber(7)).toBe('nonexistent');
			expect(initiativeStatusFromNumber(-1)).toBe('nonexistent');
		});
	});

	describe('isInitiativeStatusActive', () => {
		it('has the exact truth table across all 7 statuses', () => {
			const expected: Record<InitiativeStatus, boolean> = {
				nonexistent: false,
				warmup: false,
				skip: true,
				claimable: true,
				claimed: true,
				unregisterable: false,
				disabled: false
			};
			for (const [status, active] of Object.entries(expected)) {
				expect(isInitiativeStatusActive(status as InitiativeStatus)).toBe(active);
			}
		});
	});

	describe('INITIATIVE_STATUS_LABELS', () => {
		it('labels every status', () => {
			const statuses: InitiativeStatus[] = [
				'nonexistent',
				'warmup',
				'skip',
				'claimable',
				'claimed',
				'unregisterable',
				'disabled'
			];
			for (const status of statuses) {
				expect(INITIATIVE_STATUS_LABELS[status]).toBeTruthy();
			}
		});
	});

	describe('filterVoteAllocationsForSubmission', () => {
		const allocations: VoteAllocations = {
			[INIT_A]: { vote: 'for', value: 50n, basisPoints: 5000 },
			[INIT_B]: { vote: 'for', value: 30n, basisPoints: 3000 },
			[INIT_C]: { vote: 'against', value: 20n, basisPoints: 2000 }
		};

		it('keeps allocations on active initiatives and drops inactive ones', () => {
			const filtered = filterVoteAllocationsForSubmission(allocations, {
				[INIT_A]: 'claimable',
				[INIT_B]: 'disabled',
				[INIT_C]: 'skip'
			});

			expect(Object.keys(filtered)).toEqual([INIT_A, INIT_C]);
		});

		it('treats a missing status as inactive', () => {
			const filtered = filterVoteAllocationsForSubmission(allocations, {
				[INIT_A]: 'skip'
			});

			expect(Object.keys(filtered)).toEqual([INIT_A]);
		});

		it('drops warmup and unregisterable allocations', () => {
			const filtered = filterVoteAllocationsForSubmission(allocations, {
				[INIT_A]: 'warmup',
				[INIT_B]: 'unregisterable',
				[INIT_C]: 'claimed'
			});

			expect(Object.keys(filtered)).toEqual([INIT_C]);
		});
	});
});
