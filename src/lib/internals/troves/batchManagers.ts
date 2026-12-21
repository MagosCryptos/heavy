import { readContracts } from '#lib/web3state/index.js';
import type { Address, BranchId, Delegate } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';

/**
 * The batch managers among `addresses` on a branch, with their figures and
 * rate bounds, all as the chain has them: a loan joins a batch at the rate the
 * chain gives it, and the subgraph hears of a new one some blocks later.
 *
 * An address that manages no batch on the branch is left out. The chain
 * answers zeros for one, so it is told by the contract's own test, a maximum
 * rate over 0 (BorrowerOperations._requireValidInterestBatchManager). Neither
 * call can revert: one that fails is a read that failed, which throws and says
 * nothing of the address.
 */
export async function readBatchManagers(
	branchId: BranchId,
	addresses: Address[]
): Promise<Omit<Delegate, 'name'>[]> {
	if (addresses.length === 0) return [];

	const troveManager = getBranchContract(branchId, 'TroveManager');
	const borrowerOperations = getBranchContract(branchId, 'BorrowerOperations');
	// Lowercase, which is an address whatever its checksum: the list of known
	// delegates isn't checked for that, and a wrong one would fail every read
	const managers = addresses.map((address) => address.toLowerCase() as Address);

	const [batches, bounds] = await Promise.all([
		readContracts(wagmiConfig, {
			allowFailure: false,
			contracts: managers.map((manager) => ({
				...troveManager,
				functionName: 'getLatestBatchData' as const,
				args: [manager] as const
			}))
		}),
		readContracts(wagmiConfig, {
			allowFailure: false,
			contracts: managers.map((manager) => ({
				...borrowerOperations,
				functionName: 'getInterestBatchManager' as const,
				args: [manager] as const
			}))
		})
	]);

	return managers.flatMap((address, index) => {
		const batch = batches[index];
		const constraints = bounds[index];
		if (!batch || !constraints || constraints.maxInterestRate === 0n) return [];

		return [
			{
				address,
				interestRate: batch.annualInterestRate,
				fee: Number(batch.annualManagementFee) / 1e18,
				boldAmount: batch.recordedDebt,
				constraints
			}
		];
	});
}
