import { describe, it, expect } from 'vitest';
import {
	cutoffForButtonDisabled,
	isCutoffIllegalUpvote
} from '#lib/internals/protocol/governanceStatus.js';

describe('cutoffForButtonDisabled', () => {
	it('is false outside cutoff regardless of current vote', () => {
		expect(cutoffForButtonDisabled(false, null)).toBe(false);
		expect(cutoffForButtonDisabled(false, 'for')).toBe(false);
		expect(cutoffForButtonDisabled(false, 'against')).toBe(false);
	});

	it('during cutoff, disables For unless the user already upvotes this initiative', () => {
		expect(cutoffForButtonDisabled(true, null)).toBe(true); // no current vote
		expect(cutoffForButtonDisabled(true, 'against')).toBe(true); // currently downvoting
		expect(cutoffForButtonDisabled(true, 'for')).toBe(false); // already upvoting -> may reduce/clear
	});
});

describe('isCutoffIllegalUpvote', () => {
	it('against or no vote is always legal', () => {
		expect(isCutoffIllegalUpvote(undefined, 'against', 0.5)).toBe(false);
		expect(isCutoffIllegalUpvote(undefined, null, 0)).toBe(false);
		expect(isCutoffIllegalUpvote({ vote: 'for', share: 0.2 }, 'against', 0.9)).toBe(false);
	});

	it('a new upvote (no current "for") is illegal', () => {
		expect(isCutoffIllegalUpvote(undefined, 'for', 0.1)).toBe(true);
		expect(isCutoffIllegalUpvote({ vote: 'against', share: 0.3 }, 'for', 0.1)).toBe(true);
	});

	it('increasing an existing upvote is illegal', () => {
		expect(isCutoffIllegalUpvote({ vote: 'for', share: 0.1 }, 'for', 0.11)).toBe(true);
	});

	it('holding or reducing an existing upvote is legal', () => {
		expect(isCutoffIllegalUpvote({ vote: 'for', share: 0.1 }, 'for', 0.1)).toBe(false); // equal
		expect(isCutoffIllegalUpvote({ vote: 'for', share: 0.1 }, 'for', 0.05)).toBe(false); // decrease
	});

	it('compares fractional shares (a decrease is not tripped as an increase)', () => {
		expect(isCutoffIllegalUpvote({ vote: 'for', share: 0.1034 }, 'for', 0.1)).toBe(false);
		expect(isCutoffIllegalUpvote({ vote: 'for', share: 0.1034 }, 'for', 0.11)).toBe(true);
	});
});
