// What the pages and components may know of the deployment they run in: its
// branches and which optional parts are on. The rest of the environment
// (contract addresses, URLs, keys) stays in internals/web3/env.ts, and a page
// that needs a value from it asks a store or a model.

export {
	BRANCHES,
	findBranch,
	isWethBranch,
	isSboldEnabled,
	isYboldEnabled,
	isLegacyCheckEnabled
} from '#lib/internals/web3/env.js';
