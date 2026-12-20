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

	// A Safe whose owner executed at once answers with the hash of the
	// executing transaction, which no event names: the step was reported as
	// not executed. The Safe's own event in that very transaction counts
	describe('for an answer that is the executing transaction itself', () => {
		const TX = '0x' + '11'.repeat(32);
		const SOME_PROPOSAL = '0x' + 'bb'.repeat(32);
		const event = (topic: string, transactionHash = TX) => ({
			address: SAFE,
			topics: [topic, SOME_PROPOSAL],
			data: '0x' + PAYMENT,
			transactionHash
		});

		it("counts the Safe's execution in that transaction, whatever the case of the hash", () => {
			expect(findSafeExecution([event(success)], SAFE, TX)).toBe('success');
			expect(findSafeExecution([event(failure)], SAFE, TX)).toBe('failure');
			expect(
				findSafeExecution([event(success, '0x' + 'AB'.repeat(32))], SAFE, '0x' + 'ab'.repeat(32))
			).toBe('success');
		});

		it('counts a failure before a success, whichever comes first', () => {
			expect(findSafeExecution([event(success), event(failure)], SAFE, TX)).toBe('failure');
			expect(findSafeExecution([event(failure), event(success)], SAFE, TX)).toBe('failure');
		});

		it("is missing for another Safe's execution in it, and for the Safe's in another transaction", () => {
			const other = { ...event(success), address: '0x0000000000000000000000000000000000000001' };
			expect(findSafeExecution([other], SAFE, TX)).toBe('missing');
			// What a wrong answer of the service would name: the Safe executed
			// something, in another transaction than the wallet answered with
			expect(findSafeExecution([event(success, '0x' + '22'.repeat(32))], SAFE, TX)).toBe('missing');
		});
	});
});
