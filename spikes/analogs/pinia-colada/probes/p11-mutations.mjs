// Q11. The write side: hooks, invalidating after a mutation, awaiting it, optimistic updates.
import { fetcher, flush, fmt, head, outcome, say, see, seeEntry, setup, advance } from './lib.mjs';
import { useMutation, useQuery } from '@pinia/colada';

console.log('PROBE p11-mutations');

const deferred = () => {
	let resolve, reject;
	const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
	return { promise, resolve, reject };
};
const seeM = (m) =>
	`status=${m.status.value} asyncStatus=${m.asyncStatus.value} data=${fmt(m.data.value)} error=${fmt(m.error.value)} variables=${fmt(m.variables.value)}`;

head('hook order and when the state changes');
{
	const { inScope } = setup({
		mutationOptions: {
			onMutate: () => (log.push('global onMutate'), { fromGlobal: 1 }),
			onSuccess: () => void log.push('global onSuccess'),
			onSettled: () => void log.push('global onSettled')
		}
	});
	var log = [];
	const d = deferred();
	const { ret: m } = inScope(() =>
		useMutation({
			onMutate: (vars, ctx) => (
				log.push(`onMutate(${vars}) ctx.fromGlobal=${ctx.fromGlobal}`),
				{ fromLocal: 2 }
			),
			mutation: (vars, ctx) => (
				log.push(
					`mutation(${vars}) ctx=${fmt({ fromGlobal: ctx.fromGlobal, fromLocal: ctx.fromLocal, signal: !!ctx.signal })}`
				),
				d.promise
			),
			onSuccess: (data) => void log.push(`onSuccess(${data}) status=${m.status.value}`),
			onError: (e) => void log.push(`onError(${e.message})`),
			onSettled: (data, error) =>
				void log.push(
					`onSettled(${data}, ${error}) status=${m.status.value} asyncStatus=${m.asyncStatus.value}`
				)
		})
	);
	say('before mutate()', seeM(m));
	const p = await outcome(m.mutateAsync('x'));
	say('mutating', seeM(m));
	d.resolve('done');
	await flush();
	say('settled', seeM(m));
	say('mutateAsync', p());
	say('order', log.join(' -> '));
}

head('awaiting invalidateQueries in onSettled holds the mutation until the refetch lands');
{
	const { inScope, queryCache } = setup();
	const f = fetcher('todos');
	const other = fetcher('inactive');
	const { ret: q } = inScope(() => useQuery({ key: ['todos'], query: f.fn }));
	const gone = inScope(() => useQuery({ key: ['todos', 'archive'], query: other.fn }));
	await flush();
	f.calls[0].resolve(['a']);
	other.calls[0].resolve(['old']);
	await flush();
	gone.scope.stop(); // an inactive entry under the same key prefix
	const d = deferred();
	const { ret: m } = inScope(() =>
		useMutation({
			mutation: () => d.promise,
			onSettled: async () => {
				await queryCache.invalidateQueries({ key: ['todos'] });
			}
		})
	);
	const p = await outcome(m.mutateAsync('b'));
	d.resolve('created');
	await flush();
	say('the mutation function resolved; the refetch is in flight', seeM(m));
	say('  query', see(q));
	say('  mutateAsync', p());
	say(
		'  refetches: active entry',
		`${f.calls.length - 1}, inactive entry ${other.calls.length - 1} (${seeEntry(queryCache.get(['todos', 'archive']))})`
	);
	f.calls[1].resolve(['a', 'b']);
	await flush();
	say('the refetch landed', seeM(m));
	say('  mutateAsync', p());
}

head('the same, the refetch fails (2.0.0: invalidateQueries never rejects)');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const { ret: q } = inScope(() => useQuery({ key: ['todos'], query: f.fn }));
	await flush();
	f.calls[0].resolve(['a']);
	await flush();
	const { ret: m } = inScope(() =>
		useMutation({
			mutation: async () => 'created',
			onSettled: () => queryCache.invalidateQueries({ key: ['todos'] })
		})
	);
	const p = await outcome(m.mutateAsync());
	f.calls[1].reject(new Error('refetch failed'));
	await flush();
	say('mutation', seeM(m));
	say('mutateAsync', p());
	say('query', see(q));
}

