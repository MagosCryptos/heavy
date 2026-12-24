import { describe, it, expect, vi } from 'vitest';
import { reconcileSent } from '#lib/web3state/testing.svelte.js';
import { safeDeferral } from '#lib/internals/recipes/safeDeferral.js';
import {
	SAFE_EXECUTION_FAILED_MESSAGE,
	SAFE_EXECUTION_MISSING_MESSAGE
} from '#lib/internals/web3/wallet/safeExecution.js';

const { waitForSafeTransaction } = vi.hoisted(() => ({ waitForSafeTransaction: vi.fn() }));
vi.mock('#lib/internals/web3/index.js', () => ({ waitForSafeTransaction }));

/**
 * A Safe as the layer's `Deferral`, and with it the decision a retry makes
 * about a step that already has a transaction behind it (backlog N44).
 * Sending the step again while its first transaction is still on its way
 * spends twice, so the table below is what keeps a retry from sending: every
 * row says what the layer decides (`reconcileSent`) from what a Safe's events
 * say, and the checks after it hold for every combination.
 */

const SAFE = '0x5637a7552003411c8953feba6e38951a32ab9c49' as const;
const TX = ('0x' + '1'.repeat(64)) as `0x${string}`;
const PROPOSAL = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const OTHER_PROPOSAL = ('0x' + 'b'.repeat(64)) as `0x${string}`;

const EXECUTION_SUCCESS = '0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e';
const EXECUTION_FAILURE = '0x23428b18acfb3ea64b08dc0c1d296ea9c09702c09083ca5272e64d115b687d23';
const PAYMENT = '0x' + '0'.repeat(64);

type Log = Parameters<ReturnType<typeof safeDeferral>['judge']>[0][number];
type Decision = ReturnType<typeof reconcileSent>;

const event = (topic0: string, proposal: string) =>
	({ address: SAFE, topics: [topic0, proposal], data: PAYMENT }) as unknown as Log;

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
} satisfies Record<string, { status: 'success' | 'reverted'; logs: Log[] } | null>;

type Case = keyof typeof receipts;

/** The layer's decision for a step of a flow from `safe` (an account's has none) */
function decide(
	stored: { hash?: `0x${string}`; id?: `0x${string}` },
	receipt: (typeof receipts)[Case],
	safe: typeof SAFE | undefined
): Decision {
	return reconcileSent(
		{ hash: stored.hash ?? null, id: stored.id ?? null },
		receipt,
		safe ? safeDeferral(safe) : undefined
	);
}

describe('a step with a stored transaction', () => {
	describe('from an account (no Safe)', () => {
		it.each<[Case, Decision]>([
			['not found', 'rewait'],
			['reverted', 'rebuild'],
			['mined, no Safe event', 'complete']
		])('%s: %s', (receipt, expected) => {
			expect(decide({ hash: TX }, receipts[receipt], undefined)).toBe(expected);
		});
	});

	describe('from a Safe, with the proposal stored too', () => {
		it.each<[Case, Decision]>([
			['not found', 'rewait'],
			// The Safe's nonce went back with it: the proposal is where it was
			['reverted', 'resolveAgain'],
			['the Safe executed this proposal', 'complete'],
			// The call inside failed: the proposal is used up, so a new one is built
			['the Safe executed this proposal and the call failed', 'rebuild'],
			// The service named a transaction that isn't this one: ask it again
			['mined, no Safe event', 'resolveAgain'],
			['the Safe executed another proposal', 'resolveAgain']
		])('%s: %s', (receipt, expected) => {
			expect(decide({ hash: TX, id: PROPOSAL }, receipts[receipt], SAFE)).toBe(expected);
		});
	});

	// A hash alone, from an account that is a Safe now or the other way round,
	// is not checked against events it has no proposal for
	it.each<[string, { id?: `0x${string}` }, typeof SAFE | undefined]>([
		['a Safe flow whose step has no proposal', {}, SAFE],
		['an account flow whose step has a proposal', { id: PROPOSAL }, undefined]
	])('does not look for Safe events for %s', (_, extra, safe) => {
		expect(decide({ hash: TX, ...extra }, receipts['mined, no Safe event'], safe)).toBe('complete');
	});
});

