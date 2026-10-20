import { describe, it, expect } from 'vitest';
import { keccak256, toBytes } from 'viem';
import { findSafeExecution } from '#lib/internals/web3/wallet/safeExecution.js';

const SAFE = '0x5637a7552003411c8953Feba6E38951a32Ab9c49';
const SAFE_TX_HASH = '0x' + 'aa'.repeat(32);
const PAYMENT = '0'.repeat(64);
const success = keccak256(toBytes('ExecutionSuccess(bytes32,uint256)'));
const failure = keccak256(toBytes('ExecutionFailure(bytes32,uint256)'));

describe('findSafeExecution', () => {
	it('reads both event layouts, by the event signatures', () => {
		// 1.4.1: txHash indexed
		expect(
			findSafeExecution(
				[{ address: SAFE, topics: [success, SAFE_TX_HASH], data: '0x' + PAYMENT }],
				SAFE,
				SAFE_TX_HASH
			)
		).toBe('success');
		// 1.3.0: txHash first in the data
		expect(
			findSafeExecution(
				[{ address: SAFE, topics: [failure], data: SAFE_TX_HASH + PAYMENT }],
				SAFE,
				SAFE_TX_HASH
			)
		).toBe('failure');
	});

	it('ignores case in addresses and hashes', () => {
		const log = {
			address: SAFE.toLowerCase(),
			topics: [
				success.toUpperCase().replace('0X', '0x'),
				SAFE_TX_HASH.toUpperCase().replace('0X', '0x')
			],
			data: '0x' + PAYMENT
		};
		expect(findSafeExecution([log], SAFE, SAFE_TX_HASH)).toBe('success');
	});

	it('is missing for other events, other Safes and short data', () => {
		const transfer = keccak256(toBytes('Transfer(address,address,uint256)'));
		expect(
			findSafeExecution(
				[
					{ address: SAFE, topics: [transfer, SAFE_TX_HASH], data: '0x' },
					{
						address: '0x0000000000000000000000000000000000000001',
						topics: [success, SAFE_TX_HASH],
						data: '0x'
					},
					{ address: SAFE, topics: [success], data: '0x1234' }
				],
				SAFE,
				SAFE_TX_HASH
			)
		).toBe('missing');
	});
});