head('not awaited: the mutation settles before the refetch');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	inScope(() => useQuery({ key: ['todos'], query: f.fn }));
	await flush();
	f.calls[0].resolve(['a']);
	await flush();
	const { ret: m } = inScope(() =>
		useMutation({
			mutation: async () => 'created',
			onSettled: () => void queryCache.invalidateQueries({ key: ['todos'] })
		})
	);
	const p = await outcome(m.mutateAsync());
	say('mutation', seeM(m) + ` | refetch still in flight: ${f.calls.length === 2}`);
	say('mutateAsync', p());
}

head('a refetch awaited by a mutation is replaced by another invalidation before it lands');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	inScope(() => useQuery({ key: ['todos'], query: f.fn }));
	await flush();
	f.calls[0].resolve(['a']);
	await flush();
	const { ret: m } = inScope(() =>
		useMutation({
			mutation: async () => 'created',
			onSettled: () => queryCache.invalidateQueries({ key: ['todos'] })
		})
	);
	const p = await outcome(m.mutateAsync());
	queryCache.invalidateQueries({ key: ['todos'] }); // something else invalidates: call #2 is cancelled, #3 starts
	await flush();
	say('calls', String(f.calls.length));
	f.calls[1].resolve('from the cancelled call');
	await flush();
	say('the cancelled call resolves: the mutation', seeM(m));
	say('  mutateAsync', p() + ' (while call #3 is still in flight)');
	say('  the query holds', fmt(queryCache.getQueryData(['todos'])));
}

head('optimistic update and rollback (the docs recipe)');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const { ret: q } = inScope(() => useQuery({ key: ['todos'], query: f.fn }));
	await flush();
	f.calls[0].resolve(['a']);
	await flush();
	await advance(6_000);
	q.refresh(); // a read is in flight when the user submits
	await flush();
	const d = deferred();
	const { ret: m } = inScope(() =>
		useMutation({
			onMutate(text) {
				const oldTodos = queryCache.getQueryData(['todos']);
				const newTodos = [...oldTodos, text];
				queryCache.setQueryData(['todos'], newTodos);
				queryCache.cancelQueries({ key: ['todos'] });
				return { oldTodos, newTodos };
			},
			mutation: () => d.promise,
			onError(_e, _vars, { oldTodos, newTodos }) {
				if (newTodos === queryCache.getQueryData(['todos']))
					queryCache.setQueryData(['todos'], oldTodos);
			},
			onSettled: () => queryCache.invalidateQueries({ key: ['todos'] })
		})
	);
	m.mutate('b');
	await flush();
	say('optimistic', see(q, queryCache.get(['todos'])));
	f.calls[1].resolve(['read before the write']);
	await flush();
	say('the read begun before onMutate resolves', fmt(q.data.value) + ' (cancelQueries dropped it)');
	d.reject(new Error('server said no'));
	await flush();
	say('the mutation fails: rolled back, refetching', see(q));
	say('  mutation (held by the awaited invalidation)', seeM(m));
	f.calls[2].resolve(['a']);
	await flush();
	say('  refetch landed: mutation', seeM(m));
}

head('mutation entries: one per call, kept in the mutation cache');
{
	const { inScope, mutationCache } = setup();
	const { ret: m } = inScope(() =>
		useMutation({ key: (id) => ['save', id], mutation: async (id) => `saved ${id}` })
	);
	await m.mutateAsync(1);
	await m.mutateAsync(2);
	say(
		'entries',
		mutationCache
			.getEntries()
			.map((e) => `#${e.id} key=${fmt(e.key)} vars=${e.vars} status=${e.state.value.status}`)
			.join('  ')
	);
	say('filter {key: ["save"]}', String(mutationCache.getEntries({ key: ['save'] }).length));
	say('the reader shows the last call', seeM(m));
	m.reset();
	say('reset()', seeM(m));
}

head('two calls at once on one useMutation');
{
	const { inScope } = setup();
	const ds = [deferred(), deferred()];
	let i = 0;
	const { ret: m } = inScope(() => useMutation({ mutation: () => ds[i++].promise }));
	const p1 = await outcome(m.mutateAsync('first'));
	const p2 = await outcome(m.mutateAsync('second'));
	ds[1].resolve('second done');
	await flush();
	say('second resolved', seeM(m));
	ds[0].resolve('first done');
	await flush();
	say('first resolved after it', seeM(m));
	say('promises', `${p1()} | ${p2()}`);
}
process.exit(0);
