import { describe, it, expect, vi } from 'vitest';
import { isAddress } from 'viem';
import {
	contractAddress,
	encodingSendChecked,
	encodingWrite,
	placeholderContracts,
	realAbi
} from '../../mocks/realAbis.js';

/**
 * The flow tests rely on these to fail a flow that names a function the
 * contract doesn't have, or passes the wrong arguments (backlog N37). Each
 * case here is one of those, so the helper can't quietly stop checking.
 */

const OWNER = contractAddress('Owner');
const SPENDER = contractAddress('Spender');

function write() {
	const inner = vi.fn(async () => '0xhash');
	return { inner, send: encodingWrite(inner) };
}

describe('encodingWrite', () => {
	it('passes a call that matches the ABI through to the mock', async () => {
		const { inner, send } = write();
		const parameters = {
			abi: realAbi('BoldToken'),
			functionName: 'approve',
			args: [SPENDER, 5n]
		};

		expect(await send({}, parameters)).toBe('0xhash');
		expect(inner).toHaveBeenCalledWith({}, parameters);
	});

	it.each([
		['a function the ABI does not have', 'approves', [SPENDER, 5n]],
		['too few arguments', 'approve', [SPENDER]],
		['too many arguments', 'approve', [SPENDER, 5n, 6n]],
		['an address that is not one', 'approve', ['0xSpender', 5n]],
		['an amount that is not a number', 'approve', [SPENDER, 'five']]
	])('rejects %s, without reaching the mock', (_, functionName, args) => {
		const { inner, send } = write();

		expect(() => send({}, { abi: realAbi('BoldToken'), functionName, args })).toThrow();
		expect(inner).not.toHaveBeenCalled();
	});

	it('rejects a call whose ABI is empty', () => {
		const { send } = write();

		expect(() => send({}, { abi: [], functionName: 'approve', args: [SPENDER, 5n] })).toThrow();
	});
});

describe('encodingSendChecked', () => {
	it('checks the call the same way', () => {
		const inner = vi.fn();
		const send = encodingSendChecked(inner);

		send({ abi: realAbi('BoldToken'), functionName: 'transfer', args: [OWNER, 1n] });
		expect(inner).toHaveBeenCalledTimes(1);
		expect(() =>
			send({ abi: realAbi('BoldToken'), functionName: 'transfers', args: [OWNER, 1n] })
		).toThrow();
		expect(inner).toHaveBeenCalledTimes(1);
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
