// Apollo Client 4.3.8 core (no React): ObservableQuery over a link whose answers the probe gives.
import { ApolloClient, ApolloLink, InMemoryCache, NetworkStatus, gql } from '@apollo/client';
import { Observable } from 'rxjs';
import { line, manualFetcher, settle } from './lib.mjs';

console.log('PROBE apollo');

const BALANCE = gql`
	query Balance($id: Int) {
		balance(id: $id)
	}
`;
const SEND = gql`
	mutation Send {
		send
	}
`;
const statusName = (n) => `${n}(${NetworkStatus[n]})`;

function setup(options = {}) {
	const f = manualFetcher();
	const m = manualFetcher();
	const link = new ApolloLink(
		(operation) =>
			new Observable((observer) => {
				const src = operation.operationName === 'Send' ? m : f;
				src.fetcher(operation.variables).then(
					(value) => {
						observer.next({
							data: operation.operationName === 'Send' ? { send: value } : { balance: value }
						});
						observer.complete();
					},
					(error) => observer.error(error)
				);
			})
	);
	const client = new ApolloClient({ link, cache: new InMemoryCache(), ...options });
	return { client, f, m };
}

const see = (oq) => {
	const r = oq.getCurrentResult();
	return {
		loading: r.loading,
		networkStatus: statusName(r.networkStatus),
		data: r.data === undefined ? undefined : r.data.balance,
		dataState: r.dataState,
		partial: r.partial,
		error: r.error
	};
};
const watch = (oq) => {
	const seen = [];
	const sub = oq.subscribe({
		next: (r) =>
			seen.push(`${NetworkStatus[r.networkStatus]}:${r.data?.balance}${r.error ? ':E' : ''}`),
		error: (e) => seen.push(`ERROR(${e.message})`)
	});
	return { seen, sub };
};

// --- The twelve situations -------------------------------------------------------------
console.log(' situations');
{
	const { client, f } = setup();

	const standby = client.watchQuery({
		query: BALANCE,
		variables: { id: 0 },
		fetchPolicy: 'standby'
	});
	const w0 = watch(standby);
	await settle();
	line("1 nothing asked (fetchPolicy: 'standby')", { ...see(standby), calls: f.calls.length });
	w0.sub.unsubscribe();

	const cold = client.watchQuery({ query: BALANCE, variables: { id: 9 } });
	line('2 watchQuery made, never subscribed', { ...see(cold), calls: f.calls.length });

	const oq = client.watchQuery({ query: BALANCE, variables: { id: 1 } });
	const w = watch(oq);
	await settle();
	line('3 first read running', see(oq));
	f.last().resolve('one');
	await settle();
	line('5 value, idle', see(oq));
	const r6 = oq.refetch();
	await settle();
	line('6 value, refetch running', see(oq));
	f.last().reject(new Error('boom'));
	await r6.catch(() => {});
	await settle();
	line('10 refetch failed, older value', see(oq));
	const r11 = oq.refetch();
	await settle();
	line('11 failed, older value, retry running', see(oq));
	f.last().resolve('one again');
	await r11;
	await settle();
	line('   retry succeeded', see(oq));

	const p7 = oq.setVariables({ id: 2 });
	line('7 variables changed, same tick', see(oq));
	await settle();
	line('  after a tick', see(oq));
	f.last().resolve('two');
	await p7;
	line('  emissions so far', w.seen.join(' -> '));

	const bad = client.watchQuery({ query: BALANCE, variables: { id: 3 } });
	const wb = watch(bad);
	await settle();
	f.last().reject(new Error('first failed'));
	await settle();
	line('8 failed, nothing to show', see(bad));
	const r9 = bad.refetch();
	await settle();
	line('9 failed, nothing, retry running', see(bad));
	f.last().reject(new Error('again'));
	await r9.catch(() => {});
	await settle();
	line('  calls made by the library on its own after the failure', String(f.calls.length - 6));
	line('  emissions of the failing query', wb.seen.join(' -> '));
	wb.sub.unsubscribe();

	// 12: drop what is held and read again
	const before = f.calls.length;
	const reset = client.resetStore();
	await settle();
	line('12 resetStore() (every watched query)', { ...see(oq), newCalls: f.calls.length - before });
	f.last().resolve('two again');
	await reset;
	await settle();
	line('   answered', see(oq));

	// the last subscriber leaves; the normalized cache keeps the data
	w.sub.unsubscribe();
	const n = f.calls.length;
	const again = client.watchQuery({ query: BALANCE, variables: { id: 2 } });
	const wa = watch(again);
	await settle();
	line('unsubscribed, then a new watchQuery for the same variables', {
		...see(again),
		newCalls: f.calls.length - n
	});
	wa.sub.unsubscribe();
	client.stop();
}

