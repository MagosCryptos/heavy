import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import Tabs, { tabPanel } from '#lib/components/ui/Tabs.svelte';

describe('Tabs', () => {
	const tabs = [
		{ id: 'tab1', label: 'First Tab' },
		{ id: 'tab2', label: 'Second Tab' },
		{ id: 'tab3', label: 'Third Tab' }
	];

	it('renders all tabs', () => {
		const target = document.createElement('div');
		const component = mount(Tabs, {
			target,
			props: {
				tabs,
				active: 'tab1'
			}
		});

		const tabButtons = target.querySelectorAll('.tab');
		expect(tabButtons.length).toBe(3);

		unmount(component);
	});

	it('displays tab labels correctly', () => {
		const target = document.createElement('div');
		const component = mount(Tabs, {
			target,
			props: {
				tabs,
				active: 'tab1'
			}
		});

		const tabButtons = target.querySelectorAll('.tab');
		expect(tabButtons[0]!.textContent).toBe('First Tab');
		expect(tabButtons[1]!.textContent).toBe('Second Tab');
		expect(tabButtons[2]!.textContent).toBe('Third Tab');

		unmount(component);
	});

	it('tells a screen reader which tab is selected', () => {
		const target = document.createElement('div');
		const component = mount(Tabs, {
			target,
			props: {
				tabs,
				active: 'tab2'
			}
		});

		const selected = [...target.querySelectorAll('[role="tab"]')].map((tab) =>
			tab.getAttribute('aria-selected')
		);
		expect(selected).toEqual(['false', 'true', 'false']);

		unmount(component);
	});

	it('calls onchange when tab is clicked', () => {
		const target = document.createElement('div');
		const handleChange = vi.fn();
		const component = mount(Tabs, {
			target,
			props: {
				tabs,
				active: 'tab1',
				onchange: handleChange
			}
		});

		const tabButtons = target.querySelectorAll('.tab');
		(tabButtons[1] as HTMLButtonElement).click();

		expect(handleChange).toHaveBeenCalledTimes(1);
		expect(handleChange).toHaveBeenCalledWith('tab2');

		unmount(component);
	});

	it('has proper role attributes', () => {
		const target = document.createElement('div');
		const component = mount(Tabs, {
			target,
			props: {
				tabs,
				active: 'tab1'
			}
		});

		const container = target.querySelector('.tabs');
		expect(container?.getAttribute('role')).toBe('tablist');

		const tabButtons = target.querySelectorAll('.tab');
		expect(tabButtons[0]!.getAttribute('role')).toBe('tab');

		unmount(component);
	});
});

