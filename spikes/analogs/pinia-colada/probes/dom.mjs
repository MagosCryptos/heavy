// A happy-dom window as the globals Vue and Pinia Colada look for (`window`, `document`).
// Imported before `vue` and `@pinia/colada` by the probes that mount components or need
// `IS_CLIENT` (the visibility and online listeners, the auto-refetch plugin).
import { Window } from 'happy-dom';

export const win = new Window({ url: 'http://localhost/' });
for (const name of [
	'window',
	'document',
	'navigator',
	'Element',
	'HTMLElement',
	'SVGElement',
	'Node',
	'Text',
	'Comment',
	'Event',
	'CustomEvent',
	'ShadowRoot',
	'MathMLElement'
]) {
	if (name === 'window') globalThis.window = win;
	else if (win[name] !== undefined) {
		Object.defineProperty(globalThis, name, {
			value: win[name],
			configurable: true,
			writable: true
		});
	}
}
let visibility = 'visible';
Object.defineProperty(win.document, 'visibilityState', {
	get: () => visibility,
	configurable: true
});
export function setVisibility(state) {
	visibility = state;
	win.document.dispatchEvent(new win.Event('visibilitychange'));
}
export function goOnline() {
	win.dispatchEvent(new win.Event('online'));
}
