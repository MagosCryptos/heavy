// Staking LQTY with a permit (decision P11), as a fresh key that every
// eth_call sees holding 5,000 LQTY. The test wallet signs typed data with
// that key, or with another one, and records the transaction it is asked
// to send.

import {
	createPublicClient,
	decodeFunctionData,
	encodeAbiParameters,
	encodeFunctionData,
	http,
	keccak256,
	numberToHex,
	parseAbi,
	toFunctionSelector,
	type Hex
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import {
	test,
	expect,
	env,
	RPC_URL,
	installTestWallet,
	connect,
	overrideState,
	sent,
	signed,
	type TypedData
} from './fixtures';

const WAD = 10n ** 18n;
const LQTY = env.PUBLIC_CONTRACT_LQTY_TOKEN!.toLowerCase() as Hex;
const GOVERNANCE = env.PUBLIC_CONTRACT_GOVERNANCE!.toLowerCase() as Hex;
const client = createPublicClient({
	transport: http(RPC_URL, { retryCount: 4, retryDelay: 2000 })
});
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)']);
const governance = parseAbi([
	'function deriveUserProxyAddress(address) view returns (address)',
	'struct PermitParams { address owner; address spender; uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }',
	'function depositLQTYViaPermit(uint256 _lqtyAmount, PermitParams _permitParams)'
]);

// LQTY's balances mapping: its storage index, found once by overriding each
// candidate slot until balanceOf reads the value back
let balancesIndex: bigint | null = null;

const slotOf = (holder: Hex, index: bigint) =>
	keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [holder, index]));

async function balanceSlot(holder: Hex): Promise<Hex> {
	for (let index = 0n; balancesIndex === null && index < 12n; index++) {
		const { data } = await client.call({
			to: LQTY,
			data: encodeFunctionData({ abi: erc20, functionName: 'balanceOf', args: [holder] }),
			stateOverride: [
				{
					address: LQTY,
					stateDiff: [{ slot: slotOf(holder, index), value: numberToHex(7n, { size: 32 }) }]
				}
			]
		});
		if (data && BigInt(data) === 7n) balancesIndex = index;
	}
	if (balancesIndex === null) throw new Error('LQTY balance slot not found');
	return slotOf(holder, balancesIndex);
}

// Signs whatever typed data the app asks for, as `key`
function signer(key: PrivateKeyAccount) {
	return async ({ domain, types, primaryType, message }: TypedData) => {
		const { EIP712Domain: _, ...rest } = types;
		const fields = rest[primaryType]!;
		const values = Object.fromEntries(
			Object.entries(message).map(([name, value]) => [
				name,
				fields.find((f) => f.name === name)?.type.startsWith('uint')
					? BigInt(value as string)
					: value
			])
		);
		return key.signTypedData({
			domain: { ...domain, chainId: Number(domain.chainId) },
			types: rest,
			primaryType,
			message: values
		} as Parameters<PrivateKeyAccount['signTypedData']>[0]);
	};
}

async function openStake(
	context: Parameters<typeof installTestWallet>[0],
	page: Parameters<typeof connect>[0],
	owner: PrivateKeyAccount,
	signingKey: PrivateKeyAccount
) {
	const slot = await balanceSlot(owner.address);
	await overrideState(context, {
		[LQTY]: { stateDiff: { [slot]: numberToHex(5000n * WAD, { size: 32 }) } }
	});
	await installTestWallet(context, owner.address, { signTypedData: signer(signingKey) });
	await page.goto('stake/stake/');
	await connect(page);
	await expect(page.locator('main')).toContainText('5,000');
}

test('a plain wallet signs a permit and stakes in one transaction', async ({
	watched: page,
	context
}) => {
	const owner = privateKeyToAccount(generatePrivateKey());
	await openStake(context, page, owner, owner);
	const proxy = await client.readContract({
		address: GOVERNANCE,
		abi: governance,
		functionName: 'deriveUserProxyAddress',
		args: [owner.address]
	});

	await page.getByLabel('Amount to Stake').fill('1234');
	await page.getByRole('button', { name: 'Stake LQTY', exact: true }).click();
	await expect.poll(async () => (await sent(page)).length).toBe(1);

	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('Sign & stake');
	await expect(dialog).not.toContainText('Approve LQTY');
	const [typed] = await signed(page);
	expect(typed!.domain).toMatchObject({ name: 'LQTY', version: '1', verifyingContract: LQTY });
	expect(Number(typed!.domain.chainId)).toBe(1);
	expect(String(typed!.message.spender).toLowerCase()).toBe(proxy.toLowerCase());
	expect(BigInt(typed!.message.value as string)).toBe(1234n * WAD);

	const [tx] = await sent(page);
	expect(tx!.to.toLowerCase()).toBe(GOVERNANCE);
	expect(
		tx!.data.startsWith(
			toFunctionSelector(
				'depositLQTYViaPermit(uint256,(address,address,uint256,uint256,uint8,bytes32,bytes32))'
			)
		)
	).toBe(true);
	const { args } = decodeFunctionData({ abi: governance, data: tx!.data });
	expect(args![0]).toBe(1234n * WAD);
	expect(BigInt((args![1] as { deadline: bigint }).deadline)).toBe(
		BigInt(typed!.message.deadline as string)
	);
});

test('a permit signed by another key is refused before the wallet sends', async ({
	watched: page,
	context
}) => {
	const owner = privateKeyToAccount(generatePrivateKey());
	await openStake(context, page, owner, privateKeyToAccount(generatePrivateKey()));

	await page.getByLabel('Amount to Stake').fill('100');
	await page.getByRole('button', { name: 'Stake LQTY', exact: true }).click();

	await expect(page.getByRole('dialog')).toContainText("The permit signature wasn't accepted.");
	expect(await sent(page)).toEqual([]);
});
