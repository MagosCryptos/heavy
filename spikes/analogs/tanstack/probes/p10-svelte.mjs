// Q10 (R1, R2 in Svelte): @tanstack/svelte-query 6.4.7 run outside a component.
// The package ships its runes modules uncompiled (dist/*.svelte.js), so this compiles them with
// svelte/compiler into ../node_modules/.compiled/ and runs ./svelte/body.svelte.js against them.
// Needs the client build of svelte: `bun --conditions=browser probes/p10-svelte.mjs`
// (`bun run probes` passes the flag).
import { compileModule } from 'svelte/compiler';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

console.log('\nPROBE p10-svelte');

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'node_modules', '@tanstack', 'svelte-query', 'dist');
const out = join(here, '..', 'node_modules', '.compiled');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'svelte-query'), { recursive: true });
mkdirSync(join(out, 'probe'), { recursive: true });

const compile = (source, filename) =>
	compileModule(source, { filename, generate: 'client', dev: false }).js.code;

for (const name of readdirSync(dist)) {
	if (!name.endsWith('.js')) continue;
	const source = readFileSync(join(dist, name), 'utf8');
	writeFileSync(
		join(out, 'svelte-query', name),
		name.endsWith('.svelte.js') ? compile(source, name) : source
	);
}
writeFileSync(
	join(out, 'probe', 'body.js'),
	compile(readFileSync(join(here, 'svelte', 'body.svelte.js'), 'utf8'), 'body.svelte.js')
);

const svelte = await import('svelte');
const pkg = JSON.parse(readFileSync(join(dist, '..', 'package.json'), 'utf8'));
const sveltePkg = JSON.parse(
	readFileSync(join(here, '..', 'node_modules', 'svelte', 'package.json'), 'utf8')
);
console.log(
	`@tanstack/svelte-query ${pkg.version}, svelte ${sveltePkg.version}; client build of svelte loaded: ${typeof svelte.flushSync === 'function' && typeof svelte.mount === 'function'}`
);

const { run } = await import(join(out, 'probe', 'body.js'));
await run();
process.exit(0);
