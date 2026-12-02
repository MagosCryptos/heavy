// PROBE angular: resource() of @angular/core 22.3.2 in Node, zoneless, no DOM, no network.
const {
	ɵINJECTOR_SCOPE: INJECTOR_SCOPE,
	DOCUMENT,
	ɵENABLE_ROOT_COMPONENT_BOOTSTRAP: ENABLE_ROOT,
	ErrorHandler,
	provideZonelessChangeDetection,
	resource,
	debounced,
	runInInjectionContext,
	signal,
	ɵinternalCreateApplication: internalCreateApplication
} = await import('@angular/core');

console.log('PROBE angular');
const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred() {
	let resolve, reject;
	const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
	promise.catch(() => {});
	return { promise, resolve, reject };
}

const appRef = await internalCreateApplication({
	appProviders: [
		provideZonelessChangeDetection(), // what platform-browser's providers give a real app: the root scope
		{ provide: INJECTOR_SCOPE, useValue: 'root' },
		// TransferState looks for a script element; there is none
		{ provide: DOCUMENT, useValue: { getElementById: () => null } },
		{ provide: ENABLE_ROOT, useValue: false },
		{
			provide: ErrorHandler,
			useValue: { handleError: (e) => console.log('ErrorHandler:', e?.message ?? e) }
		}
	]
});
const injector = appRef.injector;
const settle = async () => {
	appRef.tick();
	await tick();
	appRef.tick();
	await tick();
};

function see(label, r) {
	let value;
	try {
		value = JSON.stringify(r.value());
	} catch (e) {
		value = `THROWS ${e.constructor.name}: ${e.message}`;
	}
	console.log(
		`${label}: status=${r.status()} isLoading=${r.isLoading()} hasValue=${r.hasValue()} error=${r.error()?.message} value()=${value}`
	);
}

await runInInjectionContext(injector, async () => {
	const id = signal(undefined);
	const pending = [];
	const r = resource({
		params: () => id(),
		loader: ({ params, abortSignal, previous }) => {
			const d = deferred();
			pending.push({ params, abortSignal, previous, d });
			return d.promise;
		}
	});
	await settle();
	see('1. params undefined', r);
	console.log('1. loader calls =', pending.length, ' reload() returns', r.reload());
	id.set(1);
	see('3a. params 1, same tick (before the effect ran)', r);
	await settle();
	see('3. first load running', r);
	console.log('3. loader calls with nobody reading the resource =', pending.length);
	console.log('3. reload() while loading returns', r.reload(), ' loader calls =', pending.length);
	pending.at(-1).d.resolve('one');
	await settle();
	see('5. value', r);
	console.log('6. reload() returns', r.reload());
	see('6a. reload, same tick', r);
	await settle();
	see('6. reload running', r);
	console.log('6. previous.status given to loader =', pending.at(-1).previous.status);
	console.log('6. reload() while reloading returns', r.reload(), ' loader calls =', pending.length);
	pending.at(-1).d.resolve('one-b');
	await settle();
	see('5b. reloaded', r);
	id.set(2);
	see('7a. params 2, same tick', r);
	await settle();
	see('7. params changed, its load running', r);
	pending.at(-1).d.resolve('two');
	await settle();
	see('5c. value for 2', r);
	r.reload();
	await settle();
	pending.at(-1).d.reject(new Error('boom'));
	await settle();
	see('10. reload failed (older value existed)', r);
	console.log('11. reload() in error returns', r.reload());
	await settle();
	see('11. retry running after the failure', r);
	pending.at(-1).d.resolve('two-b');
	await settle();
	see('5d. retry answered', r);
	r.set('typed');
	see('local. set()', r);
	console.log('local. reload() returns', r.reload());
	await settle();
	see('local-reload. reload running after set()', r);
	const inFlight = pending.at(-1);
	r.set('typed-again');
	console.log('local. set() while reloading aborted the load:', inFlight.abortSignal.aborted);
	see('local2. set() while reloading', r);
	id.set(undefined);
	await settle();
	see('1b. params back to undefined after a value', r);
});

await runInInjectionContext(injector, async () => {
	let calls = 0;
	const loader = () => (calls++, new Promise(() => {}));
	const a = resource({ params: () => 7, loader });
	const b = resource({ params: () => 7, loader });
	await settle();
	console.log('share. two resources, same params and loader: loader calls =', calls);
	a.destroy();
	b.destroy();
	see('destroyed', a);
});

await runInInjectionContext(injector, async () => {
	const text = signal('a');
	const calls = [];
	const typed = debounced(text, 50);
	const r = resource({
		params: ({ chain }) => chain(typed),
		loader: ({ params }) => (calls.push(params), new Promise(() => {}))
	});
	await settle();
	console.log(
		'4. debounced at rest: status =',
		typed.status(),
		' loader calls =',
		JSON.stringify(calls)
	);
	text.set('ab');
	await settle();
	console.log('4. typing: debounced status =', typed.status(), 'value =', typed.value());
	see('4. the resource chained on the debounced signal, while waiting', r);
	await new Promise((res) => setTimeout(res, 80));
	await settle();
	console.log(
		'4. after the wait: debounced status =',
		typed.status(),
		' loader calls =',
		JSON.stringify(calls)
	);
	see('4b. the resource after the wait', r);
});
process.exit(0);
