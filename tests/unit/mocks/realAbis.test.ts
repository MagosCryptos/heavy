import { describe, it, expect, vi } from 'vitest';
import { isAddress } from 'viem';
import {
	contractAddress,
	standInWriteContract,
	placeholderContracts,
	realAbi
} from '../../mocks/realAbis.js';

/**
 * The flow tests rely on these to fail a flow that names a function the
 * contract doesn't have, or passes the wrong arguments (backlog N37). Each
 * case here is one of those, so the helper can't quietly stop checking.
 */

const SPENDER = contractAddress('Spender');

function standIn() {
	const record = vi.fn(async (..._asked: unknown[]) => '0xhash');
	return { record, writeContract: standInWriteContract(record) };
}

const approve = (functionName: string, args: readonly unknown[], abi = realAbi('BoldToken')) =>
	({ abi, functionName, args }) as never;

describe('standInWriteContract', () => {
	it('passes a call that matches the ABI through to the mock, with its options only when given', async () => {
		const { record, writeContract } = standIn();
		const call = approve('approve', [SPENDER, 5n]);

		expect(await writeContract(call)).toBe('0xhash');
		await writeContract(call, { minGasHeadroom: 7n });
		expect(record.mock.calls).toEqual([[call], [call, { minGasHeadroom: 7n }]]);
	});

	it.each([
		['a function the ABI does not have', 'approves', [SPENDER, 5n]],
		['too few arguments', 'approve', [SPENDER]],
		['too many arguments', 'approve', [SPENDER, 5n, 6n]],
		['an address that is not one', 'approve', ['0xSpender', 5n]],
		['an amount that is not a number', 'approve', [SPENDER, 'five']]
	])('rejects %s, without reaching the mock', async (_, functionName, args) => {
		const { record, writeContract } = standIn();

		await expect(writeContract(approve(functionName, args))).rejects.toThrow();
		expect(record).not.toHaveBeenCalled();
	});

	it('rejects a call whose ABI is empty', async () => {
		const { writeContract } = standIn();

		await expect(writeContract(approve('approve', [SPENDER, 5n], []))).rejects.toThrow();
	});
});

describe('contractAddress', () => {
	it('is a valid address that differs by name and by branch', () => {
		const addresses = [
			contractAddress('BorrowerOperations', 0),
			contractAddress('BorrowerOperations', 1),
			contractAddress('StabilityPool', 0),
			contractAddress('LeverageWETHZapper', 0),
			contractAddress('Governance')
		];

		expect(addresses.every((address) => isAddress(address))).toBe(true);
		expect(new Set(addresses).size).toBe(addresses.length);
	});

	it('spells its label in the bytes, so a failure shows which contract it was', () => {
		const bytes = Buffer.from(contractAddress('BoldToken').slice(2), 'hex');

		expect(bytes.toString().replaceAll('\0', '')).toBe('BoldToken');
	});

	it('refuses a label longer than the 20 bytes an address holds', () => {
		expect(() => contractAddress('LeverageWETHZapper', 100)).toThrow('does not fit');
	});
});

describe('placeholderContracts', () => {
	it('hands out the real ABI of each contract under a placeholder address', () => {
		const { getBranchContract, getProtocolContract } = placeholderContracts();

		const borrowerOperations = getBranchContract(1, 'BorrowerOperations');
		expect(borrowerOperations.address).toBe(contractAddress('BorrowerOperations', 1));
		expect(borrowerOperations.abi).toBe(realAbi('BorrowerOperations'));
		expect(getProtocolContract('Governance').abi).toBe(realAbi('Governance'));
		expect(realAbi('Governance')).not.toHaveLength(0);
	});

	it('refuses a contract the app has no ABI for', () => {
		expect(() => placeholderContracts().getProtocolContract('NoSuchContract')).toThrow(
			'No ABI for "NoSuchContract"'
		);
	});
});
