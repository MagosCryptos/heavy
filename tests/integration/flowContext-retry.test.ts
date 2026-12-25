import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeFlowContext } from '../mocks/flowContext.js';
import { walletErrorsOf } from 'web3state-svelte/testing/stand-ins';
import { makeRecipe } from '../mocks/recipe.js';
import type { StateMock } from '../mocks/stateMock.js';
import { BaseError, ContractFunctionRevertedError } from 'viem';
import type { TxRequest } from '#lib/internals/recipes/types.js';
import type { DataTag } from '#lib/types/index.js';
import type { WriteContract } from 'web3state-svelte';
import { blockAt } from 'web3state-svelte/testing/stand-ins';
import { testClient } from 'web3state-svelte/testing/stand-ins';

const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TX_HASH_2 =
	'0x1111111111111111111111111111111111111111111111111111111111111111' as `0x${string}`;

let mockWaitForTransactionReceipt: ReturnType<typeof vi.fn>;
let mockGetTransactionReceipt: ReturnType<typeof vi.fn>;
let mockSimulateContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;

const ACCOUNT = '0x1234';
const OTHER_ACCOUNT = '0x5678';
const CHAIN_ID = 1;

// The context refuses to submit under a different signer or network, so the
// harness has to present a wallet that matches the request. `notifyContextChange`
// replays what the wallet state object does when the account or chain actually changes.
let walletMock: NonNullable<StateMock['wallet']>;
let notifyContextChange: () => void;

// How many transactions the chain says the account has sent, and how many of
// them are mined; and what a count of them waits for before it answers
let chainHas: { sent: number; mined: number };
let counting: Promise<void>;

const request = { recipeId: 'closeTrove', account: ACCOUNT } as unknown as TxRequest;

async function importContext() {
	const flowContext = await makeFlowContext();
	return flowContext;
}

