// Puts the positions the Sepolia journeys act as on Sepolia, for real, from
// the fixture key in .env.sepolia (SEPOLIA_FIXTURE_KEY): a wstETH loan for
// BOLD, that BOLD in all three stability pools, and two delegates (batch
// managers on the ETH branch, from keys derived from the fixture key, funded
// by it for their gas). Run by hand, after
// `bun run sepolia:env` and once the key's address holds Sepolia ETH:
// `bun run sepolia:fixtures`. It does only what is missing, so running it
// again is safe, and it is how the positions are made again when Sepolia's
// state takes them away (anyone may set its test prices, and so liquidate the
// loan). The journeys never send, so a run of them leaves the positions as
// they are.
//
// wstETH comes from its faucet (100 a day per account). The loan's gas
// compensation, 0.0375 WETH, is wrapped from the key's ETH: Sepolia's WETH has
// no faucet.

import { readFileSync } from 'fs';
import {
	concat,
	createPublicClient,
	createWalletClient,
	erc20Abi,
	formatEther,
	http,
	keccak256,
	parseAbi,
	parseEther,
	stringToHex,
	type Address,
	type Hex
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { BorrowerOperations } from '../../src/lib/internals/abi/BorrowerOperations';
import { StabilityPool } from '../../src/lib/internals/abi/StabilityPool';

const env: Record<string, string> = Object.fromEntries(
	readFileSync('.env.sepolia', 'utf8')
		.split('\n')
		.filter((line) => /^[A-Z0-9_]+=/.test(line))
		.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()])
);
if (env.PUBLIC_CHAIN_ID !== String(sepolia.id)) throw new Error('.env.sepolia is not for Sepolia');
if (!env.SEPOLIA_FIXTURE_KEY) throw new Error('No SEPOLIA_FIXTURE_KEY in .env.sepolia');

const account = privateKeyToAccount(env.SEPOLIA_FIXTURE_KEY as Hex);
const transport = http(env.PUBLIC_CHAIN_RPC_URL);
const client = createPublicClient({ chain: sepolia, transport });
const wallet = createWalletClient({ account, chain: sepolia, transport });

const addr = (name: string) => env[name] as Address;
const WSTETH_BRANCH = 1;
const GAS_COMPENSATION = parseEther('0.0375');
// The loan: all of a day's faucet wstETH against 6,000 BOLD, far above any
// ratio the branch asks at the test price of about 2,000
const LOAN = { coll: parseEther('100'), debt: parseEther('6000'), rate: parseEther('0.05') };
// What each stability pool holds of the fixture's: small, so the collateral a
// journey's liquidation pays out is less than the pool really holds
const DEPOSIT = parseEther('1000');

const faucetAbi = parseAbi(['function tap()', 'function deposit() payable']);
const troveNftAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);

async function send(
	label: string,
	request: Parameters<typeof wallet.writeContract>[0],
	by: typeof wallet = wallet
) {
	const hash = await by.writeContract(request);
	const receipt = await client.waitForTransactionReceipt({ hash });
	if (receipt.status !== 'success') throw new Error(`${label}: reverted (${hash})`);
	console.log(`  ${label}: ${hash}`);
}

async function balanceOf(token: Address, owner: Address = account.address) {
	return client.readContract({
		address: token,
		abi: erc20Abi,
		functionName: 'balanceOf',
		args: [owner]
	});
}

async function approve(token: Address, spender: Address, amount: bigint, label: string) {
	const allowance = await client.readContract({
		address: token,
		abi: erc20Abi,
		functionName: 'allowance',
		args: [account.address, spender]
	});
	if (allowance >= amount) return;
	await send(label, {
		address: token,
		abi: erc20Abi,
		functionName: 'approve',
		args: [spender, amount]
	} as never);
}

