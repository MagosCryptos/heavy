import { describe, it, expect } from 'vitest';
import { withdrawalClaim } from '#lib/state/models/earn/poolWithdrawal.js';

describe('withdrawalClaim', () => {
	it('honors the checkbox for a partial withdraw', () => {
		expect(withdrawalClaim(50n, 100n, true)).toEqual({ fullExit: false, claim: true });
		expect(withdrawalClaim(50n, 100n, false)).toEqual({ fullExit: false, claim: false });
	});

	it('forces the claim on a full withdraw regardless of the checkbox', () => {
		expect(withdrawalClaim(100n, 100n, false)).toEqual({ fullExit: true, claim: true });
		expect(withdrawalClaim(100n, 100n, true)).toEqual({ fullExit: true, claim: true });
	});

	it('treats a zero withdraw as not-full (checkbox wins)', () => {
		expect(withdrawalClaim(0n, 0n, false)).toEqual({ fullExit: false, claim: false });
		expect(withdrawalClaim(0n, 100n, true)).toEqual({ fullExit: false, claim: true });
	});
});
