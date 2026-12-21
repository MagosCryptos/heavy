import {
	graphQuery,
	TROVES_BY_ACCOUNT,
	troveBranch,
	type Trove,
	type TrovesByAccountResponse
} from '#lib/internals/graphql/index.js';
import { Web3Derived, Web3Value, type ReaderContext } from '#lib/web3state/index.js';
import type { Address, BranchId, Loan } from '#lib/types/index.js';
import { findOwnerTroves, type OwnerTrove } from '#lib/internals/troves/chainIndex.js';
import { isLiveTroveStatus } from '#lib/internals/protocol/rules.js';
import { findTroveById, type TroveLookup } from '#lib/internals/troves/lookup.js';
import {
	chainRead,
	chainRows,
	chainTargets,
	chainTrove,
	formatLive,
	knownBranchTroves,
	liveKey,
	liveState,
	readLive,
	troveIdHex,
	type ChainRead,
	type LiveRead,
	type LiveState
} from '#lib/internals/troves/live.js';
import { findUnindexed } from '#lib/internals/troves/unindexed.js';
import { wallet } from '../account/wallet.svelte.js';

// The borrower's troves as the subgraph lists them, or as the chain does when
// the subgraph fails (troves/chainIndex.ts), which can miss some: `unlisted`
// says how many, and addTrove takes one by id. A chain listing carries the
// live reads its rows were built from.
interface Listing {
	source: 'subgraph' | 'chain';
	rows: Trove[];
	unlisted: number;
	live?: {
		targets: { branchId: BranchId; troveId: string }[];
		results: PromiseSettledResult<LiveRead>[];
	};
}

// A trove added by id, for the borrower it was added for, with the read that found it
interface Added {
	borrower: string;
	owner: OwnerTrove;
	key: string;
	row: Trove;
	read: ChainRead;
}

// Svelte 5 runes-based troves state object
class Troves {
	// The three reads below are the connected borrower's: each names the
	// borrower in its key, so another account's is never shown as this one's,
	// and each is read while a page shows the loans. No page asks for them.

