import { describe, it, expect } from 'vitest';
import {
	reconcileStoredHash,
	judgeSafeExecution,
	type ResumeDecision,
	type StoredReceipt
} from '#lib/transactions/stepResume.js';
import {
	SAFE_EXECUTION_FAILED_MESSAGE,
	SAFE_EXECUTION_MISSING_MESSAGE
} from '#lib/internals/web3/wallet/safeExecution.js';

/**
 * The decision a retry makes about a step that already has a transaction
 * behind it (backlog N44). Sending the step again while its first transaction
 * is still on its way spends twice, so the table below is what keeps a retry
 * from sending: every row says what happens to the stored hashes, and the
 * checks after it hold for every combination.
 */

const SAFE = '0x5637a7552003411c8953feba6e38951a32ab9c49';
const TX = ('0x' + '1'.repeat(64)) as `0x${string}`;
const PROPOSAL = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const OTHER_PROPOSAL = ('0x' + 'b'.repeat(64)) as `0x${string}`;

const EXECUTION_SUCCESS = '0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e';
const EXECUTION_FAILURE = '0x23428b18acfb3ea64b08dc0c1d296ea9c09702c09083ca5272e64d115b687d23';
const PAYMENT = '0x' + '0'.repeat(64);

const event = (topic0: string, proposal: string) => ({
	address: SAFE,
	topics: [topic0, proposal],
	data: PAYMENT
});

const receipts = {
	'not found': null,
	reverted: { status: 'reverted', logs: [] },
	'mined, no Safe event': { status: 'success', logs: [] },
	'the Safe executed this proposal': {
		status: 'success',
		logs: [event(EXECUTION_SUCCESS, PROPOSAL)]
	},
	'the Safe executed this proposal and the call failed': {
		status: 'success',
		logs: [event(EXECUTION_FAILURE, PROPOSAL)]
	},
	'the Safe executed another proposal': {
		status: 'success',
		logs: [event(EXECUTION_SUCCESS, OTHER_PROPOSAL)]
	}
} satisfies Record<string, StoredReceipt | null>;

type Case = keyof typeof receipts;

describe('reconcileStoredHash: a step with a stored transaction', () => {
	describe('from an account (no Safe)', () => {
		it.each<[Case, ResumeDecision]>([
			['not found', { kind: 'rewait', txHash: TX }],
			['reverted', { kind: 'rebuild' }],
			['mined, no Safe event', { kind: 'complete' }]
		])('%s: %o', (receipt, expected) => {
			expect(reconcileStoredHash({ txHash: TX }, receipts[receipt], undefined)).toEqual(expected);
		});
	});

	describe('from a Safe, with the proposal stored too', () => {
		it.each<[Case, ResumeDecision]>([
			['not found', { kind: 'rewait', txHash: TX }],
			['reverted', { kind: 'rebuild' }],
			['the Safe executed this proposal', { kind: 'complete' }],
			// The call inside failed: the proposal is used up, so a new one is built
			['the Safe executed this proposal and the call failed', { kind: 'rebuild' }],
			// The service named a transaction that isn't this one: ask it again
			['mined, no Safe event', { kind: 'resolveAgain', safeTxHash: PROPOSAL }],
			['the Safe executed another proposal', { kind: 'resolveAgain', safeTxHash: PROPOSAL }]
		])('%s: %o', (receipt, expected) => {
			expect(
				reconcileStoredHash({ txHash: TX, safeTxHash: PROPOSAL }, receipts[receipt], SAFE)
			).toEqual(expected);
		});
	});

	// A hash alone, from an account that is a Safe now or the other way round,
	// is not checked against events it has no proposal for
	it.each<[string, { safeTxHash?: `0x${string}` }, `0x${string}` | undefined]>([
		['a Safe flow whose step has no proposal', {}, SAFE],
		['an account flow whose step has a proposal', { safeTxHash: PROPOSAL }, undefined]
	])('does not look for Safe events for %s', (_, extra, safe) => {
		expect(
			reconcileStoredHash({ txHash: TX, ...extra }, receipts['mined, no Safe event'], safe)
		).toEqual({ kind: 'complete' });
	});
});

