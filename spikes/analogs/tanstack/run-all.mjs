// Runs every probe in ./probes in its own process, in name order. `bun run probes`.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, 'probes');
const probes = readdirSync(dir)
	.filter((name) => /^p\d+.*\.mjs$/.test(name))
	.sort();

let failed = 0;
for (const name of probes) {
	// the Svelte probe needs the client build of svelte (effects are no-ops in the server build)
	const args = name.includes('svelte')
		? ['--conditions=browser', join(dir, name)]
		: [join(dir, name)];
	const run = spawnSync('bun', args, { cwd: here, stdio: 'inherit', timeout: 30_000 });
	if (run.status !== 0) {
		failed++;
		console.log(`FAILED ${name} (exit ${run.status})`);
	}
}
console.log(`\n${probes.length} probes, ${failed} failed`);
process.exit(failed ? 1 : 0);