// --- R5: a fetch already in flight when the mutation's refetchQueries runs ----------------
for (const queryDeduplication of [true, false]) {
	for (const order of ['older answers first', 'newer answers first']) {
		console.log(
			` refetchQueries with a fetch in flight (queryDeduplication: ${queryDeduplication}${queryDeduplication ? ', the default' : ''}; ${order})`
		);
		const { client, f, m } = setup({ queryDeduplication });
		const oq = client.watchQuery({ query: BALANCE, variables: { id: 1 } });
		const w = watch(oq);
		await settle();
		f.calls[0].resolve('v0');
		await settle();
		const pre = oq.refetch(); // call 2: begun before the mutation
		await settle();
		let mutated = false;
		const mut = client
			.mutate({ mutation: SEND, refetchQueries: ['Balance'], awaitRefetchQueries: true })
			.then(() => (mutated = true));
		await settle();
		m.last().resolve('mined');
		await settle();
		line('mutation answered, call 2 still in flight', {
			calls: f.calls.length,
			mutateSettled: mutated,
			...see(oq)
		});
		const answerOld = async () => {
			f.calls[1].resolve('STALE: read before the mutation');
			await settle();
			line('call 2 (before the mutation) answered', { mutateSettled: mutated, ...see(oq) });
		};
		const answerNew = async () => {
			if (!f.calls[2])
				return line('call 3', 'never made: the refetch after the mutation joined call 2');
			f.calls[2].resolve('FRESH: read after the mutation');
			await settle();
			line('call 3 (after the mutation) answered', { mutateSettled: mutated, ...see(oq) });
		};
		if (order === 'older answers first') {
			await answerOld();
			await answerNew();
		} else {
			await answerNew();
			await answerOld();
		}
		await mut;
		line('what the pre-mutation refetch() resolved to', { data: (await pre).data?.balance });
		line('emissions', w.seen.join(' -> '));
		line('normalized cache now holds', JSON.stringify(client.cache.extract().ROOT_QUERY));
		w.sub.unsubscribe();
		client.stop();
	}
}

// --- awaitRefetchQueries false (the default), and a query nobody watches -------------------
console.log(' refetchQueries defaults');
{
	const { client, f, m } = setup();
	const oq = client.watchQuery({ query: BALANCE, variables: { id: 1 } });
	const w = watch(oq);
	await settle();
	f.calls[0].resolve('v0');
	await settle();
	let mutated = false;
	const mut = client
		.mutate({ mutation: SEND, refetchQueries: ['Balance'] })
		.then(() => (mutated = true));
	await settle();
	m.last().resolve('mined');
	await settle();
	line('awaitRefetchQueries unset: mutate settled before the refetch answered?', {
		mutateSettled: mutated,
		calls: f.calls.length,
		...see(oq)
	});
	f.last().resolve('after');
	await mut;
	await settle();
	w.sub.unsubscribe();
	await settle();
	const n = f.calls.length;
	const mut2 = client.mutate({ mutation: SEND, refetchQueries: ['Balance'] });
	await settle();
	m.last().resolve('mined');
	await mut2.catch((e) => line('  mutate rejected', e.message));
	await settle();
	line('refetchQueries naming a query nobody watches', {
		newCalls: f.calls.length - n,
		cache: JSON.stringify(client.cache.extract().ROOT_QUERY)
	});
	client.stop();
}

// --- sharing and identity ---------------------------------------------------------------
console.log(' sharing and identity');
{
	const { client, f } = setup();
	const a = client.watchQuery({ query: BALANCE, variables: { id: 1 } });
	const b = client.watchQuery({ query: BALANCE, variables: { id: 1 } });
	const wa = watch(a);
	const wb = watch(b);
	await settle();
	line('two watchQuery, same query and variables', { calls: f.calls.length });
	for (const c of f.calls) c.resolve('same');
	await settle();
	const held = a.getCurrentResult().data;
	const r = a.refetch();
	await settle();
	f.last().resolve('same');
	await r;
	await settle();
	line(
		'refetch brought an equal result: same data object kept?',
		String(a.getCurrentResult().data === held)
	);
	line(
		'the other ObservableQuery saw the refetch result',
		String(b.getCurrentResult().data?.balance)
	);
	wa.sub.unsubscribe();
	wb.sub.unsubscribe();
	client.stop();
}
