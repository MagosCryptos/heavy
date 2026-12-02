// Runs every probe in turn, each in its own process (each installs its own
// virtual clock and its own fake WebSocket).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const probes = readdirSync(join(here, 'probes'))
	.filter((name) => name.endsWith('.mjs'))
	.sort();

let failed = 0;
for (const probe of probes) {
	const result = spawnSync('bun', [join(here, 'probes', probe)], {
		stdio: 'inherit',
		timeout: 60_000
	});
	if (result.status !== 0) {
		failed++;
		console.log(`PROBE ${probe} exited with ${result.status ?? result.signal}`);
	}
	console.log('');
}
process.exit(failed ? 1 : 0);
