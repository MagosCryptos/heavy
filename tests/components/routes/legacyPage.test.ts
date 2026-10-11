import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import LegacyPage from '../../../src/routes/legacy/+page.svelte';

/**
 * /legacy reads nothing yet. It used to say "No Liquity V1 positions were
 * found for this wallet": V1 isn't what upstream's legacy screen is for (that
 * is the earlier V2 deployment), and nothing had been looked up.
 */

let component: ReturnType<typeof mount> | null = null;

afterEach(() => {
	if (component) unmount(component);
	component = null;
	document.body.innerHTML = '';
});

describe('legacy page', () => {
	it('says the earlier V2 deployment is not handled, without claiming nothing was found', () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		component = mount(LegacyPage, { target });
		const text = target.textContent!.replace(/\s+/g, ' ');

		expect(text).toContain('Positions on the earlier Liquity V2 deployment');
		expect(text).toContain("This page doesn't check whether this wallet has any.");
		expect(text).not.toContain('were found');
		expect(text).not.toContain('V1');
	});
});
