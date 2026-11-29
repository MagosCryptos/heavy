// A value read for the connected wallet's account: a balance, a position, a
// stake. Null until it is read, and when there is no account to read it for.
// Six components each wrote this out. Create during component initialisation.

import { wallet } from '#lib/stores/index.js';
import { DerivedResource } from '#lib/utils/reactive/derivedResource.svelte.js';
import type { DataTag } from '#lib/utils/reactive/invalidation.js';
import type { Address } from '#lib/types/index.js';

/**
 * `name` is what the value is kept under, with the account, so every reader of
 * it shares one read. `label` is what a failure is logged as: `Failed to
 * <label>:`. `invalidatedBy` is what reads it again after a transaction that
 * changes it.
 */
export function walletResource<T>(
	name: string,
	label: string,
	read: (account: Address) => Promise<T>,
	invalidatedBy?: DataTag | readonly DataTag[]
): DerivedResource<T> {
	return new DerivedResource<T>(
		() => {
			const account = wallet.address;
			return account ? { key: ['wallet', name, account], read: () => read(account) } : null;
		},
		{ label, invalidatedBy }
	);
}