describe('flowContext retry', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		// Default: transaction not found yet (still pending)
		mockGetTransactionReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));

		mockSimulateContract = vi.fn().mockResolvedValue({ result: undefined, request: {} });
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		chainHas = { sent: 0, mined: 0 };
		counting = Promise.resolve();
		vi.doMock('@wagmi/core', async (importOriginal) => ({
			// wagmi's own errors, real: a flow refuses a wallet with them, and the app words them by class
			...walletErrorsOf(await importOriginal<typeof import('@wagmi/core')>()),
			writeContract: mockWriteContract
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: mockWaitForTransactionReceipt,
			getBlock: async () => blockAt(1n),
			// None of the account's transactions waits to be mined, until a test says one does
			getTransactionCount: async (_config: unknown, { blockTag }: { blockTag: string }) => {
				await counting;
				return blockTag === 'pending' ? chainHas.sent : chainHas.mined;
			},
			getTransactionReceipt: mockGetTransactionReceipt,
			simulateContract: mockSimulateContract,
			getBlockNumber: vi.fn().mockResolvedValue(0n)
		}));
		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());
		walletMock = {
			address: ACCOUNT,
			chainId: CHAIN_ID,
			onContextChange: (cb: () => void) => {
				listeners.add(cb);
				return () => listeners.delete(cb);
			}
		};

		vi.doMock('#lib/internals/web3/index.js', () => ({
			wagmiConfig: { chains: [], getClient: () => testClient },
			waitForSafeTransaction: vi.fn(),
			isSafeAccount: vi.fn().mockResolvedValue(false),
			readSentTransaction: async () => null,
			CHAIN_CONFIG: { id: CHAIN_ID, name: 'Ethereum' }
		}));
		vi.doMock('#lib/state/index.js', () => ({ wallet: walletMock }) satisfies StateMock);
		// The wallet stack's config holds the connection, as it does once a
		// wallet is connected: wagmi's error for another account names its connector
		vi.doMock('#lib/internals/web3/wallet/walletStack.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/web3/wallet/walletStack.js')>()),
			loadedWalletConfig: () => ({
				state: {
					current: 'wallet',
					connections: new Map([['wallet', { connector: { name: 'Test wallet' } }]])
				}
			})
		}));
	});

	it('re-executes the failed step and completes the flow', async () => {
		const flowContext = await importContext();

		const send = vi
			.fn()
			.mockRejectedValueOnce(new Error('user rejected'))
			.mockResolvedValueOnce(MOCK_TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.error).toBe('user rejected');

		await flowContext.retry();

		expect(send).toHaveBeenCalledTimes(2);
		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.steps[0]!.status).toBe('success');
		// The failure it was retried from is no longer the step's
		expect(flowContext.flow?.steps[0]!.error).toBeUndefined();
	});

	it('does not re-execute steps that already succeeded', async () => {
		const flowContext = await importContext();

		const execute1 = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		const execute2 = vi
			.fn()
			.mockRejectedValueOnce(new Error('boom'))
			.mockResolvedValueOnce(MOCK_TX_HASH_2);

		await flowContext.startFlow(
			request,
			makeRecipe([
				{ id: 's1', label: 'Step 1', send: execute1 },
				{ id: 's2', label: 'Step 2', send: execute2 }
			])
		);

		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.currentStepIndex).toBe(1);

		await flowContext.retry();

		expect(execute1).toHaveBeenCalledTimes(1);
		expect(execute2).toHaveBeenCalledTimes(2);
		// Nor does it wait on their receipts again: one wait for step 1, one for step 2's retry
		expect(mockWaitForTransactionReceipt).toHaveBeenCalledTimes(2);
		expect(flowContext.flow?.status).toBe('success');
	});

	it('re-waits for an already-submitted transaction instead of re-submitting', async () => {
		const flowContext = await importContext();

		mockWaitForTransactionReceipt
			.mockRejectedValueOnce(new Error('timeout waiting for receipt'))
			.mockResolvedValueOnce({ status: 'success' });

		const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.steps[0]!.hash).toBe(MOCK_TX_HASH);

		await flowContext.retry();

		// The transaction was submitted once; retry only re-waited
		expect(send).toHaveBeenCalledTimes(1);
		expect(mockWaitForTransactionReceipt).toHaveBeenCalledTimes(2);
		expect(mockWaitForTransactionReceipt).toHaveBeenLastCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: MOCK_TX_HASH })
		);
		expect(flowContext.flow?.status).toBe('success');
	});

	// A step built from a DEX quote or a redemption preview sends terms fixed
	// when the flow was built. Retry sent the same ones, so the user could
	// only repeat a revert, and had to find "start over" for themselves.
	describe('a quote-bound step', () => {
		const revert = () =>
			new BaseError('The contract function reverted', {
				cause: new ContractFunctionRevertedError({
					abi: [],
					functionName: 'leverUpTrove',
					message: 'Too little received'
				})
			});

		// Through the `writeContract` the step is handed, the layer's real one,
		// whose simulation is the one that reverts
		async function sendQuoted(writeContract: WriteContract) {
			return writeContract({
				address: '0x0000000000000000000000000000000000000001',
				abi: [],
				chainId: CHAIN_ID,
				account: ACCOUNT,
				functionName: 'leverUpTrove',
				args: []
			} as never);
		}

		it('needs a fresh start, not a retry, once its simulation reverts', async () => {
			const flowContext = await importContext();
			const { onDrop } = await import('web3state-svelte/testing');
			const requote = vi.fn();
			onDrop('quotes', requote);
			mockSimulateContract.mockRejectedValue(revert());
			const send = vi.fn(sendQuoted);

			await flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Lever up', send, drops: ['quotes'] }])
			);

			expect(flowContext.flow?.status).toBe('error');
			expect(flowContext.flow?.spent).toBe(true);
			expect(flowContext.flow?.error).toContain('Start again');
			// The form behind the modal drops the quote it holds, for Start again to find a fresh one
			expect(requote).toHaveBeenCalledTimes(1);

			await flowContext.retry();

			// Nothing was simulated, let alone sent, a second time
			expect(send).toHaveBeenCalledTimes(1);
			expect(mockSimulateContract).toHaveBeenCalledTimes(1);
			expect(flowContext.flow?.status).toBe('error');
		});

		it('can still be retried when it failed for another reason', async () => {
			const flowContext = await importContext();
			const { onDrop } = await import('web3state-svelte/testing');
			const requote = vi.fn();
			onDrop('quotes', requote);
			mockSimulateContract.mockRejectedValueOnce(new BaseError('HTTP request failed'));

			await flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Lever up', send: sendQuoted, drops: ['quotes'] }])
			);
			expect(flowContext.flow?.status).toBe('error');
			expect(flowContext.flow?.spent).toBe(false);
			// The quote still holds, and Retry sends its terms again
			expect(requote).not.toHaveBeenCalled();

			await flowContext.retry();

			expect(flowContext.flow?.status).toBe('success');
		});

		// Raised by a step that checked its terms against the chain before asking
		// the wallet; sending the same ones again would only raise it again
		it('needs a fresh start when a step finds its terms have moved', async () => {
			const flowContext = await importContext();
			const { Web3TermsMovedError } = await import('web3state-svelte');
			const send = vi
				.fn()
				.mockRejectedValue(new Web3TermsMovedError('The vault would now pay less.'));

			await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Redeem', send }]));

			expect(flowContext.flow?.spent).toBe(true);
			expect(flowContext.flow?.error).toContain('The vault would now pay less.');
			await flowContext.retry();
			expect(send).toHaveBeenCalledTimes(1);
		});

		it('is retried like any step when it carries no quote', async () => {
			const flowContext = await importContext();
			mockSimulateContract.mockRejectedValueOnce(revert());

			await flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Stake', send: sendQuoted }])
			);
			expect(flowContext.flow?.spent).toBe(false);

			await flowContext.retry();

			expect(flowContext.flow?.status).toBe('success');
		});
	});

	// A wallet's answer can be lost (the request expires on the page's side)
	// and the transaction sent all the same. A new flow was held behind it; a
	// Retry asked the wallet again, and both went through (review, 2026-12-20)
	describe('a step the wallet gave no answer for', () => {
		async function unanswered() {
			const flowContext = await importContext();
			const send = vi
				.fn()
				.mockRejectedValueOnce(new Error('Request expired'))
				.mockResolvedValue(MOCK_TX_HASH);
			await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));
			expect(flowContext.flow?.status).toBe('error');
			return { flowContext, send };
		}

		it('is held behind a transaction of the account’s that waits, until it is sent anyway', async () => {
			const { flowContext, send } = await unanswered();
			chainHas = { sent: 1, mined: 0 };

			void flowContext.retry();
			await vi.waitFor(() => expect(flowContext.flow?.status).toBe('held'));
			expect(flowContext.flow?.waiting).toBe(1);
			expect(send).toHaveBeenCalledTimes(1);

			flowContext.confirm();
			await vi.waitFor(() => expect(flowContext.flow?.status).toBe('success'));
			expect(send).toHaveBeenCalledTimes(2);
		});

		// The flow stops itself, since what it counts is the account before's:
		// left on screen it said "Confirm in your wallet", with nothing to press
		it('leaves the screen when the wallet changes while its retry counts', async () => {
			const { flowContext, send } = await unanswered();
			let counted!: () => void;
			counting = new Promise((resolve) => (counted = resolve));

			void flowContext.retry();
			expect(flowContext.flow?.status).toBe('building');
			walletMock.address = OTHER_ACCOUNT;
			notifyContextChange();
			counted();
			await counting;
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(flowContext.flow).toBeNull();
			expect(send).toHaveBeenCalledTimes(1);
		});

		it('ends with the reason, to be started again, when one was mined since the wallet was asked', async () => {
			const { flowContext, send } = await unanswered();
			chainHas = { sent: 1, mined: 1 };

			await flowContext.retry();

			expect(flowContext.flow?.status).toBe('error');
			expect(flowContext.flow?.spent).toBe(true);
			expect(flowContext.flow?.error).toContain('has been mined since your wallet was asked');
			expect(send).toHaveBeenCalledTimes(1);
		});
	});

	it('is a no-op when the flow has not failed', async () => {
		const flowContext = await importContext();

		const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		expect(flowContext.flow?.status).toBe('success');

		await flowContext.retry();

		expect(send).toHaveBeenCalledTimes(1);
		expect(flowContext.flow?.status).toBe('success');
	});

	describe('execution context', () => {
		// The request names the account its arguments were built for — an open
		// passes `owner: request.account` — but a write signs with whatever
		// wallet is connected when it runs. Submitting after a switch would fund
		// one account's position with another account's collateral.
		it('refuses to submit after the account changes', async () => {
			const flowContext = await importContext();

			const first = vi.fn().mockResolvedValue(MOCK_TX_HASH);
			const second = vi.fn().mockResolvedValue(MOCK_TX_HASH_2);

			// Step 1 lands, then the user switches accounts before step 2.
			mockWaitForTransactionReceipt.mockImplementationOnce(async () => {
				walletMock.address = OTHER_ACCOUNT;
				return { status: 'success' };
			});

			await flowContext.startFlow(
				request,
				makeRecipe([
					{ id: 's1', label: 'Step 1', send: first },
					{ id: 's2', label: 'Step 2', send: second }
				])
			);

			expect(first).toHaveBeenCalledTimes(1);
			expect(second).not.toHaveBeenCalled();
			expect(flowContext.flow?.status).toBe('error');
			expect(flowContext.flow?.error).toMatch(/account changed/i);
			expect(flowContext.flow?.currentStep?.error?.name).toBe('ConnectorAccountNotFoundError');
		});

		// Said before the wallet is asked, with the error wagmi's write would
		// throw for it a moment later, so the app words one error either way
		it('refuses to submit on the wrong network', async () => {
			const flowContext = await importContext();
			walletMock.chainId = 999;

			const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);

			await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

			expect(send).not.toHaveBeenCalled();
			expect(flowContext.flow?.status).toBe('error');
			expect(flowContext.flow?.error).toMatch(/wrong network/i);
			expect(flowContext.flow?.currentStep?.error?.name).toBe('ConnectorChainMismatchError');
		});

		it('refuses to submit once the wallet disconnects', async () => {
			const flowContext = await importContext();
			walletMock.address = undefined;

			const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);

			await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

			expect(send).not.toHaveBeenCalled();
			expect(flowContext.flow?.error).toMatch(/disconnected/i);
			expect(flowContext.flow?.currentStep?.error?.name).toBe('ConnectorNotConnectedError');
		});

		// Failing at the next step boundary is too quiet when a step is already
		// confirming: the modal would look like it was still working.
		it('stops an in-flight flow the moment the wallet changes', async () => {
			const flowContext = await importContext();

			let resolveReceipt: (v: unknown) => void = () => {};
			mockWaitForTransactionReceipt.mockImplementationOnce(
				() => new Promise((r) => (resolveReceipt = r))
			);

			const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);
			const flowPromise = flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Step 1', send }])
			);

			await vi.waitFor(() => expect(send).toHaveBeenCalled());

			// The wallet changes while the receipt is still pending.
			walletMock.address = OTHER_ACCOUNT;
			notifyContextChange();

			expect(flowContext.flow?.status).toBe('error');
			expect(flowContext.flow?.error).toMatch(/changed while this transaction was in progress/i);

			// The late receipt must not resurrect the flow as a success.
			resolveReceipt({ status: 'success' });
			await flowPromise;
			expect(flowContext.flow?.status).toBe('error');
		});

		it('reports the outcome so callers can tell success from failure', async () => {
			const flowContext = await importContext();

			const ok = await flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Step 1', send: vi.fn().mockResolvedValue(MOCK_TX_HASH) }])
			);
			expect(ok).toBe(true);

			flowContext.dismiss();
			mockWaitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });
			const failed = await flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Step 1', send: vi.fn().mockResolvedValue(MOCK_TX_HASH) }])
			);
			expect(failed).toBe(false);
		});
	});

	// Pages used to refresh and clear their form on startFlow's return value,
	// which is already false when a flow completes through Retry: the header
	// kept the pre-transaction figures and the form still held the amount,
	// inviting a duplicate.
	describe('success callback', () => {
		it('runs once when the flow completes through retry', async () => {
			const flowContext = await importContext();
			const onSuccess = vi.fn();
			const send = vi
				.fn()
				.mockRejectedValueOnce(new Error('user rejected'))
				.mockResolvedValueOnce(MOCK_TX_HASH);

			const firstRun = await flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Step 1', send }]),
				{ onSuccess }
			);
			expect(firstRun).toBe(false);
			expect(onSuccess).not.toHaveBeenCalled();

			await flowContext.retry();

			expect(flowContext.flow?.status).toBe('success');
			expect(onSuccess).toHaveBeenCalledTimes(1);
		});

		it('never runs for a flow that fails and is not retried', async () => {
			const flowContext = await importContext();
			const onSuccess = vi.fn();

			await flowContext.startFlow(
				request,
				makeRecipe([
					{ id: 's1', label: 'Step 1', send: vi.fn().mockRejectedValue(new Error('nope')) }
				]),
				{ onSuccess }
			);
			flowContext.dismiss();

			expect(onSuccess).not.toHaveBeenCalled();
		});

		it('never runs for a flow dismissed before its receipt arrived', async () => {
			const flowContext = await importContext();
			const onSuccess = vi.fn();
			let resolveReceipt!: (r: { status: string }) => void;
			mockWaitForTransactionReceipt.mockReturnValueOnce(
				new Promise((resolve) => (resolveReceipt = resolve))
			);

			const flowPromise = flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Step 1', send: vi.fn().mockResolvedValue(MOCK_TX_HASH) }]),
				{ onSuccess }
			);
			await vi.waitFor(() => expect(mockWaitForTransactionReceipt).toHaveBeenCalled());
			flowContext.dismiss();
			resolveReceipt({ status: 'success' });
			await flowPromise;

			expect(onSuccess).not.toHaveBeenCalled();
		});

		it('keeps the flow successful when the callback throws', async () => {
			const flowContext = await importContext();
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

			const ok = await flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Step 1', send: vi.fn().mockResolvedValue(MOCK_TX_HASH) }]),
				{
					onSuccess: () => {
						throw new Error('refresh failed');
					}
				}
			);

			expect(ok).toBe(true);
			expect(flowContext.flow?.status).toBe('success');
			consoleError.mockRestore();
		});
	});

	// A page that starts a flow used to list what to read again; the flow's id
	// names the kinds of data it changes, and what holds them registered
	describe('invalidation', () => {
		async function importInvalidation() {
			return import('web3state-svelte/testing');
		}
		const oneStep = (invalidates: readonly DataTag[] = ['loans']) =>
			makeRecipe(
				[{ id: 's1', label: 'Step 1', send: vi.fn().mockResolvedValue(MOCK_TX_HASH) }],
				'Test Flow',
				invalidates
			);

		it('reads again what the flow changes, once it completes', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const loans = vi.fn();
			const earn = vi.fn();
			onInvalidate('loans', loans);
			onInvalidate('earn', earn);

			await flowContext.startFlow(request, oneStep());

			// The flow names loans, not stability pool deposits
			expect(loans).toHaveBeenCalledTimes(1);
			expect(earn).not.toHaveBeenCalled();
		});

		// Gas was spent, so the account's ETH is out of date: it is a value
		// that names no tag, read again after any transaction as they all are
		it('reads again what names no tag as each step is mined, the wallet balance among it', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const balance = vi.fn();
			onInvalidate(undefined, balance);

			await flowContext.startFlow(
				request,
				makeRecipe([
					{ id: 's1', label: 'Step 1', send: vi.fn().mockResolvedValue(MOCK_TX_HASH) },
					{ id: 's2', label: 'Step 2', send: vi.fn().mockResolvedValue(MOCK_TX_HASH_2) }
				])
			);

			expect(balance).toHaveBeenCalledTimes(2);
		});

		it('reads it again after a step that reverted too, and nothing the flow names', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const balance = vi.fn();
			const loans = vi.fn();
			onInvalidate(undefined, balance);
			onInvalidate('loans', loans);
			mockWaitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });

			await flowContext.startFlow(request, oneStep());

			expect(flowContext.flow?.status === 'error').toBe(true);
			expect(balance).toHaveBeenCalledTimes(1);
			expect(loans).not.toHaveBeenCalled();
		});

		// A request to the subgraph for each approval would be read for nothing
		it('leaves what the flow names for the step that changes it, when a step names none', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const loans = vi.fn();
			onInvalidate('loans', loans);
			let afterApproval = -1;

			await flowContext.startFlow(
				request,
				makeRecipe(
					[
						{
							id: 'approve',
							label: 'Approve',
							invalidates: [],
							send: vi.fn().mockResolvedValue(MOCK_TX_HASH)
						},
						{
							id: 'open',
							label: 'Open',
							send: vi.fn(async () => {
								afterApproval = loans.mock.calls.length;
								return MOCK_TX_HASH_2;
							})
						}
					],
					'Test Flow',
					['loans']
				)
			);

			expect(afterApproval).toBe(0);
			expect(loans).toHaveBeenCalledTimes(1);
		});

		it('does so when the flow completes through retry', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const loans = vi.fn();
			onInvalidate('loans', loans);
			const send = vi
				.fn()
				.mockRejectedValueOnce(new Error('user rejected'))
				.mockResolvedValueOnce(MOCK_TX_HASH);

			await flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'Step 1', send }], 'Test Flow', ['loans'])
			);
			expect(loans).not.toHaveBeenCalled();
			await flowContext.retry();

			expect(loans).toHaveBeenCalledTimes(1);
		});

		it('does not for a flow that fails', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const loans = vi.fn();
			onInvalidate('loans', loans);

			await flowContext.startFlow(
				request,
				makeRecipe([
					{ id: 's1', label: 'Step 1', send: vi.fn().mockRejectedValue(new Error('nope')) }
				])
			);
			flowContext.dismiss();

			expect(loans).not.toHaveBeenCalled();
		});

		// Its first step changed what the flow names, whether or not the rest did
		it('does for a flow that fails after a step of it mined', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const legacy = vi.fn();
			onInvalidate('legacy', legacy);

			await flowContext.startFlow(
				request,
				makeRecipe(
					[
						{ id: 'pool0', label: 'ETH pool', send: vi.fn().mockResolvedValue(MOCK_TX_HASH) },
						{
							id: 'pool1',
							label: 'wstETH pool',
							send: vi.fn().mockRejectedValue(new Error('nope'))
						}
					],
					'Test Flow',
					['legacy']
				)
			);

			expect(flowContext.flow?.status === 'error').toBe(true);
			expect(legacy).toHaveBeenCalledTimes(1);
		});

		it('does when Retry finds a step mined that its first run lost track of, and a later one fails', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const legacy = vi.fn();
			onInvalidate('legacy', legacy);
			mockWaitForTransactionReceipt.mockRejectedValueOnce(new Error('timeout'));
			mockGetTransactionReceipt.mockResolvedValueOnce({ status: 'success' });

			await flowContext.startFlow(
				request,
				makeRecipe(
					[
						{ id: 'pool0', label: 'ETH pool', send: vi.fn().mockResolvedValue(MOCK_TX_HASH) },
						{
							id: 'pool1',
							label: 'wstETH pool',
							send: vi.fn().mockRejectedValue(new Error('nope'))
						}
					],
					'Test Flow',
					['legacy']
				)
			);
			expect(legacy).not.toHaveBeenCalled();

			await flowContext.retry();

			expect(flowContext.flow?.steps[0]!.status).toBe('success');
			expect(flowContext.flow?.status === 'error').toBe(true);
			expect(legacy).toHaveBeenCalledTimes(1);
		});

		// Dismissing stops the run, not the transaction
		async function dismissBeforeReceipt(receipt: { status: string }) {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const loans = vi.fn();
			onInvalidate('loans', loans);
			let resolveReceipt!: (r: { status: string }) => void;
			mockWaitForTransactionReceipt.mockReturnValueOnce(
				new Promise((resolve) => (resolveReceipt = resolve))
			);

			const flowPromise = flowContext.startFlow(request, oneStep());
			await vi.waitFor(() => expect(mockWaitForTransactionReceipt).toHaveBeenCalled());
			flowContext.dismiss();
			expect(loans).not.toHaveBeenCalled();
			resolveReceipt(receipt);
			await expect(flowPromise).resolves.toBe(false);
			return loans;
		}

		it('does for a flow dismissed before its receipt arrived, once it lands', async () => {
			const loans = await dismissBeforeReceipt({ status: 'success' });
			expect(loans).toHaveBeenCalledTimes(1);
		});

		it('does not for one dismissed before its receipt arrived, which reverted', async () => {
			const loans = await dismissBeforeReceipt({ status: 'reverted' });
			expect(loans).not.toHaveBeenCalled();
		});

		it('does not carry one flow’s tags into the next', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const earn = vi.fn();
			const loans = vi.fn();
			onInvalidate('earn', earn);
			onInvalidate('loans', loans);

			await flowContext.startFlow(request, oneStep());
			flowContext.dismiss();
			await flowContext.startFlow(
				{ recipeId: 'earnCompound', account: ACCOUNT } as unknown as TxRequest,
				oneStep(['earn'])
			);

			// The second flow names the deposit, not the loans
			expect(earn).toHaveBeenCalledTimes(1);
			expect(loans).toHaveBeenCalledTimes(1);
		});

		it('hands the callback a promise that settles once the refreshes have', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			let release!: () => void;
			const order: string[] = [];
			onInvalidate(
				'loans',
				() =>
					new Promise<void>((resolve) => {
						release = () => {
							order.push('refreshed');
							resolve();
						};
					})
			);
			let seen!: Promise<void>;

			await flowContext.startFlow(request, oneStep(), {
				onSuccess: (refreshed) => {
					seen = refreshed.then(() => {
						order.push('callback saw it');
					});
				}
			});
			expect(order).toEqual([]);
			release();
			await seen;

			expect(order).toEqual(['refreshed', 'callback saw it']);
		});

		it('keeps the flow successful when a refresh fails', async () => {
			const flowContext = await importContext();
			const { onInvalidate } = await importInvalidation();
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			onInvalidate('loans', () => Promise.reject(new Error('read failed')));

			const ok = await flowContext.startFlow(request, oneStep());
			await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());

			expect(ok).toBe(true);
			expect(flowContext.flow?.status).toBe('success');
			consoleError.mockRestore();
		});
	});

	// Regression for the fresh-submit path. executeSteps used to discard the
	// receipt returned by waitForTransactionReceipt and mark the step
	// successful unconditionally. Because viem resolves (rather than throws)
	// on a mined revert, a reverted transaction advanced the flow and ended in
	// a success message. The retry path checked the status all along; only the
	// common path did not.
	it('fails the flow when a newly submitted transaction mines reverted', async () => {
		const flowContext = await importContext();

		mockWaitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });

		const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.steps[0]!.status).toBe('error');
		expect(flowContext.flow?.error).toMatch(/reverted/i);
	});

	it('does not run later steps when an earlier one mines reverted', async () => {
		const flowContext = await importContext();

		mockWaitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });

		const first = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		const second = vi.fn().mockResolvedValue(MOCK_TX_HASH_2);

		await flowContext.startFlow(
			request,
			makeRecipe([
				{ id: 's1', label: 'Step 1', send: first },
				{ id: 's2', label: 'Step 2', send: second }
			])
		);

		expect(first).toHaveBeenCalledTimes(1);
		expect(second).not.toHaveBeenCalled();
		expect(flowContext.flow?.status).toBe('error');
	});

	it('re-submits a transaction that mined but reverted', async () => {
		const flowContext = await importContext();

		// viem RESOLVES with the receipt for a mined revert — it does not
		// throw. So the first wait returns status 'reverted' and executeSteps
		// raises on the status check; the retry then finds the same
		// mined-reverted receipt on the stored hash and rebuilds the step.
		mockWaitForTransactionReceipt
			.mockResolvedValueOnce({ status: 'reverted' })
			.mockResolvedValueOnce({ status: 'success' });
		mockGetTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });

		const send = vi.fn().mockResolvedValueOnce(MOCK_TX_HASH).mockResolvedValueOnce(MOCK_TX_HASH_2);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));
		expect(flowContext.flow?.status).toBe('error');

		await flowContext.retry();

		// The reverted transaction can never succeed — the step was rebuilt
		// and re-submitted as a new transaction
		expect(send).toHaveBeenCalledTimes(2);
		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.steps[0]!.hash).toBe(MOCK_TX_HASH_2);
	});

	it('completes the step when the transaction turns out to have mined successfully', async () => {
		const flowContext = await importContext();

		mockWaitForTransactionReceipt
			.mockRejectedValueOnce(new Error('timeout'))
			.mockResolvedValue({ status: 'success' });
		mockGetTransactionReceipt.mockResolvedValueOnce({ status: 'success' });

		const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));
		expect(flowContext.flow?.status).toBe('error');

		await flowContext.retry();

		// No re-submission and no re-wait — the receipt already exists
		expect(send).toHaveBeenCalledTimes(1);
		expect(mockWaitForTransactionReceipt).toHaveBeenCalledTimes(1);
		expect(flowContext.flow?.status).toBe('success');
	});

	it('does not let a suspended stale flow hijack a newer flow', async () => {
		const flowContext = await importContext();

		// Flow A's send suspends (wallet prompt open)
		let resolveA!: (hash: `0x${string}`) => void;
		const executeA = vi.fn(() => new Promise<`0x${string}`>((resolve) => (resolveA = resolve)));
		const flowAPromise = flowContext.startFlow(
			request,
			makeRecipe([{ id: 'a1', label: 'A step', send: executeA }], 'Flow A')
		);
		// Wait until A is actually suspended inside send (wallet prompt open).
		// Dismissing before that now cancels A during preparation instead, which
		// is a different guard — see the preparation-race tests in context.test.
		while (executeA.mock.calls.length === 0) await Promise.resolve();

		// User dismisses and starts flow B, which completes
		flowContext.dismiss();
		const executeB = vi.fn().mockResolvedValue(MOCK_TX_HASH_2);
		await flowContext.startFlow(
			{ recipeId: 'stakeLqty', account: '0x1234' } as unknown as TxRequest,
			makeRecipe([{ id: 'b1', label: 'B step', send: executeB }], 'Flow B')
		);
		expect(flowContext.flow?.status).toBe('success');

		// Flow A's suspended loop resumes — it must not touch flow B's state
		resolveA(MOCK_TX_HASH);
		await flowAPromise;

		expect(flowContext.flow?.label).toBe('Flow B');
		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.steps[0]!.id).toBe('b1');
		expect(flowContext.flow?.steps[0]!.status).toBe('success');
		expect(flowContext.flow?.steps[0]!.hash).toBe(MOCK_TX_HASH_2);
	});

	it('is a no-op after the flow is dismissed', async () => {
		const flowContext = await importContext();

		const send = vi.fn().mockRejectedValue(new Error('fail'));
		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));
		expect(flowContext.flow?.status).toBe('error');

		flowContext.dismiss();
		await flowContext.retry();

		expect(send).toHaveBeenCalledTimes(1);
		expect(flowContext.flow).toBeNull();
	});
});

// The flow settings import the wallet by path: hand them the one this test's
// mock of the barrel holds
beforeEach(() => {
	vi.doMock('#lib/state/account/wallet.svelte.js', async () => ({
		wallet: (await import('#lib/state/index.js')).wallet
	}));
});
