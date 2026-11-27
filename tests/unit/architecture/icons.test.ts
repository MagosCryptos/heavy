import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * 21 inline <svg> elements in 14 files were the same few icons drawn again
 * (backlog N45). They live in ui/Icon now; a new one drawn by hand elsewhere
 * is the same copy starting over.
 */

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return svelteFiles(path);
		return name.endsWith('.svelte') ? [path] : [];
	});
}

// A chart, not an icon: its shape is data
const DRAWN_BY_HAND = new Set([
	'src/lib/components/ui/Icon.svelte',
	'src/lib/components/forms/RateDistributionSlider.svelte'
]);

describe('icons', () => {
	it('are drawn in ui/Icon and nowhere else', () => {
		const files = [...svelteFiles('src/lib'), ...svelteFiles('src/routes')];
		const drawing = files.filter((file) => /<svg[\s>]/.test(readFileSync(file, 'utf8')));

		expect(drawing.filter((file) => !DRAWN_BY_HAND.has(file))).toEqual([]);
	});

	// A banner shows what it is: a caution, a plain notice, or a safeguard
	it('give each banner the one for what it says', () => {
		const ICONS: Record<string, string> = {
			IpfsPathBanner: 'warning',
			LegacyPositionsBanner: 'warning',
			OracleFailureBanner: 'warning',
			RpcDownBanner: 'warning',
			RpcOverrideDroppedBanner: 'warning',
			SafetyModeBanner: 'warning',
			ShutdownModeBanner: 'warning',
			SubgraphDownBanner: 'info',
			V1StabilityPoolBanner: 'info',
			V1StakingBanner: 'info',
			WaitingTransactionsBanner: 'warning',
			RedemptionShieldedBanner: 'shield-check'
		};
		const banners = readdirSync('src/lib/components/banners')
			.filter((name) => name.endsWith('.svelte'))
			.map((name) => name.replace('.svelte', ''));

		// Every banner has an icon on the list, and the list names no other
		expect(Object.keys(ICONS).sort()).toEqual(banners.sort());
		for (const [banner, icon] of Object.entries(ICONS)) {
			const source = readFileSync(`src/lib/components/banners/${banner}.svelte`, 'utf8');
			expect(source, banner).toContain(`<Icon name="${icon}" />`);
		}
	});
});
