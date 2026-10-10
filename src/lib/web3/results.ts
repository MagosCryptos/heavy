// readContracts allows failure by default: a call that reverts or a batch
// that fails comes back as { status: 'failure' } instead of throwing. Code
// that read `results[i].result ?? 0n` turned every failed read into a zero,
// and its catch never ran. requireResults makes a failed read throw, so a
// store keeps its last good state and reports the error.

type ReadResult =
	| { status: 'success'; result: unknown; error?: undefined }
	| { status: 'failure'; error: Error; result?: undefined };

type SuccessValue<R> = R extends { status: 'success'; result: infer V } ? V : never;

/** The results' values, or a throw naming `label` if any read failed */
export function requireResults<const T extends readonly ReadResult[]>(
	results: T,
	label: string
): { -readonly [K in keyof T]: SuccessValue<T[K]> } {
	const failed = results.find((r) => r.status !== 'success');
	if (failed) {
		throw new Error(`Failed to read ${label}`, { cause: failed.error });
	}
	return results.map((r) => r.result) as { -readonly [K in keyof T]: SuccessValue<T[K]> };
}
