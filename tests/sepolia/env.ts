// Writes .env.sepolia, which `bun run build:sepolia` builds the app with and
// the journeys under tests/codecept/sepolia/ read: the protocol's Sepolia
// deployment (submodules/bold/contracts/addresses/11155111.json, the file the
// build checks the addresses against) and the settings the reference frontend
// gives Sepolia (submodules/bold/frontend/app/.env). Run it again after the
// submodule moves: `bun run sepolia:env`.
//
// From .env it takes the WalletConnect project id and the subgraph gateway
// key, which serves the Sepolia subgraph too. Vite reads .env beneath
// .env.sepolia, so every PUBLIC_ variable .env sets is set here as well, or the
// script stops: a mainnet value would otherwise slip into the Sepolia build.
// The fixtures' key (SEPOLIA_FIXTURE_KEY, see fixtures.ts) is kept as it was.

import { existsSync, readFileSync, writeFileSync } from 'fs';
import { BRANCH_KEYS, PROTOCOL_VARS, readDeployment } from '../../src/config/addresses.ts';

const SEPOLIA = 11155111;
// The reference frontend's Sepolia subgraph, on The Graph's gateway
const SUBGRAPH_ID = 'B1NbqNbsacKwbdmepR85Df9PqfT7e1KESJf1awiiC79M';
const API = 'https://api.liquity.org/v2';
const TOKEN_IDS = ['ETH', 'WSTETH', 'RETH'];

function readEnvFile(file: string): Record<string, string> {
	if (!existsSync(file)) return {};
	return Object.fromEntries(
		readFileSync(file, 'utf8')
			.split('\n')
			.filter((line) => /^[A-Z0-9_]+=/.test(line))
			.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()])
	);
}

const deployment = readDeployment(SEPOLIA);
if (!deployment) throw new Error(`No deployment file for chain ${SEPOLIA} in the submodule`);
const mainnet = readEnvFile('.env');
const previous = readEnvFile('.env.sepolia');

const subgraph = mainnet.PUBLIC_SUBGRAPH_URL
	? mainnet.PUBLIC_SUBGRAPH_URL.replace(/\/subgraphs\/id\/\w+/, `/subgraphs/id/${SUBGRAPH_ID}`)
	: '';

const values: Record<string, string> = {
	PUBLIC_WALLET_CONNECT_PROJECT_ID: mainnet.PUBLIC_WALLET_CONNECT_PROJECT_ID ?? '',
	PUBLIC_SUBGRAPH_URL: subgraph,
	PUBLIC_KNOWN_DELEGATES_URL: `${API}/known-delegates/sepolia.json`,
	PUBLIC_KNOWN_INITIATIVES_URL: `${API}/known-initiatives/sepolia.json`,
	// The reference frontend has none for Sepolia
	PUBLIC_LIQUITY_GOVERNANCE_URL: '',
	PUBLIC_LIQUITY_STATS_URL: `${API}/testnet/sepolia.json`,
	PUBLIC_AIRDROP_VAULTS_URL: `${API}/airdrop-vaults/sepolia.json`,
	PUBLIC_CHAIN_ID: String(SEPOLIA),
	PUBLIC_CHAIN_NAME: 'Sepolia',
	PUBLIC_CHAIN_RPC_URL: 'https://ethereum-sepolia-rpc.publicnode.com',
	PUBLIC_CHAIN_WS_URL: 'wss://ethereum-sepolia-rpc.publicnode.com',
	PUBLIC_CHAIN_CURRENCY: 'Ether|ETH|18',
	PUBLIC_CHAIN_BLOCK_EXPLORER: 'Etherscan Sepolia|https://sepolia.etherscan.io',
	// No sBOLD, yBOLD or V2-Legacy on Sepolia; the Safe service's Sepolia host
	// isn't in the CSP, so Safes are refused as with no service configured
	PUBLIC_CONTRACT_SBOLD: '',
	PUBLIC_YBOLD_ENABLED: '',
	PUBLIC_YBOLD_URL: '',
	PUBLIC_LEGACY_CHECK: 'false',
	PUBLIC_SAFE_API_URL: '',
	PUBLIC_DATA_SOURCES_ANY_HOST: ''
};
for (const [name, read] of Object.entries(PROTOCOL_VARS)) {
	values[name] = String(read(deployment));
}
deployment.branches.forEach((branch, i) => {
	values[`PUBLIC_COLL_${i}_TOKEN_ID`] = TOKEN_IDS[i]!;
	for (const [suffix, key] of Object.entries(BRANCH_KEYS)) {
		values[`PUBLIC_COLL_${i}_CONTRACT_${suffix}`] = branch[key]!;
	}
});

const leaking = Object.keys(mainnet).filter((key) => key.startsWith('PUBLIC_') && !(key in values));
if (leaking.length) {
	throw new Error(
		`.env sets ${leaking.join(', ')}, which this script doesn't: add a Sepolia value`
	);
}

const lines = [
	'# Written by tests/sepolia/env.ts (bun run sepolia:env); edits are lost when it runs again.',
	'# Holds a private key and the subgraph gateway key: never commit it.',
	`SEPOLIA_FIXTURE_KEY=${previous.SEPOLIA_FIXTURE_KEY ?? ''}`,
	...Object.entries(values).map(([key, value]) => `${key}=${value}`)
];
writeFileSync('.env.sepolia', `${lines.join('\n')}\n`);
console.log(`.env.sepolia: ${Object.keys(values).length} variables for chain ${SEPOLIA}`);
