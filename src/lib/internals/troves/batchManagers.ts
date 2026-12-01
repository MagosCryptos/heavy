import { readContracts } from '#lib/web3state/index.js';
import type { Address, BranchId, Delegate } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { graphQuery, INTEREST_BATCHES } from '#lib/internals/graphql/index.js';
import type { InterestBatchesResponse } from '#lib/internals/graphql/types.js';

/** What the subgraph, or on failure TroveManager, says of each batch manager */
async function readBatches(branchId: BranchId, addresses: Address[]) {
	const ids = addresses.map((addr) => `${branchId}:${addr.toLowerCase()}`);

	try {
		const response = await graphQuery<InterestBatchesResponse>(INTEREST_BATCHES, { ids });

		return response.interestBatches.map((batch) => ({
			batchManager: batch.batchManager as Address,
			debt: BigInt(batch.debt),
			coll: BigInt(batch.coll),
			interestRate: BigInt(batch.annualInterestRate),
			fee: BigInt(batch.annualManagementFee)
		}));
	} catch {
		// Fallback to RPC if subgraph fails
		return readBatchesFromChain(branchId, addresses);
	}
}

async function readBatchesFromChain(branchId: BranchId, addresses: Address[]) {
	const troveManager = getBranchContract(branchId, 'TroveManager');

	const results = await readContracts(wagmiConfig, {
		allowFailure: true,
		contracts: addresses.map((address) => ({
			...troveManager,
			functionName: 'getLatestBatchData' as const,
			args: [address]
		}))
	});

	return addresses
		.map((address, index) => {
			const result = results[index];
			if (result?.status !== 'success' || !result.result) return null;

			const data = result.result as {
				recordedDebt: bigint;
				entireCollWithoutRedistribution: bigint;
				annualInterestRate: bigint;
				annualManagementFee: bigint;
			};

			return {
				batchManager: address,
				debt: data.recordedDebt,
				coll: data.entireCollWithoutRedistribution,
				interestRate: data.annualInterestRate,
				fee: data.annualManagementFee
			};
		})
		.filter((x): x is NonNullable<typeof x> => x !== null);
}

/** The interest-rate bounds each batch manager registered, by lowercased address */
async function readConstraints(branchId: BranchId, addresses: Address[]) {
	const borrowerOps = getBranchContract(branchId, 'BorrowerOperations');

	const results = await readContracts(wagmiConfig, {
		allowFailure: true,
		contracts: addresses.map((address) => ({
			...borrowerOps,
			functionName: 'getInterestBatchManager' as const,
			args: [address]
		}))
	});

	// A plain lookup, built once and never changed, so it is a Map rather than
	// a reactive SvelteMap.
	return new Map(
		addresses.flatMap((address, index) => {
			const result = results[index];
			if (result?.status !== 'success' || !result.result) return [];
			const data = result.result as {
				minInterestRate: bigint;
				maxInterestRate: bigint;
				minInterestRateChangePeriod: bigint;
			};
			const constraint = {
				minInterestRate: data.minInterestRate,
				maxInterestRate: data.maxInterestRate,
				minInterestRateChangePeriod: data.minInterestRateChangePeriod
			};
			return [[address.toLowerCase(), constraint] as const];
		})
	);
}

/**
 * The batch managers among `addresses` on a branch, with their figures and
 * rate bounds. One whose bounds can't be read is left out: it isn't one.
 */
export async function readBatchManagers(
	branchId: BranchId,
	addresses: Address[]
): Promise<Omit<Delegate, 'name'>[]> {
	if (addresses.length === 0) return [];

	const [batches, constraints] = await Promise.all([
		readBatches(branchId, addresses),
		readConstraints(branchId, addresses)
	]);

	return batches.flatMap((batch) => {
		const address = batch.batchManager.toLowerCase() as Address;
		const constraint = constraints.get(address);
		if (!constraint) return [];

		return [
			{
				id: `${branchId}:${address}`,
				address,
				interestRate: batch.interestRate,
				fee: Number(batch.fee) / 1e18,
				boldAmount: batch.debt,
				constraints: constraint
			}
		];
	});
}
