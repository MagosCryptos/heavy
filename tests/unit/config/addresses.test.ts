import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import {
	checkContractAddresses,
	contractAddressCheck,
	readDeployment,
	type Deployment
} from '../../../src/config/addresses.ts';

/** .env.example as a map, the template new deployments copy */
function exampleEnv(): Record<string, string> {
	return Object.fromEntries(
		readFileSync('.env.example', 'utf8')
			.split('\n')
			.filter((line) => /^PUBLIC_[A-Z0-9_]+=/.test(line))
			.map((line) => {
				const i = line.indexOf('=');
				return [line.slice(0, i), line.slice(i + 1).trim()];
			})
	);
}

const mainnet = readDeployment(1)!;

describe('checkContractAddresses', () => {
	it('passes .env.example against the mainnet deployment file', () => {
		expect(checkContractAddresses(exampleEnv(), mainnet)).toEqual([]);
	});

	it('names an address that differs from the deployment', () => {
		const env = {
			...exampleEnv(),
			PUBLIC_COLL_1_CONTRACT_BORROWER_OPERATIONS: '0x1111111111111111111111111111111111111111'
		};
		const problems = checkContractAddresses(env, mainnet);
		expect(problems).toHaveLength(1);
		expect(problems[0]).toMatch(
			/^PUBLIC_COLL_1_CONTRACT_BORROWER_OPERATIONS: 0x1111.* doesn't match the deployment's 0xa741a32f9dcfe6adba088fd0f97e90742d7d5da3$/
		);
	});

	it('ignores letter case', () => {
		const env = exampleEnv();
		env.PUBLIC_CONTRACT_BOLD_TOKEN = env
			.PUBLIC_CONTRACT_BOLD_TOKEN!.toUpperCase()
			.replace('0X', '0x');
		expect(checkContractAddresses(env, mainnet)).toEqual([]);
	});

	it('flags a missing address, a malformed one and a governance mismatch', () => {
		const env = {
			...exampleEnv(),
			PUBLIC_CONTRACT_WETH: '',
			PUBLIC_COLL_2_CONTRACT_PRICE_FEED: '0x123',
			PUBLIC_CONTRACT_LQTY_STAKING: '0x2222222222222222222222222222222222222222'
		};
		const problems = checkContractAddresses(env, mainnet);
		expect(problems).toEqual([
			expect.stringMatching(/^PUBLIC_CONTRACT_LQTY_STAKING: .* doesn't match/),
			expect.stringMatching(/^PUBLIC_CONTRACT_WETH: not set/),
			expect.stringMatching(/^PUBLIC_COLL_2_CONTRACT_PRICE_FEED: "0x123" is not an address/)
		]);
	});

	it('flags a collateral id that is not the deployment branch', () => {
		const env = { ...exampleEnv(), PUBLIC_COLL_1_TOKEN_ID: 'RETH' };
		expect(checkContractAddresses(env, mainnet)).toEqual([
			"PUBLIC_COLL_1_TOKEN_ID: RETH, but the deployment's branch 1 is wstETH"
		]);
	});

	it('refuses a contract variable the check does not cover', () => {
		const env = {
			...exampleEnv(),
			PUBLIC_CONTRACT_NEW_HELPER: '0x3333333333333333333333333333333333333333'
		};
		expect(checkContractAddresses(env, mainnet)).toEqual([
			expect.stringMatching(/^PUBLIC_CONTRACT_NEW_HELPER: not covered/)
		]);
	});

	// config/sbold.ts pins K3 Capital's vault for mainnet
	it('refuses another address for sBOLD on a chain that pins it, in any case', () => {
		const base = exampleEnv();
		const other = '0x1111111111111111111111111111111111111111';
		expect(checkContractAddresses({ ...base, PUBLIC_CONTRACT_SBOLD: other }, mainnet)).toEqual([
			`PUBLIC_CONTRACT_SBOLD: ${other} isn't K3 Capital's sBOLD (0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11)`
		]);
		expect(
			checkContractAddresses(
				{ ...base, PUBLIC_CONTRACT_SBOLD: '0x50bd66d59911f5e086ec87ae43c811e0d059dd11' },
				mainnet
			)
		).toEqual([]);
	});

	it('takes any address for sBOLD on a chain with no pin', () => {
		const env = {
			...exampleEnv(),
			PUBLIC_CHAIN_ID: '31337',
			PUBLIC_CONTRACT_SBOLD: '0x1111111111111111111111111111111111111111'
		};
		expect(checkContractAddresses(env, mainnet)).toEqual([]);
	});

	it('checks that sBOLD, when set, is an address', () => {
		const base = exampleEnv();
		expect(
			checkContractAddresses(
				{ ...base, PUBLIC_CONTRACT_SBOLD: '0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11' },
				mainnet
			)
		).toEqual([]);
		expect(checkContractAddresses({ ...base, PUBLIC_CONTRACT_SBOLD: 'sbold' }, mainnet)).toEqual([
			'PUBLIC_CONTRACT_SBOLD: "sbold" is not an address'
		]);
	});

	it('reports what the deployment file lacks', () => {
		const { governance: _governance, ...partial }: Deployment = mainnet;
		expect(checkContractAddresses(exampleEnv(), partial)).toEqual([
			'PUBLIC_CONTRACT_GOVERNANCE: the deployment file has no address for it',
			'PUBLIC_CONTRACT_LQTY_STAKING: the deployment file has no address for it',
			'PUBLIC_CONTRACT_LQTY_TOKEN: the deployment file has no address for it'
		]);
	});
});

describe('readDeployment', () => {
	it('reads the published file for a chain, and null for a chain without one', () => {
		expect(mainnet.branches.map((b) => b.collSymbol)).toEqual(['WETH', 'wstETH', 'rETH']);
		expect(readDeployment(31337)).toBeNull();
	});

	it('fails when the submodule is not checked out', () => {
		expect(() => readDeployment(1, '/nonexistent')).toThrow(/git submodule update --init/);
	});
});

describe('contractAddressCheck plugin', () => {
	function runBuildStart(env: Record<string, string>) {
		const plugin = contractAddressCheck(env);
		const context = {
			error: vi.fn((message: string) => {
				throw new Error(message);
			}),
			warn: vi.fn()
		};
		const buildStart = plugin.buildStart as unknown as (this: typeof context) => void;
		let thrown: unknown = null;
		try {
			buildStart.call(context);
		} catch (error) {
			thrown = error;
		}
		return { context, thrown };
	}

	it('lets a matching build through', () => {
		const { context, thrown } = runBuildStart(exampleEnv());
		expect(thrown).toBeNull();
		expect(context.error).not.toHaveBeenCalled();
	});

	it('stops the build on a mismatch, listing every problem', () => {
		const { thrown } = runBuildStart({
			...exampleEnv(),
			PUBLIC_CONTRACT_GOVERNANCE: '0x4444444444444444444444444444444444444444'
		});
		expect(String(thrown)).toMatch(/don't match submodules\/bold\/contracts\/addresses\/1\.json/);
		expect(String(thrown)).toMatch(/PUBLIC_CONTRACT_GOVERNANCE: 0x4444/);
	});

	it('only warns on a chain the protocol has no deployment file for', () => {
		const { context, thrown } = runBuildStart({ ...exampleEnv(), PUBLIC_CHAIN_ID: '31337' });
		expect(thrown).toBeNull();
		expect(context.warn).toHaveBeenCalledWith(expect.stringMatching(/chain 31337/));
	});
});
