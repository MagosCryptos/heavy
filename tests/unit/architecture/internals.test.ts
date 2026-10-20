import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { sources } from './sources';

/**
 * `src/lib/internals/` holds how the app talks to the world: the contract
 * ABIs, the subgraph's queries, the chain and the wallet. A page or a
 * component never imports from it: it gets data from a store, a model or a
 * flow. So swapping a data source, or adding a fallback, is invisible above
 * the stores, and a page's test mocks a store, not a reader. A new need for
 * something in `internals/` is a new store or model method, not an import.
 *
 * One exception, and a temporary one: the names below, from the files of
 * `internals/protocol`, which pages imported when they were `lib/protocol/`
 * and `lib/chain/`. They are named here, nothing else can join them, and each
 * leaves the list when the split into internals and facade makes what its
 * pages use a store, model or flow method.
 */

const INTERNALS = 'src/lib/internals';

const LOAN_RISK = [
	'ETH_GAS_COMPENSATION',
	'LoanStatus',
	'batchCollateralRatioMessage',
	'ccrRestriction',
	'getBranchMCR',
	'getLiquidationPrice',
	'getLoanDetails',
	'getLtv',
	'getMinCollateralRatio',
	'getPositionRisk',
	'getRedemptionRisk',
	'isLiveTroveStatus',
	'isPastLiquidation',
	'riskAllowsSubmit',
	'secondsUntilRateAdjFree',
	'toRiskBadgeLevel'
];

const LEVERAGE = [
	'LEVERAGE_FACTOR_MIN',
	'calculateLeverageFromPosition',
	'getLeverageFactorFromLiquidationPrice',
	'getLiquidationPriceFromLeverage',
	'getMaxLeverageFactor',
	'roundLeverageFactor'
];

const REDEMPTION = [
	'REDEMPTION_MAX_ITERATIONS_PER_COLL',
	'REDEMPTION_SLIPPAGE_TOLERANCE',
	'TroveWithICR',
	'URGENT_REDEMPTION_TROVES_PER_PAGE',
	'URGENT_SLIPPAGE_DEFAULT_PERCENT',
	'URGENT_SLIPPAGE_MAX_PERCENT',
	'URGENT_SLIPPAGE_MIN_PERCENT',
	'addICRToTroves',
	'calculateMinCollateral',
	'calculateRedemptionOutput',
	'canSubmitRedemption',
	'clampUrgentSlippage',
	'planRedemption',
	'redemptionRateToPercent',
	'selectOptimalTroves',
	'selectTrovesById',
	'shortenTroveId',
	'simulationFor',
	'sortByRedeemableValue'
];

const LEGACY = ['LegacyTrove', 'legacyCloseBlocker'];

const STABILITY_POOL = ['poolShare', 'previewSpChange'];

const INTERIM: Record<string, string[]> = {
	rules: [...LOAN_RISK, ...LEVERAGE, ...REDEMPTION, ...LEGACY, ...STABILITY_POOL],
	deployment: [
		'BRANCHES',
		'findBranch',
		'isLegacyCheckEnabled',
		'isSboldEnabled',
		'isWethBranch',
		'isYboldEnabled',
		'yboldLink'
	],
	environment: ['ConfigValue', 'aboutEnvironment', 'contractsCommitUrl'],
	explorer: [
		'getAddressExplorerUrl',
		'getAllTroveExplorerLinks',
		'getSafeTxUrl',
		'getTroveNftExplorerUrl',
		'getTxExplorerUrl'
	]
};

const allowed = new Set(
	Object.entries(INTERIM).flatMap(([file, names]) =>
		names.map((name) => `${INTERNALS}/protocol/${file}.ts#${name}`)
	)
);

/** The file inside internals that `specifier`, written in `file`, reaches, or null */
function internalsTarget(file: string, specifier: string): string | null {
	const path = specifier.startsWith('#lib/')
		? join('src/lib', specifier.slice('#lib/'.length))
		: specifier.startsWith('.')
			? normalize(join(dirname(file), specifier))
			: null;
	if (path === null) return null;
	if (path !== INTERNALS && !path.startsWith(`${INTERNALS}/`)) return null;
	return path.replace(/\.js$/, '.ts');
}

/**
 * What a source imports, as [specifier, name]: each name of a `{ }` import
 * (type-only or aliased too), and `*` for a default or namespace import
 */
function importedNames(source: string): [string, string][] {
	const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	const names: [string, string][] = [];

	for (const match of code.matchAll(
		/\b(?:import|export)\s+(?:type\s+)?([^;'"]*?)\s*from\s*['"]([^'"]+)['"]/g
	)) {
		const [, clause, specifier] = match as unknown as [string, string, string];
		const braced = /\{([^}]*)\}/.exec(clause);
		if (!braced || clause.replace(braced[0], '').replace(/[,\s]/g, '') !== '') {
			names.push([specifier, '*']);
		}
		for (const part of braced?.[1]?.split(',') ?? []) {
			const name = part
				.trim()
				.replace(/^type\s+/, '')
				.split(/\s+as\s+/)[0];
			if (name) names.push([specifier, name]);
		}
	}
	// A bare `import 'x'` or a dynamic import() names nothing, so it names everything
	for (const match of code.matchAll(/\bimport\s*(?:\(\s*)?['"]([^'"]+)['"]/g)) {
		names.push([match[1]!, '*']);
	}

	return names;
}

/** Every import of internals from a route or a component: the file, the specifier, and `target#name` */
const pageImports = [...sources('src/routes'), ...sources('src/lib/components')].flatMap((file) =>
	importedNames(readFileSync(file, 'utf8')).flatMap(([specifier, name]) => {
		const target = internalsTarget(file, specifier);
		return target ? [{ file, specifier, name, key: `${target}#${name}` }] : [];
	})
);

describe('lib/internals', () => {
	it('is imported by no route and no component, bar the interim list', () => {
		const violations = pageImports
			.filter(({ key }) => !allowed.has(key))
			.map(({ file, specifier, name }) => `${file} imports ${name} from ${specifier}`);

		expect(violations).toEqual([]);
	});

	// An entry nothing imports any more is a door left open
	it('keeps the interim list to names a page still imports', () => {
		const imported = new Set(pageImports.map(({ key }) => key));

		expect([...allowed].filter((key) => !imported.has(key))).toEqual([]);
	});
});
