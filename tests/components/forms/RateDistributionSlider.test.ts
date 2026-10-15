import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';

vi.mock('#lib/stores/index.js', () => ({ protocolStats: { getRateChartData: () => [] } }));

const { default: RateDistributionSlider } =
	await import('#lib/components/forms/RateDistributionSlider.svelte');

/**
 * The slider took a touch as a rate the moment the finger landed, and blocked
 * the page from scrolling under it: a swipe that began on it to scroll the page
 * changed the interest rate instead.
 */

let component: ReturnType<typeof mount> | null = null;
let target: HTMLElement | null = null;

// A 100px track at x = 0, so a clientX is a percentage of the range 0.5 to 25
function setup(value = '5') {
	const onchange = vi.fn();
	target = document.createElement('div');
	document.body.appendChild(target);
	component = mount(RateDistributionSlider, { target, props: { value, branchId: 0, onchange } });
	flushSync();
	const slider = target.querySelector<HTMLElement>('[role="slider"]')!;
	slider.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
	slider.setPointerCapture = vi.fn();
	slider.hasPointerCapture = () => false;
	slider.releasePointerCapture = vi.fn();
	return { slider, onchange };
}

function pointer(el: HTMLElement, type: string, pointerType: string, clientX: number) {
	el.dispatchEvent(
		Object.assign(new MouseEvent(type, { bubbles: true, clientX }), {
			pointerId: 1,
			pointerType
		}) as unknown as PointerEvent
	);
	flushSync();
}

afterEach(() => {
	if (component) unmount(component);
	target?.remove();
	component = null;
	target = null;
});

describe('RateDistributionSlider pointers', () => {
	it('sets the rate as a mouse presses and drags', () => {
		const { slider, onchange } = setup();

		pointer(slider, 'pointerdown', 'mouse', 40);
		expect(onchange).toHaveBeenLastCalledWith('10.3');
		pointer(slider, 'pointermove', 'mouse', 80);
		expect(onchange).toHaveBeenLastCalledWith('20.1');
	});

	it('sets nothing when a touch lands, shows where it is held, and sets it on release', () => {
		const { slider, onchange } = setup();

		pointer(slider, 'pointerdown', 'touch', 40);
		pointer(slider, 'pointermove', 'touch', 60);
		expect(onchange).not.toHaveBeenCalled();
		expect(slider.getAttribute('aria-valuenow')).toBe('15.2');

		pointer(slider, 'pointerup', 'touch', 60);
		expect(onchange).toHaveBeenCalledTimes(1);
		expect(onchange).toHaveBeenCalledWith('15.2');
	});

	// The browser takes a vertical swipe for scrolling and cancels the pointer
	it('leaves the rate where it was when the browser takes the touch for a scroll', () => {
		const { slider, onchange } = setup('5');

		pointer(slider, 'pointerdown', 'touch', 40);
		pointer(slider, 'pointercancel', 'touch', 40);

		expect(onchange).not.toHaveBeenCalled();
		expect(slider.getAttribute('aria-valuenow')).toBe('5');
	});

	it('ignores the pointer when disabled', () => {
		const onchange = vi.fn();
		target = document.createElement('div');
		document.body.appendChild(target);
		component = mount(RateDistributionSlider, {
			target,
			props: { value: '5', branchId: 0, disabled: true, onchange }
		});
		flushSync();
		const slider = target.querySelector<HTMLElement>('[role="slider"]')!;
		slider.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;

		pointer(slider, 'pointerdown', 'mouse', 40);

		expect(onchange).not.toHaveBeenCalled();
	});
});
