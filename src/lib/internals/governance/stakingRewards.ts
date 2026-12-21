// What Governance.claimFromStakingV1 pays out.
//
// The user's governance proxy stakes in V1 LQTYStaking with
// doSendRewards=false, so every stake top-up moves the gains pending in
// LQTYStaking into the proxy itself, where getPendingLUSDGain and
// getPendingETHGain no longer count them. A claim sends both: the pending
// gains and the proxy's whole LUSD and ETH balances. Reading only the
// pending gains showed 0 / 0 after any top-up and disabled Claim.
//
// It pays them only while the proxy has a stake: LQTYStaking refuses an
// unstake, which a claim is (of 0 LQTY), from an address with none. The proxy
// can hold some with none staked, since anyone may send to its address.

import { getBalance, readContract, readContracts } from '#lib/web3state/index.js';
import { erc20Abi } from 'viem';
import type { Address } from '#lib/types/index.js';
import { wagmiConfig, getProtocolContract } from '#lib/internals/web3/index.js';
import { readUserProxyAddress } from '#lib/internals/governance/userProxy.js';

export interface StakingRewards {
	lusd: bigint;
	eth: bigint;
	/** The proxy has LQTY staked, without which a claim reverts */
	staked: boolean;
}

export async function readStakingRewards(account: Address): Promise<StakingRewards> {
	const lqtyStaking = getProtocolContract('LqtyStaking');

	const [proxy, lusdToken] = await Promise.all([
		readUserProxyAddress(account),
		readContract(wagmiConfig, { ...lqtyStaking, functionName: 'lusdToken' })
	]);

	const [[pendingLusd, pendingEth, proxyLusd, stake], proxyEth] = await Promise.all([
		readContracts(wagmiConfig, {
			allowFailure: false,
			contracts: [
				{ ...lqtyStaking, functionName: 'getPendingLUSDGain', args: [proxy] },
				{ ...lqtyStaking, functionName: 'getPendingETHGain', args: [proxy] },
				{ address: lusdToken, abi: erc20Abi, functionName: 'balanceOf', args: [proxy] },
				{ ...lqtyStaking, functionName: 'stakes', args: [proxy] }
			]
		}),
		getBalance(wagmiConfig, { address: proxy })
	]);

	return { lusd: pendingLusd + proxyLusd, eth: pendingEth + proxyEth.value, staked: stake > 0n };
}
