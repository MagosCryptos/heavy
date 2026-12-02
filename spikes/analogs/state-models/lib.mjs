// Shared helpers for the probes: no network, no timers beyond a few milliseconds.

/** A promise settled by hand, so a probe decides when a fetch answers. */
export function deferred() {
	let resolve, reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

/** Lets microtasks and zero-delay timers run. */
export async function settle(ms = 0) {
	for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, ms));
}

/** A fetcher whose every call waits for the probe to answer it. */
export function manualFetcher() {
	const calls = [];
	const fetcher = (arg) => {
		const d = deferred();
		const call = { n: calls.length + 1, arg, ...d, settled: false };
		calls.push(call);
		return d.promise.finally(() => {
			call.settled = true;
		});
	};
	return { calls, fetcher, last: () => calls[calls.length - 1] };
}

export function line(label, obj) {
	console.log(`  ${label.padEnd(54)} ${typeof obj === 'string' ? obj : fmt(obj)}`);
}

export function fmt(obj) {
	return Object.entries(obj)
		.map(([k, v]) => `${k}=${show(v)}`)
		.join(' ');
}

function show(v) {
	if (v === undefined) return 'undefined';
	if (v instanceof Error) return `Error(${v.message})`;
	if (typeof v === 'string') return `'${v}'`;
	if (typeof v === 'object' && v !== null) {
		if ('message' in v && Object.keys(v).length <= 4) return `{${v.message ?? v.error ?? ''}}`;
		return JSON.stringify(v);
	}
	return String(v);
}
