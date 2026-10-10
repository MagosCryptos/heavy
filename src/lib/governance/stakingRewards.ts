// What Governance.claimFromStakingV1 pays out.
//
// The user's governance proxy stakes in V1 LQTYStaking with
// doSendRewards=false, so every stake top-up moves the gains pending in
// LQTYStaking into the proxy itself, where getPendingLUSDGain and
// getPendingETHGain no longer count them. A claim sends both: the pending
// gains and the proxy's whole LUSD and ETH balances. Reading only the
// pending gains showed 0 / 0 after any top-up and disabled Claim.

import { getBalance, readContracts } from '@wagmi/core';
import { erc20Abi } from 'viem';
import type { Address } from '#lib/types/index.js';
import { wagmiConfig, getProtocolContract } from '#lib/web3/index.js';

export interface StakingRewards {
	lusd: bigint;
	eth: bigint;
}

export async function readStakingRewards(account: Address): Promise<StakingRewards> {
	const governance = getProtocolContract('Governance');
	const lqtyStaking = getProtocolContract('LqtyStaking');

	const [proxy, lusdToken] = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: [
			{ ...governance, functionName: 'deriveUserProxyAddress', args: [account] },
			{ ...lqtyStaking, functionName: 'lusdToken' }
		]
	});

	const [[pendingLusd, pendingEth, proxyLusd], proxyEth] = await Promise.all([
		readContracts(wagmiConfig, {
			allowFailure: false,
			contracts: [
				{ ...lqtyStaking, functionName: 'getPendingLUSDGain', args: [proxy] },
				{ ...lqtyStaking, functionName: 'getPendingETHGain', args: [proxy] },
				{ address: lusdToken, abi: erc20Abi, functionName: 'balanceOf', args: [proxy] }
			]
		}),
		getBalance(wagmiConfig, { address: proxy })
	]);

	return { lusd: pendingLusd + proxyLusd, eth: pendingEth + proxyEth.value };
}
