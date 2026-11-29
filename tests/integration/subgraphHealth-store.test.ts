import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

describe('SubgraphHealthStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();
	});

	afterEach(() => {
		// Clean up any lingering state
	});

	describe('initialization', () => {
		it('starts with null error message', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			expect(subgraphHealth.errorMessage).toBe(null);
		});

		it('starts with isDown as false', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			expect(subgraphHealth.isDown).toBe(false);
		});

		it('hasError returns false initially', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			expect(subgraphHealth.hasError()).toBe(false);
		});
	});

	describe('setError', () => {
		it('sets error message', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Subgraph is unavailable');

			expect(subgraphHealth.errorMessage).toBe('Subgraph is unavailable');
		});

		it('sets isDown to true', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Connection failed');

			expect(subgraphHealth.isDown).toBe(true);
		});

		it('hasError returns true after error', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Timeout');

			expect(subgraphHealth.hasError()).toBe(true);
		});

		it('can update error message', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('First error');
			expect(subgraphHealth.errorMessage).toBe('First error');

			subgraphHealth.setError('Second error');
			expect(subgraphHealth.errorMessage).toBe('Second error');
		});

		it('handles empty string error', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('');

			// Empty string is truthy for isDown check (errorMessage !== null)
			expect(subgraphHealth.errorMessage).toBe('');
			expect(subgraphHealth.isDown).toBe(true);
		});

		it('handles long error messages', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			const longMessage = 'Error: '.repeat(100) + 'Subgraph indexing failed at block 12345678';
			subgraphHealth.setError(longMessage);

			expect(subgraphHealth.errorMessage).toBe(longMessage);
		});
	});

	describe('clearError', () => {
		it('clears error message to null', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Some error');
			expect(subgraphHealth.errorMessage).not.toBe(null);

			subgraphHealth.clearError();

			expect(subgraphHealth.errorMessage).toBe(null);
		});

		it('sets isDown to false', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Error');
			expect(subgraphHealth.isDown).toBe(true);

			subgraphHealth.clearError();

			expect(subgraphHealth.isDown).toBe(false);
		});

		it('hasError returns false after clear', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Error');
			expect(subgraphHealth.hasError()).toBe(true);

			subgraphHealth.clearError();

			expect(subgraphHealth.hasError()).toBe(false);
		});

		it('is idempotent when already clear', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			// Call clearError multiple times when already clear
			subgraphHealth.clearError();
			subgraphHealth.clearError();
			subgraphHealth.clearError();

			expect(subgraphHealth.errorMessage).toBe(null);
			expect(subgraphHealth.isDown).toBe(false);
		});

		it('can be called after setError multiple times', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Error 1');
			subgraphHealth.clearError();
			subgraphHealth.setError('Error 2');
			subgraphHealth.clearError();
			subgraphHealth.setError('Error 3');

			expect(subgraphHealth.errorMessage).toBe('Error 3');

			subgraphHealth.clearError();
			expect(subgraphHealth.errorMessage).toBe(null);
		});
	});

	describe('hasError', () => {
		it('returns false when no error', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			expect(subgraphHealth.hasError()).toBe(false);
		});

		it('returns true when error is set', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Test error');

			expect(subgraphHealth.hasError()).toBe(true);
		});

		it('returns false after error is cleared', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			subgraphHealth.setError('Test error');
			subgraphHealth.clearError();

			expect(subgraphHealth.hasError()).toBe(false);
		});
	});

	describe('derived: isDown', () => {
		it('reflects error state accurately', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			expect(subgraphHealth.isDown).toBe(false);

			subgraphHealth.setError('Down');
			expect(subgraphHealth.isDown).toBe(true);

			subgraphHealth.clearError();
			expect(subgraphHealth.isDown).toBe(false);

			subgraphHealth.setError('Down again');
			expect(subgraphHealth.isDown).toBe(true);
		});
	});

	describe('edge cases', () => {
		it('handles special characters in error message', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			const specialMessage = 'Error: <script>alert("xss")</script> & "quotes" \'single\'';
			subgraphHealth.setError(specialMessage);

			expect(subgraphHealth.errorMessage).toBe(specialMessage);
		});

		it('handles unicode in error message', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			const unicodeMessage = 'Subgraph error: 失败 ❌ 🚨';
			subgraphHealth.setError(unicodeMessage);

			expect(subgraphHealth.errorMessage).toBe(unicodeMessage);
		});

		it('handles newlines in error message', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			const multilineMessage = 'Error occurred:\n- Network timeout\n- Retry failed';
			subgraphHealth.setError(multilineMessage);

			expect(subgraphHealth.errorMessage).toBe(multilineMessage);
		});

		it('maintains state consistency across multiple operations', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			// Simulate a sequence of operations
			expect(subgraphHealth.isDown).toBe(false);
			expect(subgraphHealth.hasError()).toBe(false);

			subgraphHealth.setError('Error 1');
			expect(subgraphHealth.isDown).toBe(true);
			expect(subgraphHealth.hasError()).toBe(true);
			expect(subgraphHealth.errorMessage).toBe('Error 1');

			subgraphHealth.setError('Error 2');
			expect(subgraphHealth.isDown).toBe(true);
			expect(subgraphHealth.hasError()).toBe(true);
			expect(subgraphHealth.errorMessage).toBe('Error 2');

			subgraphHealth.clearError();
			expect(subgraphHealth.isDown).toBe(false);
			expect(subgraphHealth.hasError()).toBe(false);
			expect(subgraphHealth.errorMessage).toBe(null);
		});
	});

	describe('typical usage patterns', () => {
		it('handles subgraph recovery scenario', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			// Simulate: healthy -> error -> recovery -> healthy
			expect(subgraphHealth.isDown).toBe(false);

			// Subgraph goes down
			subgraphHealth.setError('Subgraph indexing is behind');
			expect(subgraphHealth.isDown).toBe(true);

			// Subgraph recovers
			subgraphHealth.clearError();
			expect(subgraphHealth.isDown).toBe(false);
		});

		it('handles banner display pattern', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			// Component mounts and checks status
			const shouldShowBanner = subgraphHealth.isDown;
			const bannerMessage = subgraphHealth.errorMessage;

			expect(shouldShowBanner).toBe(false);
			expect(bannerMessage).toBe(null);

			// Error occurs
			subgraphHealth.setError('The Graph is experiencing issues');

			// Component re-renders
			expect(subgraphHealth.isDown).toBe(true);
			expect(subgraphHealth.errorMessage).toBe('The Graph is experiencing issues');
		});

		it('handles fallback indicator pattern', async () => {
			const { subgraphHealth } = await import('#lib/stores/sources/subgraphHealth.svelte.js');

			// Application checks if it should use fallback data source
			const useFallback = () => subgraphHealth.hasError();

			expect(useFallback()).toBe(false);

			subgraphHealth.setError('Query timeout');
			expect(useFallback()).toBe(true);

			subgraphHealth.clearError();
			expect(useFallback()).toBe(false);
		});
	});
});