describe('reconcileStoredHash: a step with no stored transaction', () => {
	it('resolves a stored proposal, whatever the chain says', () => {
		for (const receipt of Object.values(receipts)) {
			expect(reconcileStoredHash({ safeTxHash: PROPOSAL }, receipt, SAFE)).toEqual({
				kind: 'resolveProposal',
				safeTxHash: PROPOSAL
			});
		}
	});

	it('submits a step that was never sent', () => {
		expect(reconcileStoredHash({}, null, undefined)).toEqual({ kind: 'submit' });
		expect(reconcileStoredHash({}, null, SAFE)).toEqual({ kind: 'submit' });
	});
});

describe('reconcileStoredHash: for every combination', () => {
	const combinations = [undefined, TX].flatMap((txHash) =>
		[undefined, PROPOSAL].flatMap((safeTxHash) =>
			[undefined, SAFE as `0x${string}`].flatMap((safe) =>
				(Object.keys(receipts) as Case[]).map((receipt) => ({
					stored: { txHash, safeTxHash },
					safe,
					receipt,
					decision: reconcileStoredHash({ txHash, safeTxHash }, receipts[receipt], safe)
				}))
			)
		)
	);

	it('covers every one of them', () => {
		expect(combinations).toHaveLength(2 * 2 * 2 * Object.keys(receipts).length);
	});

	// Sending over a transaction that may still mine is the double spend
	it('never submits a step that has a stored transaction or proposal', () => {
		const sent = combinations.filter(({ stored }) => stored.txHash || stored.safeTxHash);
		expect(sent.filter(({ decision }) => decision.kind === 'submit')).toEqual([]);
	});

	it('submits a step with nothing stored, and only then', () => {
		for (const { stored, decision } of combinations) {
			expect(decision.kind === 'submit').toBe(!stored.txHash && !stored.safeTxHash);
		}
	});

	it('waits again for a stored transaction that is not mined', () => {
		for (const { stored, receipt, decision } of combinations) {
			if (stored.txHash && receipt === 'not found') {
				expect(decision).toEqual({ kind: 'rewait', txHash: TX });
			}
		}
	});

	it('sends the step again only when its transaction can never do the work', () => {
		for (const { receipt, decision } of combinations) {
			if (decision.kind !== 'rebuild') continue;
			expect(['reverted', 'the Safe executed this proposal and the call failed']).toContain(
				receipt
			);
		}
	});

	it('completes a step only on a mined success that no Safe event contradicts', () => {
		for (const { stored, safe, receipt, decision } of combinations) {
			if (decision.kind !== 'complete') continue;
			expect(stored.txHash).toBeDefined();
			expect(receipt).not.toBe('not found');
			expect(receipt).not.toBe('reverted');
			if (stored.safeTxHash && safe) {
				expect(receipt).toBe('the Safe executed this proposal');
			}
		}
	});

	it('returns the stored hashes it names, not others', () => {
		for (const { stored, decision } of combinations) {
			if (decision.kind === 'rewait') expect(decision.txHash).toBe(stored.txHash);
			if (decision.kind === 'resolveAgain' || decision.kind === 'resolveProposal') {
				expect(decision.safeTxHash).toBe(stored.safeTxHash);
			}
		}
	});
});

describe('judgeSafeExecution', () => {
	it('accepts the Safe executing the proposal', () => {
		expect(
			judgeSafeExecution(receipts['the Safe executed this proposal'].logs, SAFE, PROPOSAL)
		).toBeNull();
	});

	it('refuses a failed call, and forgets both hashes so a new proposal is built', () => {
		expect(
			judgeSafeExecution(
				receipts['the Safe executed this proposal and the call failed'].logs,
				SAFE,
				PROPOSAL
			)
		).toEqual({
			message: SAFE_EXECUTION_FAILED_MESSAGE,
			forget: { txHash: undefined, safeTxHash: undefined }
		});
	});

	it.each([
		['no Safe event at all', receipts['mined, no Safe event'].logs],
		['another proposal', receipts['the Safe executed another proposal'].logs],
		['another Safe', [{ ...event(EXECUTION_SUCCESS, PROPOSAL), address: '0xdead' }]]
	])('refuses %s, and keeps the proposal to resolve again', (_, logs) => {
		const verdict = judgeSafeExecution(logs, SAFE, PROPOSAL);

		expect(verdict?.message).toBe(SAFE_EXECUTION_MISSING_MESSAGE);
		expect(verdict?.forget).toEqual({ txHash: undefined });
		expect(Object.keys(verdict!.forget)).not.toContain('safeTxHash');
	});
});
