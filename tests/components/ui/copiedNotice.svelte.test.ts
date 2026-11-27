import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CopiedNotice } from '#lib/components/ui/copiedNotice.svelte.js';

/**
 * What a copy button says after a click. Four components each kept a flag
 * and a two-second timer of their own, and two of them left the timer
 * running after they were gone.
 */

describe('CopiedNotice', () => {
	const writeText = vi.fn<(text: string) => Promise<void>>();
	let destroy: (() => void) | undefined;

	beforeEach(() => {
		vi.useFakeTimers();
		writeText.mockReset();
		writeText.mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
	});

	afterEach(() => {
		destroy?.();
		destroy = undefined;
		vi.useRealTimers();
	});

	function create(): CopiedNotice {
		let notice!: CopiedNotice;
		destroy = $effect.root(() => {
			notice = new CopiedNotice();
		});
		return notice;
	}

	it('copies the text and says so for two seconds', async () => {
		const notice = create();

		await notice.copy('0xabc', 'the address');

		expect(writeText).toHaveBeenCalledWith('0xabc');
		expect(notice.shown).toBe(true);
		vi.advanceTimersByTime(1999);
		expect(notice.shown).toBe(true);
		vi.advanceTimersByTime(1);
		expect(notice.shown).toBe(false);
	});

	it('counts the two seconds from the latest copy', async () => {
		const notice = create();

		await notice.copy('a', 'it');
		vi.advanceTimersByTime(1500);
		await notice.copy('b', 'it');
		vi.advanceTimersByTime(1500);

		expect(notice.shown).toBe(true);
		vi.advanceTimersByTime(500);
		expect(notice.shown).toBe(false);
	});

	// Denied permission or an insecure context: don't claim it worked
	it('says nothing when the copy is refused, and logs what failed', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		writeText.mockRejectedValue(new Error('denied'));
		const notice = create();

		await expect(notice.copy('0xabc', 'the address')).resolves.toBeUndefined();

		expect(notice.shown).toBe(false);
		expect(error).toHaveBeenCalledWith('Failed to copy the address:', expect.any(Error));
		error.mockRestore();
	});

	it('hides at once on hide', async () => {
		const notice = create();
		await notice.copy('a', 'it');

		notice.hide();

		expect(notice.shown).toBe(false);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('stops its timer when the component it belongs to goes', async () => {
		const notice = create();
		await notice.copy('a', 'it');
		expect(vi.getTimerCount()).toBe(1);

		destroy?.();
		destroy = undefined;

		expect(vi.getTimerCount()).toBe(0);
	});
});
