import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { V1_STABILITY_POOL } from '../../../src/config/legacy.ts';

/** Upstream's addresses, from the submodule, so a typo here can't send users elsewhere */
const UPSTREAM = 'submodules/bold/frontend/app';

describe('legacy addresses', () => {
	it("match upstream's V1 Stability Pool", () => {
		const env = readFileSync(`${UPSTREAM}/.env`, 'utf8');
		const upstream = env.match(
			/^NEXT_PUBLIC_CONTRACT_V1_STABILITY_POOL=(0x[0-9a-fA-F]{40})$/m
		)?.[1];
		expect(upstream).toBeDefined();
		expect(V1_STABILITY_POOL).toBe(upstream);
	});
});