describe('Tabs keyboard', () => {
	const tabs = [
		{ id: 'tab1', label: 'First Tab' },
		{ id: 'tab2', label: 'Second Tab' },
		{ id: 'tab3', label: 'Third Tab' }
	];

	let component: ReturnType<typeof mount> | null = null;
	let target: HTMLElement | null = null;

	function setup(active: string, onchange = vi.fn()) {
		// Focus moves only between elements that are in the document
		target = document.createElement('div');
		document.body.appendChild(target);
		component = mount(Tabs, { target, props: { tabs, active, onchange } });
		flushSync();
		return { onchange, buttons: [...target.querySelectorAll<HTMLButtonElement>('.tab')] };
	}

	function press(el: HTMLElement, key: string) {
		const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
		el.dispatchEvent(event);
		return event;
	}

	afterEach(() => {
		if (component) unmount(component);
		target?.remove();
		component = null;
		target = null;
	});

	// Selecting on every arrow press ran a tab that navigates, or loads, once per
	// key; Enter and Space select the tab in focus
	it('moves focus to the next tab without selecting it, wrapping from the last to the first', () => {
		const { onchange, buttons } = setup('tab2');

		press(buttons[1]!, 'ArrowRight');
		expect(document.activeElement).toBe(buttons[2]);
		press(buttons[2]!, 'ArrowRight');
		expect(document.activeElement).toBe(buttons[0]);

		expect(onchange).not.toHaveBeenCalled();
		expect(buttons.map((b) => b.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
	});

	it('moves focus to the previous tab, wrapping from the first to the last', () => {
		const { onchange, buttons } = setup('tab2');

		press(buttons[1]!, 'ArrowLeft');
		expect(document.activeElement).toBe(buttons[0]);
		press(buttons[0]!, 'ArrowLeft');
		expect(document.activeElement).toBe(buttons[2]);

		expect(onchange).not.toHaveBeenCalled();
	});

	it('treats Down like Right and Up like Left', () => {
		const { buttons } = setup('tab1');

		press(buttons[0]!, 'ArrowDown');
		expect(document.activeElement).toBe(buttons[1]);
		press(buttons[1]!, 'ArrowUp');
		expect(document.activeElement).toBe(buttons[0]);
	});

	it('jumps to the ends with Home and End, and stops the page scrolling', () => {
		const { onchange, buttons } = setup('tab2');

		const end = press(buttons[1]!, 'End');
		expect(document.activeElement).toBe(buttons[2]);
		expect(end.defaultPrevented).toBe(true);

		press(buttons[2]!, 'Home');
		expect(document.activeElement).toBe(buttons[0]);
		expect(onchange).not.toHaveBeenCalled();
	});

	it('selects the tab in focus when it is activated', () => {
		const { onchange, buttons } = setup('tab1');

		press(buttons[0]!, 'ArrowRight');
		(document.activeElement as HTMLButtonElement).click(); // Enter or Space on a button

		expect(onchange).toHaveBeenCalledTimes(1);
		expect(onchange).toHaveBeenCalledWith('tab2');
	});

	it('leaves other keys alone', () => {
		const { onchange, buttons } = setup('tab1');

		const event = press(buttons[0]!, 'Tab');

		expect(event.defaultPrevented).toBe(false);
		expect(onchange).not.toHaveBeenCalled();
	});

	// Only the active tab is a tab stop, so Tab leaves the tablist
	it('makes only the active tab a tab stop', () => {
		const { buttons } = setup('tab2');

		expect(buttons.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
	});

	// With every tab at -1 the tablist could not be reached by keyboard
	it('makes the first tab a tab stop when none is active', () => {
		const { buttons } = setup('nowhere');

		expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
	});
});

describe('Tabs and their panel', () => {
	const tabs = [
		{ id: 'deposit', label: 'Deposit' },
		{ id: 'withdraw', label: 'Withdraw' }
	];

	it('names the panel each tab controls, and gives each tab the id the panel is labelled by', () => {
		const target = document.createElement('div');
		const component = mount(Tabs, { target, props: { tabs, active: 'deposit', panelId: 'pool' } });

		const buttons = [...target.querySelectorAll('[role="tab"]')];
		expect(buttons.map((b) => b.id)).toEqual(['pool-tab-deposit', 'pool-tab-withdraw']);
		expect(buttons.every((b) => b.getAttribute('aria-controls') === 'pool')).toBe(true);

		unmount(component);
	});

	it('labels the panel tabPanel describes by the selected tab', () => {
		const target = document.createElement('div');
		const component = mount(Tabs, { target, props: { tabs, active: 'withdraw', panelId: 'pool' } });

		const panel = tabPanel('pool', 'withdraw');
		const labelledBy = [...target.querySelectorAll('[role="tab"]')].find(
			(b) => b.id === panel['aria-labelledby']
		);
		expect(labelledBy?.getAttribute('aria-selected')).toBe('true');
		expect(target.querySelector('[role="tab"]')!.getAttribute('aria-controls')).toBe(panel.id);
		expect(panel.role).toBe('tabpanel');

		unmount(component);
	});

	it('adds neither without a panel', () => {
		const target = document.createElement('div');
		const component = mount(Tabs, { target, props: { tabs, active: 'deposit' } });

		const button = target.querySelector('[role="tab"]')!;
		expect(button.hasAttribute('aria-controls')).toBe(false);
		expect(button.hasAttribute('id')).toBe(false);

		unmount(component);
	});
});
