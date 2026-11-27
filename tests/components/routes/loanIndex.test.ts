import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import LoanIndex from '../../../src/routes/loan/+page.svelte';
import LoanContextHost from '../../mocks/LoanContextHost.svelte';
import { createReactiveState } from '../../mocks/reactiveState.svelte.js';

/**
 * /loan opens the loan's default tab: Leverage for a multiply position, as
 * upstream's loan screen does, else Update Loan. It always went to Update
 * Loan.
 */

let component: ReturnType<typeof mount> | null = null;

function render(context: Record<string, unknown>) {
	const target = document.createElement('div');
	component = mount(LoanContextHost, { target, props: { Page: LoanIndex, context } });
	flushSync();
}

describe('/loan', () => {
	beforeEach(() => {
		vi.mocked(goto).mockClear();
		page.url = new URL('http://localhost/loan/?coll=0&trove=5');
	});

	afterEach(() => {
		if (component) unmount(component);
		component = null;
		page.url = new URL('http://localhost/');
	});

	it('opens a multiply position on its Leverage tab, keeping the loan selector', () => {
		render({ defaultTab: 'leverage' });

		expect(goto).toHaveBeenCalledExactlyOnceWith('/loan/leverage/?coll=0&trove=5', {
			replace: true
		});
	});

	it('opens a loan on Update Loan', () => {
		render({ defaultTab: 'colldebt' });

		expect(goto).toHaveBeenCalledExactlyOnceWith('/loan/colldebt/?coll=0&trove=5', {
			replace: true
		});
	});

	it("waits while the default tab isn't known yet", () => {
		const context = createReactiveState<{ defaultTab: string | null }>({ defaultTab: null });
		render(context);
		expect(goto).not.toHaveBeenCalled();

		context.defaultTab = 'leverage';
		flushSync();
		expect(goto).toHaveBeenCalledExactlyOnceWith('/loan/leverage/?coll=0&trove=5', {
			replace: true
		});
	});
});