describe('a step with no stored transaction', () => {
	it('resolves a stored proposal, whatever the chain says', () => {
		for (const receipt of Object.values(receipts)) {
			expect(decide({ id: PROPOSAL }, receipt, SAFE)).toBe('resolve');
		}
	});

	it('sends a step that was never sent', () => {
		expect(decide({}, null, undefined)).toBe('send');
		expect(decide({}, null, SAFE)).toBe('send');
	});
});

describe('for every combination', () => {
	const combinations = [undefined, TX].flatMap((hash) =>
		[undefined, PROPOSAL].flatMap((id) =>
			[undefined, SAFE].flatMap((safe) =>
				(Object.keys(receipts) as Case[]).map((receipt) => ({
					stored: { hash, id },
					safe,
					receipt,
					decision: decide({ hash, id }, receipts[receipt], safe)
				}))
			)
		)
	);

	it('covers every one of them', () => {
		expect(combinations).toHaveLength(2 * 2 * 2 * Object.keys(receipts).length);
	});

	// Sending over a transaction that may still mine is the double spend
	it('never sends a step that has a stored transaction or proposal', () => {
		const sent = combinations.filter(({ stored }) => stored.hash || stored.id);
		expect(sent.filter(({ decision }) => decision === 'send')).toEqual([]);
	});

	it('sends a step with nothing stored, and only then', () => {
		for (const { stored, decision } of combinations) {
			expect(decision === 'send').toBe(!stored.hash && !stored.id);
		}
	});

	it('waits again for a stored transaction that is not mined', () => {
		for (const { stored, receipt, decision } of combinations) {
			if (stored.hash && receipt === 'not found') expect(decision).toBe('rewait');
		}
	});

	it('sends the step again only when its transaction can never do the work', () => {
		for (const { stored, safe, receipt, decision } of combinations) {
			if (decision !== 'rebuild') continue;
			expect(receipt).toBe(
				stored.id && safe ? 'the Safe executed this proposal and the call failed' : 'reverted'
			);
		}
	});

	it('completes a step only on a mined success that no Safe event contradicts', () => {
		for (const { stored, safe, receipt, decision } of combinations) {
			if (decision !== 'complete') continue;
			expect(stored.hash).toBeDefined();
			expect(receipt).not.toBe('not found');
			expect(receipt).not.toBe('reverted');
			if (stored.id && safe) {
				expect(receipt).toBe('the Safe executed this proposal');
			}
		}
	});
});

describe('safeDeferral', () => {
	const safe = safeDeferral(SAFE);

	it('accepts the Safe executing the proposal', () => {
		expect(safe.judge(receipts['the Safe executed this proposal'].logs, PROPOSAL)).toBeNull();
	});

	it('refuses a failed call, whose proposal is spent, so a new one is built', () => {
		expect(
			safe.judge(receipts['the Safe executed this proposal and the call failed'].logs, PROPOSAL)
		).toEqual({ message: SAFE_EXECUTION_FAILED_MESSAGE, spent: true });
	});

	it.each([
		['no Safe event at all', receipts['mined, no Safe event'].logs],
		['another proposal', receipts['the Safe executed another proposal'].logs],
		['another Safe', [{ ...event(EXECUTION_SUCCESS, PROPOSAL), address: '0xdead' } as Log]]
	])('refuses %s, and keeps the proposal to resolve again', (_, logs) => {
		expect(safe.judge(logs, PROPOSAL)).toEqual({
			message: SAFE_EXECUTION_MISSING_MESSAGE,
			spent: false
		});
	});

	it('resolves a proposal through the Safe Transaction Service, which the signal stops', async () => {
		waitForSafeTransaction.mockResolvedValue(TX);
		const { signal } = new AbortController();

		await expect(safe.resolve(PROPOSAL, signal)).resolves.toBe(TX);
		expect(waitForSafeTransaction).toHaveBeenCalledWith(PROPOSAL, signal);
	});
});
