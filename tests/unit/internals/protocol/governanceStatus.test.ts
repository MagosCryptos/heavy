import { describe, it, expect } from 'vitest';
import {
	initiativeStatusFromNumber,
	isInitiativeStatusActive,
	INITIATIVE_STATUS_LABELS
} from '#lib/internals/protocol/rules.js';
import type { InitiativeStatus } from '#lib/types/index.js';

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
});
