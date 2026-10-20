import { BRANCHES } from '#lib/internals/protocol/deployment.js';
import type { EntryGenerator } from './$types';

// Prerender one page per collateral branch; nothing links to them in the
// unrendered shells, so the prerenderer can't discover them on its own
export const entries: EntryGenerator = () =>
	BRANCHES.map((branch) => ({ collateral: branch.symbol.toLowerCase() }));
