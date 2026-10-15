// Keyboard and motion preferences, in the built app.

import { test, expect } from './fixtures';

// Past the banners and the top bar, to the page, with the keyboard alone
test('the first Tab stop skips to the page', async ({ watched: page }) => {
	await page.goto('earn/');
	await expect(page.locator('h1').first()).not.toBeEmpty();

	await page.keyboard.press('Tab');
	const skip = page.getByRole('link', { name: 'Skip to content' });
	await expect(skip).toBeFocused();
	await expect(skip).toBeInViewport();

	await page.keyboard.press('Enter');
	await expect(page.locator('main#main-content')).toBeFocused();
	// And no history entry was made for it
	expect(page.url()).not.toContain('#');
});

test('a person who asks for less motion gets none', async ({ watched: page }) => {
	await page.goto('borrow/eth/');
	const button = page.locator('button.button').first();
	await expect(button).toBeVisible();
	const duration = () => button.evaluate((el) => getComputedStyle(el).transitionDuration);

	await page.emulateMedia({ reducedMotion: 'no-preference' });
	expect(await duration()).not.toBe('1e-05s');
	await page.emulateMedia({ reducedMotion: 'reduce' });
	expect(await duration()).toBe('1e-05s');
});