async function ensureLoan() {
	const nft = addr(`PUBLIC_COLL_${WSTETH_BRANCH}_CONTRACT_TROVE_NFT`);
	const held = await client.readContract({
		address: nft,
		abi: troveNftAbi,
		functionName: 'balanceOf',
		args: [account.address]
	});
	if (held > 0n) {
		console.log('wstETH loan: already open');
		return;
	}
	console.log('wstETH loan: opening');
	// Its gas deposit is wrapped from the key's ETH
	if ((await client.getBalance({ address: account.address })) < parseEther('0.04')) {
		throw new Error(`Send at least 0.04 Sepolia ETH to ${account.address}, then run this again`);
	}
	const wsteth = addr(`PUBLIC_COLL_${WSTETH_BRANCH}_CONTRACT_COLL_TOKEN`);
	const weth = addr('PUBLIC_CONTRACT_WETH');
	const borrowerOperations = addr(`PUBLIC_COLL_${WSTETH_BRANCH}_CONTRACT_BORROWER_OPERATIONS`);
	if ((await balanceOf(wsteth)) < LOAN.coll) {
		await send('tap wstETH', { address: wsteth, abi: faucetAbi, functionName: 'tap' } as never);
	}
	if ((await balanceOf(weth)) < GAS_COMPENSATION) {
		await send('wrap the gas compensation', {
			address: weth,
			abi: faucetAbi,
			functionName: 'deposit',
			value: GAS_COMPENSATION
		} as never);
	}
	await approve(wsteth, borrowerOperations, LOAN.coll, 'approve wstETH');
	await approve(weth, borrowerOperations, GAS_COMPENSATION, 'approve WETH');
	const zero = '0x0000000000000000000000000000000000000000';
	await send('open the loan', {
		address: borrowerOperations,
		abi: BorrowerOperations,
		functionName: 'openTrove',
		// Owner, index, coll, debt, no hints, rate, a generous upfront-fee cap, no managers
		args: [
			account.address,
			0n,
			LOAN.coll,
			LOAN.debt,
			0n,
			0n,
			LOAN.rate,
			parseEther('1000'),
			zero,
			zero,
			zero
		]
	} as never);
}

async function ensureDeposits() {
	for (const branchId of [0, 1, 2]) {
		const pool = addr(`PUBLIC_COLL_${branchId}_CONTRACT_STABILITY_POOL`);
		const deposit = await client.readContract({
			address: pool,
			abi: StabilityPool,
			functionName: 'getCompoundedBoldDeposit',
			args: [account.address]
		});
		if (deposit >= (DEPOSIT * 9n) / 10n) {
			console.log(`pool ${branchId}: holds ${formatEther(deposit)} BOLD already`);
			continue;
		}
		console.log(`pool ${branchId}: depositing`);
		await send(`deposit in pool ${branchId}`, {
			address: pool,
			abi: StabilityPool,
			functionName: 'provideToSP',
			args: [DEPOSIT - deposit, false]
		} as never);
	}
}

// The delegates: each a batch manager on the ETH branch, under its own key,
// derived from the fixture key so it is the same account every run. Two, so a
// loan in one's batch can switch to the other. Rates and fees within the
// protocol's limits (a fee of at most 10%, a change period of at least an hour)
const DELEGATES = [
	{ label: 'delegate 1', rate: parseEther('0.06'), fee: parseEther('0.005') },
	{ label: 'delegate 2', rate: parseEther('0.08'), fee: parseEther('0.01') }
];
// What each delegate is sent for its gas, which costs next to nothing on Sepolia
const DELEGATE_GAS = parseEther('0.0002');
const ETH_BRANCH = 0;

async function ensureDelegates() {
	const borrowerOperations = addr(`PUBLIC_COLL_${ETH_BRANCH}_CONTRACT_BORROWER_OPERATIONS`);
	for (const { label, rate, fee } of DELEGATES) {
		const key = keccak256(concat([env.SEPOLIA_FIXTURE_KEY as Hex, stringToHex(label)]));
		const delegate = privateKeyToAccount(key);
		const registered = await client.readContract({
			address: borrowerOperations,
			abi: BorrowerOperations,
			functionName: 'getInterestBatchManager',
			args: [delegate.address]
		});
		if (registered.maxInterestRate > 0n) {
			console.log(`${label} ${delegate.address}: registered already`);
			continue;
		}
		console.log(`${label} ${delegate.address}: registering`);
		if ((await client.getBalance({ address: delegate.address })) < DELEGATE_GAS) {
			const hash = await wallet.sendTransaction({ to: delegate.address, value: DELEGATE_GAS });
			await client.waitForTransactionReceipt({ hash });
		}
		await send(
			`register ${label}`,
			{
				address: borrowerOperations,
				abi: BorrowerOperations,
				functionName: 'registerBatchManager',
				// Rates from 1% to 20%, starting at `rate`; the fee; an hour between changes
				args: [parseEther('0.01'), parseEther('0.2'), rate, fee, 3600n]
			} as never,
			createWalletClient({ account: delegate, chain: sepolia, transport })
		);
	}
}

const eth = await client.getBalance({ address: account.address });
console.log(`fixture account ${account.address}: ${formatEther(eth)} Sepolia ETH`);
await ensureLoan();
await ensureDeposits();
await ensureDelegates();
console.log('fixtures in place');
