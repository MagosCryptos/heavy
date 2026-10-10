import { describe, it, expect } from 'vitest';
import { isFramed } from '#lib/utils/frame.js';

describe('isFramed', () => {
	it('is false in its own tab', () => {
		const win = {} as Window;
		expect(isFramed({ self: win, top: win } as Window)).toBe(false);
		expect(isFramed()).toBe(false);
	});

	it('is true inside another page', () => {
		expect(isFramed({ self: {}, top: {} } as Window)).toBe(true);
	});

	it('is true when reading top throws', () => {
		const win = {
			self: {},
			get top(): Window {
				throw new DOMException('Blocked a frame', 'SecurityError');
			}
		};
		expect(isFramed(win as unknown as Window)).toBe(true);
	});
});
