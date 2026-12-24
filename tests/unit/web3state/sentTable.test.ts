import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createConfig } from '@wagmi/core';
import { custom, type Hash } from 'viem';
import { mainnet } from 'viem/chains';
import { configure } from '#lib/web3state/config.js';
import { onInvalidate } from '#lib/web3state/invalidation.js';
import { forgetNonces, noncesOf } from '#lib/web3state/nonces.js';
import { Web3Transaction } from '#lib/web3state/web3Transaction.svelte.js';
import { Web3TransactionError } from '#lib/web3state/web3TransactionError.js';
import type { WalletAnswer } from '#lib/web3state/write.js';
import { scriptedNode, type ScriptedTransaction } from '../../mocks/scriptedNode.js';
import {
	FATES,
	LOOKUPS,
	MEANWHILE,
	describes,
	everyFacts,
	expected,
	followsOnce,
	recorded,
	says,
	stillWaits,
	taken,
	type Facts,
	type Named,
	type Outcome
} from './sentModel.js';

/**
 * The table of a transaction once it is sent: the real Web3Transaction, with
 * the real viem and wagmi over a node the test scripts, is walked through
 * every combination of what the read node knows, what the node it was sent
 * through answers, what takes its nonce and when, and what whoever holds it
 * does meanwhile, and must end as the model says (sentModel.ts). Nothing of
 * the layer or of viem is mocked, so what viem's wait does is part of the
 * table: an update that changes it fails here.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111';
const CONTRACT = '0x2222222222222222222222222222222222222222';
const ELSEWHERE = '0x3333333333333333333333333333333333333333';
const hashOf = (digit: number): Hash => `0x${String(digit).repeat(64)}`;

const ORIGINAL: ScriptedTransaction = {
	hash: hashOf(1),
	from: ACCOUNT,
	nonce: 7,
	to: CONTRACT,
	input: '0xabcd',
	value: 0n
};
// What a wallet sends at the same nonce: the same transaction at a higher
// price, a transfer of nothing to oneself, or something else
const REPLACEMENTS: Record<'repriced' | 'cancelled' | 'replaced', ScriptedTransaction> = {
	repriced: { ...ORIGINAL, hash: hashOf(2) },
	cancelled: { ...ORIGINAL, hash: hashOf(3), to: ACCOUNT, input: '0x' },
	replaced: { ...ORIGINAL, hash: hashOf(4), to: ELSEWHERE, input: '0xdead', value: 1n }
};
const SECOND: ScriptedTransaction = { ...ORIGINAL, hash: hashOf(5), nonce: 8 };
const UNRELATED: ScriptedTransaction = { ...ORIGINAL, hash: hashOf(6), nonce: 3 };

const nameOf = (hash: Hash | null): Named | null =>
	hash === null
		? null
		: hash === ORIGINAL.hash
			? 'the original'
			: hash === SECOND.hash
				? 'a second one'
				: 'its replacement';

const BLOCK_MS = 12_000;
// Each walk's chain begins above the last one's: the layer sends nothing
// before the reads have reached the block its last transaction was mined in
let head = 1_000n;

// The rounds of reads that followed a transaction of the walk's: each is
// put down as the transaction of its own mined last as it began, so a round
// that follows one twice shows as that one twice
const followed: { node: ReturnType<typeof scriptedNode> | null; of: string[]; named: number } = {
	node: null,
	of: [],
	named: 0
};
onInvalidate(undefined, () => {
	const node = followed.node;
	if (!node) return;
	const latest = node.minedAs(SECOND.hash)
		? SECOND
		: node.minedAs(ORIGINAL.hash)
			? ORIGINAL
			: Object.values(REPLACEMENTS).find((each) => node.minedAs(each.hash));
	followed.of.push(latest ? nameOf(latest.hash)! : 'nothing mined');
});
onInvalidate('loans', () => void followed.named++);

// The real transaction, walked through what `facts` say
async function walk(facts: Facts): Promise<{
	outcome: Outcome;
	unproven: boolean;
	noted: boolean;
}> {
	const node = scriptedNode({ head: (head += 100n), nonceSlot: facts.nonceSlot });
	const wagmi = createConfig({
		chains: [mainnet],
		transports: { [mainnet.id]: custom(node, { retryCount: 0 }) },
		pollingInterval: 1_000
	});
	// The config the layer reaches this walk's node through
	configure({ wagmi });
	followed.node = node;
	followed.of = [];
	followed.named = 0;

	const landsFate = () => {
		if (facts.fate === 'succeeds') node.mines(ORIGINAL);
		else if (facts.fate === 'reverts') node.mines(ORIGINAL, false);
		else if (facts.fate !== 'nothing') node.mines(REPLACEMENTS[facts.fate]);
	};

	let sends = 0;
	// A second send with no proof that the first can no longer land
	let unproven = false;
	let secondWaits = false;
	let walletAnswers: (() => void) | undefined;
	const underPrompt =
		facts.meanwhile === 'stops it before the wallet answers' ||
		facts.meanwhile === 'stops it and runs it again before the wallet answers';
	const send = async (): Promise<Hash> => {
		if (++sends > 1) {
			unproven ||= node.minedAs(ORIGINAL.hash) !== 'reverted' && !node.nonceTakenFrom(ORIGINAL);
			node.hears(SECOND);
			secondWaits = true;
			return SECOND.hash;
		}
		if (underPrompt) await new Promise<void>((answer) => (walletAnswers = answer));
		if (facts.heard) node.hears(ORIGINAL);
		if (facts.mined === 'before') {
			landsFate();
			// A block on, so the block of the fate is one the wait never looks in
			node.passes();
		}
		return ORIGINAL.hash;
	};

	const sentThrough: Record<
		Facts['lookup'],
		((hash: Hash) => Promise<ScriptedTransaction | null>) | undefined
	> = {
		'not asked': undefined,
		'the transaction': async (hash) =>
			[ORIGINAL, SECOND].find((each) => each.hash === hash) ?? null,
		nothing: async () => null,
		'another transaction': async () => UNRELATED,
		'a failure': async () => {
			throw new Error('The wallet does not say');
		}
	};
	const lookUpSent = sentThrough[facts.lookup];

	const transaction = new Web3Transaction({
		send: send as () => Promise<WalletAnswer>,
		invalidates: ['loans'],
		...(lookUpSent && { lookUpSent })
	});
	const run = () => void transaction.run().catch(() => {});
	const blocks = async (count: number) => {
		for (let passed = 0; passed < count; passed++) {
			await vi.advanceTimersByTimeAsync(BLOCK_MS);
			if (secondWaits) node.mines(SECOND);
			else node.passes();
			secondWaits = false;
		}
	};

	run();
	// The wallet is asked once the reads are known to have reached the last mined block
	for (let turns = 0; sends === 0 && turns < 50; turns++) await vi.advanceTimersByTimeAsync(1);
	if (underPrompt) {
		transaction.stop();
		if (facts.meanwhile === 'stops it and runs it again before the wallet answers') run();
		walletAnswers!();
	}
	// The wait has begun: the node it was sent through was asked for it for 1.5 s at most
	await vi.advanceTimersByTimeAsync(2_500);
	const failing =
		facts.meanwhile === 'sees its wait fail, and runs it again once the chain has moved';
	if (failing) node.fails(true);
	if (
		facts.meanwhile === 'stops it and runs it again while it waits' ||
		facts.meanwhile === 'stops it, and runs it again once the chain has moved'
	)
		transaction.stop();
	if (facts.meanwhile === 'stops it and runs it again while it waits') run();
	await vi.advanceTimersByTimeAsync(500);
	if (facts.mined === 'after') landsFate();
	await blocks(3);
	if (failing) node.fails(false);
	if (failing || facts.meanwhile === 'stops it, and runs it again once the chain has moved') run();
	await blocks(6);
	await vi.advanceTimersByTimeAsync(BLOCK_MS);

	const outcome: Outcome = {
		status: transaction.status,
		hash: nameOf(transaction.hash),
		unmined: transaction.unmined,
		error: transaction.error instanceof Web3TransactionError ? transaction.error.reason : null,
		sends,
		followed: followed.of as Named[],
		named: followed.named
	};
	followed.node = null;
	// Each transaction the reads followed spent its sender's nonce, which the
	// next count of those waiting has to know
	const { unread } = noncesOf(ACCOUNT);
	const noted = unread.length === outcome.followed.length;
	forgetNonces();
	// What still polls for a transaction never mined polls no more
	vi.clearAllTimers();
	return { outcome, unproven, noted };
}

describe('the table of a transaction once it is sent', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe.each(MEANWHILE)('whoever holds it %s', (meanwhile) => {
		it('ends as the model says, whatever the nodes know and whatever takes its nonce', async () => {
			const found: string[] = [];
			const unproven: string[] = [];
			const twice: string[] = [];
			const unnoted: string[] = [];
			const cells = everyFacts().filter((facts) => facts.meanwhile === meanwhile);

			for (const facts of cells) {
				const walked = await walk(facts);
				const [model, real] = [says(expected(facts)), says(walked.outcome)];
				if (model !== real)
					found.push(
						`${describes(facts)}\n    the model:       ${model}\n    the transaction: ${real}`
					);
				if (walked.unproven) unproven.push(describes(facts));
				if (!followsOnce(walked.outcome)) twice.push(`${describes(facts)}\n    ${real}`);
				if (!walked.noted) unnoted.push(describes(facts));
			}

			expect(cells.length).toBe(LOOKUPS.length * 2 * 2 * (2 * (FATES.length - 1) + 1));
			expect(found.slice(0, 6).join('\n\n')).toBe('');
			// The sentence the whole table is for: nothing is sent a second time
			// while the first can still land
			expect(unproven.join('\n')).toBe('');
			// And the rule of its reads, whatever the model says: they follow
			// each receipt of its own once
			expect(twice.slice(0, 6).join('\n\n')).toBe('');
			// And each is noted for the count of the account's waiting ones
			expect(unnoted.join('\n')).toBe('');
		}, 300_000);
	});

	// What the model itself must say, whatever the cells: the sentences the
	// fix is for, checked of every combination
	describe('the model', () => {
		const all = everyFacts();
		const like = (facts: Facts, change: Partial<Facts>) => says(expected({ ...facts, ...change }));

		it('sends a second time only after a revert, a cancellation or another transaction', () => {
			for (const facts of all) {
				if (expected(facts).sends > 1)
					expect(['reverts', 'cancelled', 'replaced'], describes(facts)).toContain(facts.fate);
			}
		});

		it('never leaves it confirming where its nonce was taken, the record was handed and the node answers for the slot', () => {
			for (const facts of all) {
				if (taken(facts.fate) && recorded(facts) && facts.nonceSlot)
					expect(stillWaits(expected(facts)), describes(facts)).toBe(false);
			}
		});

		// A wait that failed forgets what the read node told it: the next one
		// begins after the nonce was taken, and finds what took it as such a wait does
		const outlived = (facts: Facts) =>
			facts.mined === 'after' &&
			facts.meanwhile !== 'sees its wait fail, and runs it again once the chain has moved';

		it('never leaves it confirming where its nonce was taken while a wait that knows its sender and nonce went on', () => {
			for (const facts of all) {
				if (taken(facts.fate) && outlived(facts) && (facts.heard || recorded(facts)))
					expect(stillWaits(expected(facts)), describes(facts)).toBe(false);
			}
		});

		it('has the reads follow whatever it found mined', () => {
			for (const facts of all) {
				const outcome = expected(facts);
				if (!stillWaits(outcome))
					expect(outcome.followed.length, describes(facts)).toBeGreaterThan(0);
			}
		});

		it('has the reads follow each receipt once', () => {
			for (const facts of all) expect(followsOnce(expected(facts)), describes(facts)).toBe(true);
		});

		it('takes anything but the transaction itself, from the node it was sent through, for no answer', () => {
			for (const facts of all) {
				if (facts.lookup !== 'the transaction')
					expect(says(expected(facts)), describes(facts)).toBe(
						like(facts, { lookup: 'not asked' })
					);
			}
		});

		it('needs no record of a transaction the read node holds, whose nonce is taken while its wait goes on', () => {
			for (const facts of all) {
				if (facts.heard && outlived(facts))
					expect(says(expected(facts)), describes(facts)).toBe(
						like(facts, { lookup: 'not asked' })
					);
			}
		});

		it('never says of a transaction that it may still be mined', () => {
			for (const facts of all) expect(expected(facts).unmined, describes(facts)).toBe(false);
		});
	});

	it('is printed as sentTable.md says', async () => {
		const lines: string[] = [];
		for (const meanwhile of MEANWHILE) {
			lines.push(`## Whoever holds it ${meanwhile}\n`);
			for (const fate of FATES) {
				for (const mined of fate === 'nothing' ? [null] : (['before', 'after'] as const)) {
					lines.push(
						fate === 'nothing'
							? '### Nothing takes its nonce\n'
							: `### It ${fate === 'succeeds' || fate === 'reverts' ? fate : `is ${fate}`}, mined ${mined} the wait began\n`
					);
					for (const heard of [true, false])
						for (const nonceSlot of [true, false])
							for (const lookup of ['the transaction', 'not asked'] as const) {
								const facts: Facts = { heard, lookup, fate, mined, nonceSlot, meanwhile };
								lines.push(
									`- ${heard ? 'held by the read node' : 'never heard of by the read node'}, ${nonceSlot ? 'a node with nonce slots' : 'a node without nonce slots'}, ${lookup === 'the transaction' ? 'its record handed' : 'no record'}: ${says(expected(facts))}`
								);
							}
					lines.push('');
				}
			}
		}

		await expect(
			`# A transaction once it is sent\n\nWhat whoever looks at a \`Web3Transaction\` finds once the wallet has answered with its hash and the chain has done what each line says: its status, its hash, what it failed with, how many times the wallet was asked and how many times the reads followed. A line that ends \`confirming\` with the original hash, where something took its nonce, is a wait that goes on for good. Its record is its own sender and nonce, as the node it was sent through said them (\`lookUpSent\`); anything else that node answers counts as no record. Printed by \`sentTable.test.ts\` from \`sentModel.ts\`.\n\n${lines.join('\n')}`
		).toMatchFileSnapshot('./sentTable.md');
	});
});