	// The listing: the subgraph's, else the chain's
	#listing = new Web3Value({
		label: 'fetch troves',
		read: (borrower: Address) => this.#list(borrower),
		of: () => (wallet.address ? [wallet.address] : null),
		// Listed as a page comes to show the loans, and after a transaction
		// that changes them: the subgraph's, and when it fails a walk of the chain
		every: Infinity,
		invalidatedBy: 'loans'
	});

	// Loans the subgraph answered without, found on the chain (troves/
	// unindexed.ts): ones it hasn't indexed yet. The check is for a listing:
	// `of` names its rows and the loans added by id, so it is read once the
	// listing has landed, and again when what the listing holds changes. After
	// a transaction that changes the loans it does (the subgraph's query names
	// the block the transaction was mined in), and the transaction does not
	// read the check itself: checked against the listing from before it, the
	// loan it opened would send the check walking the chain. A check that
	// fails keeps what it found for the same listing, and so does a listing
	// that fails. A chain listing needs none.
	#unindexed = new Web3Value({
		label: 'check the chain for loans the subgraph lacks',
		read: (borrower: Address, rows: Trove[], manual: OwnerTrove[]) =>
			findUnindexed(borrower, rows, manual),
		of: () => {
			const borrower = wallet.address;
			const listing = this.#listing.current;
			return borrower && listing?.source === 'subgraph'
				? [borrower, listing.rows, this.#manual(borrower)]
				: null;
		},
		every: Infinity,
		invalidatedBy: []
	});

	// What the chain says about each open trove listed, keyed
	// `${collIndex}:${troveId}` (troves/live.ts); the subgraph stays the index
	// of which troves exist. Read for the troves listed (it is the reader's
	// value for them, so a loan the check found, or one added by id, reads
	// them all again), once a block while a page shows the loans (a
	// redemption, a liquidation or interest landed by someone else's
	// transaction), and after a transaction. A trove whose read failed keeps its earlier read
	// and is in `failed`, so the position's `figures` say 'failed' rather than
	// 'live' until a read lands again.
	#live = new Web3Value({
		label: 'refresh live data',
		readWith: async (
			{ previous }: ReaderContext<LiveState>,
			_borrower: Address,
			targets: { branchId: BranchId; troveId: string }[]
		): Promise<LiveState> => {
			// A chain listing read each trove to build its row: those reads
			// are its first live figures, not a second round of them
			const listed = this.#listing.current;
			if (listed?.live && this.#seededFrom !== listed) {
				this.#seededFrom = listed;
				const seed = liveState(listed.live.results, listed.live.targets);
				return { reads: seed.reads, failed: seed.failed };
			}
			const results = await readLive(targets);
			const { failures, ...state } = liveState(results, targets);
			// A trove whose read failed keeps what it had. Its last live
			// figures are closer to the chain than the subgraph's, and
			// `failed` makes the position say they are old: dropping them
			// would send it back to the indexed ones, which can be a whole
			// redemption or repayment behind.
			const reads = { ...state.reads };
			for (const key of Object.keys(state.failed)) {
				const earlier = previous?.reads[key];
				if (earlier) reads[key] = earlier;
			}
			// Not an error state: the position stays on screen, marked
			// `figures: 'failed'`, and what acts on its figures waits for a
			// read to land.
			if (failures > 0) console.error(`Failed to refresh live data for ${failures} trove(s)`);
			return { reads, failed: state.failed };
		},
		of: () => {
			const borrower = wallet.address;
			const targets = this.#liveTargets();
			return borrower && targets.length > 0 ? [borrower, targets] : null;
		}
	});

	// The chain listing whose reads the live figures last started from
	#seededFrom: Listing | null = null;

	// Troves added by id, with the read that found them: kept across
	// refetches, each for the borrower it was added for
	#added = $state.raw<Added[]>([]);

	#addedFor(borrower: string | undefined): Added[] {
		const key = borrower?.toLowerCase();
		return this.#added.filter((a) => a.borrower === key);
	}

	#manual(borrower: string): OwnerTrove[] {
		return this.#addedFor(borrower).map((a) => a.owner);
	}

	// What is worked out from the three reads, each kept until what it is made
	// from changes: Web3Deriveds, which show the reads to whatever reads them
	// (a state object keeps no $derived: a Web3Value refuses to be read in one)

	// The loans the subgraph lists, or the chain does, with the ones the chain
	// supplied that the subgraph lacked
	#listed = new Web3Derived([this.#listing, this.#unindexed], (listing, unindexed): Trove[] => {
		if (!listing) return [];
		const found = listing.source === 'chain' ? [] : (unindexed?.rows ?? []);
		const keys = new Set(listing.rows.map((t) => liveKey(t.collateral.collIndex, t.troveId)));
		return [
			...listing.rows,
			...found.filter((t) => !keys.has(liveKey(t.collateral.collIndex, t.troveId)))
		];
	});

	#rawTroves = new Web3Derived([this.#listed], (listed): Trove[] => {
		const keys = new Set(listed.map((t) => liveKey(t.collateral.collIndex, t.troveId)));
		const added = this.#addedFor(wallet.address);
		return [...listed, ...added.filter((a) => !keys.has(a.key)).map((a) => a.row)];
	});

	// The chain's reads of each trove: a chain listing's own, which its rows
	// were built from, and the live read's over them, unless the listing is
	// the newer of the two: then a trove it read keeps the listing's
	#chainReads = new Web3Derived([this.#live, this.#listing], (live, listing): LiveState | null => {
		const fromListing = listing?.live;
		if (!fromListing) return live;
		const { reads, failed } = liveState(fromListing.results, fromListing.targets);
		if (!live) return { reads, failed };
		const listedAt = this.#listing.updatedAt?.getTime() ?? 0;
		const liveAt = this.#live.updatedAt?.getTime() ?? 0;
		return liveAt >= listedAt
			? { reads: { ...reads, ...live.reads }, failed: live.failed }
			: { reads: { ...live.reads, ...reads }, failed };
	});

	#reads = new Web3Derived([this.#chainReads], (chainReads): Record<string, ChainRead> => ({
		...Object.fromEntries(this.#addedFor(wallet.address).map(({ key, read }) => [key, read])),
		...chainReads?.reads
	}));
	#failed = new Web3Derived(
		[this.#chainReads],
		(chainReads): Record<string, boolean> => chainReads?.failed ?? {}
	);

	// Live figures where they have landed; the indexed ones until then, so the
	// position still renders before the reads land
	#troves = new Web3Derived(
		[this.#rawTroves, this.#reads, this.#failed],
		(rawTroves, reads, failed): Loan[] =>
			rawTroves.map((trove) => formatLive(trove, { reads, failed }))
	);

	// Troves that still exist on-chain. Includes `redeemed`: the subgraph sets
	// that on any redemption, partial or full, so filtering it out hides loans
	// that still hold collateral and debt (see isLiveTroveStatus).
	#activeTroves = new Web3Derived([this.#troves], (troves) =>
		troves.filter((t) => isLiveTroveStatus(t.status))
	);

	/**
	 * The loans are being listed, first or again, or the list checked for ones
	 * the subgraph lacks: a loan that isn't among them may be on its way. A
	 * check that failed is not waited for while it is tried again
	 */
	get reading(): boolean {
		return this.#listing.reading || (this.#unindexed.reading && this.#unindexed.error === null);
	}

	/**
	 * There is no open loan to show, nor a failure, while one may be on its
	 * way, so an empty list isn't taken for "no loans" meanwhile. The loans
	 * listed stay while they are listed again
	 */
	get loading(): boolean {
		return this.reading && this.error === null && this.#activeTroves.current.length === 0;
	}

	get error(): Error | null {
		return this.#listing.error;
	}

	/** Where the list came from */
	get source(): 'subgraph' | 'chain' {
		return this.#listing.current?.source ?? 'subgraph';
	}

	/** How many of the loans the chain supplied that the subgraph lacked: they are in `troves` */
	get unindexedCount(): number {
		return this.source === 'chain' ? 0 : (this.#unindexed.current?.rows.length ?? 0);
	}

	/** TroveNFTs that neither the scans nor the subgraph listed, less those added by id */
	get unlistedCount(): number {
		const missed =
			this.source === 'chain'
				? (this.#listing.current?.unlisted ?? 0)
				: (this.#unindexed.current?.missing ?? 0);
		return Math.max(0, missed - (this.#rawTroves.current.length - this.#listed.current.length));
	}

	get reads(): Record<string, ChainRead> {
		return this.#reads.current;
	}

	get failed(): Record<string, boolean> {
		return this.#failed.current;
	}

	get troves(): Loan[] {
		return this.#troves.current;
	}

	get activeTroves(): Loan[] {
		return this.#activeTroves.current;
	}

	/** Total debt across all troves */
	get totalDebt(): bigint {
		return this.activeTroves.reduce((sum, t) => sum + t.debt, 0n);
	}

	/**
	 * Read the connected borrower's troves again, without waiting: the
	 * listing, the check for loans it lacks, and their live figures. An
	 * alert's Retry; a page that shows them has no need to ask.
	 */
	refresh(): void {
		this.#listing.refresh();
		this.#unindexed.refresh();
		this.#live.refresh();
	}

	/** The troves whose live figures are read: the open ones, listed now */
	#liveTargets(): { branchId: BranchId; troveId: string }[] {
		return this.#rawTroves.current
			.filter((t) => isLiveTroveStatus(t.status))
			.map((t) => ({ branchId: troveBranch(t), troveId: t.troveId }));
	}

	// The listing: the subgraph is only the index; the chain can list most
	// troves on its own
	async #list(borrower: Address): Promise<Listing> {
		try {
			const response = await graphQuery<TrovesByAccountResponse>(TROVES_BY_ACCOUNT, {
				borrower: borrower.toLowerCase()
			});
			return { source: 'subgraph', rows: knownBranchTroves(response.troves), unlisted: 0 };
		} catch (e) {
			try {
				const chain = await this.#listFromChain(borrower);
				console.error('Failed to fetch troves:', e);
				return chain;
			} catch (chainError) {
				console.error('Failed to list troves from the chain:', chainError);
				throw e;
			}
		}
	}

	/** The borrower's troves as the chain lists them, plus any added by id */
	async #listFromChain(borrower: Address): Promise<Listing> {
		const owned = await findOwnerTroves(borrower);
		const { targets, unlisted } = chainTargets(owned, this.#manual(borrower));
		const results = await readLive(targets);
		// Each row starts from its trove's live read, which then stands in for
		// the indexed figures; a trove that can't be read is counted unlisted
		const { rows, failures } = chainRows(results, borrower);
		return {
			source: 'chain',
			rows,
			unlisted: unlisted + failures,
			live: { targets, results }
		};
	}

	/**
	 * Read the live figures of the loans listed again, without waiting: their
	 * debt, collateral and zombie flags, from the chain, so it doesn't wait on
	 * the subgraph's indexing. An alert's Retry.
	 */
	refreshLive(): void {
		this.#live.refresh();
	}

	/**
	 * Add one of the borrower's troves by id, for one the chain-only listing
	 * missed. Only a live trove whose NFT the borrower holds is added: anyone
	 * can top up or repay a trove, so a stranger's must never show as theirs.
	 * Throws when the chain can't be read.
	 */
	async addTrove(idText: string): Promise<TroveLookup> {
		const borrower = wallet.address?.toLowerCase();
		if (!borrower) return { kind: 'notFound' };
		const same = () => wallet.address?.toLowerCase() === borrower;
		const lookup = await findTroveById(idText, borrower as Address);
		if (lookup.kind !== 'found' || !same()) return lookup;

		const { branchId, troveId } = lookup;
		const key = liveKey(branchId, troveIdHex(troveId));
		if (this.#rawTroves.current.some((t) => liveKey(t.collateral.collIndex, t.troveId) === key)) {
			return lookup;
		}
		const [read] = await readLive([{ branchId, troveId: troveIdHex(troveId) }]);
		if (read?.status !== 'fulfilled') throw read?.reason ?? new Error('Failed to read the trove');
		if (!same()) return lookup;

		this.#added = [
			...this.#added,
			{
				borrower,
				owner: { branchId, troveId },
				key,
				row: chainTrove(read.value, borrower),
				read: chainRead(read.value)
			}
		];
		return lookup;
	}
}

// Export singleton instance
export const troves = new Troves();
