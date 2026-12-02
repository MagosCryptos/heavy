// How the app reaches the chain and the wallet: the wagmi config every read
// goes through, the contracts, the wallet stack, Safe detection and the
// balance readers. Tests mock this module as "the chain". What the deployment
// is (the branches, the chain, the contract addresses, the service URLs) is
// `env.ts`, imported from there, and so are the Safe refusal texts
// (`wallet/safeMessages.ts`, apart from `safe.ts` so as not to load wagmi).
// `tests/unit/architecture/web3Barrel.test.ts` fails on a name this module
// exports being imported from its member file instead.
export { chain, wagmiConfig } from './config.js';
export {
	loadWalletStack,
	rememberedConnection,
	hasAuthorizedInjectedWallet,
	type WalletStack
} from './wallet/walletStack.js';
export { getBranchContract, getProtocolContract } from './contracts.js';
export { isSafeAccount, isPlainAccount, waitForSafeTransaction } from './wallet/safe.js';
export { readWaitingTransactionCount, noteMinedTransaction } from './waitingTransactions.js';
export { readSentTransaction } from './wallet/sentTransaction.js';
export { watchHeads } from './heads.js';
export {
	readEthBalance,
	readBoldBalance,
	readLqtyBalance,
	readCollateralBalance,
	readTokenBalances
} from './balances.js';
