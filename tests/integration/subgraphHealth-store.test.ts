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
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			expect(subgraphHealth.errorMessage).toBe(null);
		});

		it('starts with isDown as false', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			expect(subgraphHealth.isDown).toBe(false);
		});

		it('hasError returns false initially', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			expect(subgraphHealth.hasError()).toBe(false);
		});
	});

	describe('setError', () => {
		it('sets error message', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('Subgraph is unavailable');

			expect(subgraphHealth.errorMessage).toBe('Subgraph is unavailable');
		});

		it('sets isDown to true', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('Connection failed');

			expect(subgraphHealth.isDown).toBe(true);
		});

		it('hasError returns true after error', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('Timeout');

			expect(subgraphHealth.hasError()).toBe(true);
		});

		it('can update error message', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('First error');
			expect(subgraphHealth.errorMessage).toBe('First error');

			subgraphHealth.setError('Second error');
			expect(subgraphHealth.errorMessage).toBe('Second error');
		});

		it('handles empty string error', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('');

			// Empty string is truthy for isDown check (errorMessage !== null)
			expect(subgraphHealth.errorMessage).toBe('');
			expect(subgraphHealth.isDown).toBe(true);
		});

		it('handles long error messages', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			const longMessage = 'Error: '.repeat(100) + 'Subgraph indexing failed at block 12345678';
			subgraphHealth.setError(longMessage);

			expect(subgraphHealth.errorMessage).toBe(longMessage);
		});
	});

	describe('clearError', () => {
		it('clears error message to null', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('Some error');
			expect(subgraphHealth.errorMessage).not.toBe(null);

			subgraphHealth.clearError();

			expect(subgraphHealth.errorMessage).toBe(null);
		});

		it('sets isDown to false', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('Error');
			expect(subgraphHealth.isDown).toBe(true);

			subgraphHealth.clearError();

			expect(subgraphHealth.isDown).toBe(false);
		});

		it('hasError returns false after clear', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('Error');
			expect(subgraphHealth.hasError()).toBe(true);

			subgraphHealth.clearError();

			expect(subgraphHealth.hasError()).toBe(false);
		});

		it('is idempotent when already clear', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			// Call clearError multiple times when already clear
			subgraphHealth.clearError();
			subgraphHealth.clearError();
			subgraphHealth.clearError();

			expect(subgraphHealth.errorMessage).toBe(null);
			expect(subgraphHealth.isDown).toBe(false);
		});

		it('can be called after setError multiple times', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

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
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			expect(subgraphHealth.hasError()).toBe(false);
		});

		it('returns true when error is set', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('Test error');

			expect(subgraphHealth.hasError()).toBe(true);
		});

		it('returns false after error is cleared', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			subgraphHealth.setError('Test error');
			subgraphHealth.clearError();

			expect(subgraphHealth.hasError()).toBe(false);
		});
	});

	describe('derived: isDown', () => {
		it('reflects error state accurately', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			expect(subgraphHealth.isDown).toBe(false);

			subgraphHealth.setError('Down');
			expect(subgraphHealth.isDown).toBe(true);

			subgraphHealth.clearError();
			expect(subgraphHealth.isDown).toBe(false);

			subgraphHealth.setError('Down again');
			expect(subgraphHealth.isDown).toBe(true);
		});
	});

	describe('subscribe', () => {
		it('calls listener immediately with current state', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			subgraphHealth.subscribe(listener);

			expect(listener).toHaveBeenCalledTimes(1);
			expect(listener).toHaveBeenCalledWith(null);
		});

		it('calls listener immediately with current error', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			subgraphHealth.setError('Existing error');
			subgraphHealth.subscribe(listener);

			expect(listener).toHaveBeenCalledTimes(1);
			expect(listener).toHaveBeenCalledWith('Existing error');
		});

		it('notifies listener on setError', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			subgraphHealth.subscribe(listener);
			listener.mockClear(); // Clear the initial call

			subgraphHealth.setError('New error');

			expect(listener).toHaveBeenCalledTimes(1);
			expect(listener).toHaveBeenCalledWith('New error');
		});

		it('notifies listener on clearError', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			subgraphHealth.setError('Error');
			subgraphHealth.subscribe(listener);
			listener.mockClear();

			subgraphHealth.clearError();

			expect(listener).toHaveBeenCalledTimes(1);
			expect(listener).toHaveBeenCalledWith(null);
		});

		it('does not notify on clearError when already clear', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			subgraphHealth.subscribe(listener);
			listener.mockClear();

			subgraphHealth.clearError(); // Already null, should not notify

			expect(listener).not.toHaveBeenCalled();
		});

		it('returns unsubscribe function', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			const unsubscribe = subgraphHealth.subscribe(listener);

			expect(typeof unsubscribe).toBe('function');
		});

		it('unsubscribe stops notifications', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			const unsubscribe = subgraphHealth.subscribe(listener);
			listener.mockClear();

			unsubscribe();

			subgraphHealth.setError('Should not notify');

			expect(listener).not.toHaveBeenCalled();
		});

		it('supports multiple listeners', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener1 = vi.fn();
			const listener2 = vi.fn();
			const listener3 = vi.fn();

			subgraphHealth.subscribe(listener1);
			subgraphHealth.subscribe(listener2);
			subgraphHealth.subscribe(listener3);

			listener1.mockClear();
			listener2.mockClear();
			listener3.mockClear();

			subgraphHealth.setError('Broadcast error');

			expect(listener1).toHaveBeenCalledWith('Broadcast error');
			expect(listener2).toHaveBeenCalledWith('Broadcast error');
			expect(listener3).toHaveBeenCalledWith('Broadcast error');
		});

		it('unsubscribe only affects that listener', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener1 = vi.fn();
			const listener2 = vi.fn();

			const unsubscribe1 = subgraphHealth.subscribe(listener1);
			subgraphHealth.subscribe(listener2);

			listener1.mockClear();
			listener2.mockClear();

			unsubscribe1();

			subgraphHealth.setError('Only listener2');

			expect(listener1).not.toHaveBeenCalled();
			expect(listener2).toHaveBeenCalledWith('Only listener2');
		});

		it('handles rapid subscribe/unsubscribe', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			// Rapid subscribe/unsubscribe
			const unsub1 = subgraphHealth.subscribe(listener);
			unsub1();
			const unsub2 = subgraphHealth.subscribe(listener);
			unsub2();
			const unsub3 = subgraphHealth.subscribe(listener);

			listener.mockClear();

			subgraphHealth.setError('Test');

			// Only the last subscription should be active
			expect(listener).toHaveBeenCalledTimes(1);
		});

		it('handles unsubscribe called multiple times', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			const unsubscribe = subgraphHealth.subscribe(listener);
			listener.mockClear();

			// Call unsubscribe multiple times - should not throw
			unsubscribe();
			unsubscribe();
			unsubscribe();

			subgraphHealth.setError('Test');

			expect(listener).not.toHaveBeenCalled();
		});
	});

	describe('edge cases', () => {
		it('handles special characters in error message', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			const specialMessage = 'Error: <script>alert("xss")</script> & "quotes" \'single\'';
			subgraphHealth.setError(specialMessage);

			expect(subgraphHealth.errorMessage).toBe(specialMessage);
		});

		it('handles unicode in error message', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			const unicodeMessage = 'Subgraph error: 失败 ❌ 🚨';
			subgraphHealth.setError(unicodeMessage);

			expect(subgraphHealth.errorMessage).toBe(unicodeMessage);
		});

		it('handles newlines in error message', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			const multilineMessage = 'Error occurred:\n- Network timeout\n- Retry failed';
			subgraphHealth.setError(multilineMessage);

			expect(subgraphHealth.errorMessage).toBe(multilineMessage);
		});

		it('maintains state consistency across multiple operations', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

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

		it('listener receives correct state during rapid state changes', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const states: (string | null)[] = [];
			const listener = (error: string | null) => states.push(error);

			subgraphHealth.subscribe(listener);

			subgraphHealth.setError('A');
			subgraphHealth.setError('B');
			subgraphHealth.clearError();
			subgraphHealth.setError('C');

			// Initial + 4 changes
			expect(states).toEqual([null, 'A', 'B', null, 'C']);
		});
	});

	describe('typical usage patterns', () => {
		it('handles subgraph recovery scenario', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			// Simulate: healthy -> error -> recovery -> healthy
			subgraphHealth.subscribe(listener);
			expect(subgraphHealth.isDown).toBe(false);

			// Subgraph goes down
			subgraphHealth.setError('Subgraph indexing is behind');
			expect(subgraphHealth.isDown).toBe(true);

			// Subgraph recovers
			subgraphHealth.clearError();
			expect(subgraphHealth.isDown).toBe(false);

			// Verify listener was notified of all transitions
			expect(listener).toHaveBeenCalledTimes(3); // initial + error + clear
		});

		it('handles banner display pattern', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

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
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');

			// Application checks if it should use fallback data source
			const useFallback = () => subgraphHealth.hasError();

			expect(useFallback()).toBe(false);

			subgraphHealth.setError('Query timeout');
			expect(useFallback()).toBe(true);

			subgraphHealth.clearError();
			expect(useFallback()).toBe(false);
		});

		it('handles cleanup on component unmount', async () => {
			const { subgraphHealth } = await import('$lib/stores/subgraphHealth.svelte');
			const listener = vi.fn();

			// Component mounts
			const unsubscribe = subgraphHealth.subscribe(listener);
			listener.mockClear();

			// Component unmounts
			unsubscribe();

			// State changes should not affect unmounted component
			subgraphHealth.setError('Error after unmount');

			expect(listener).not.toHaveBeenCalled();
		});
	});
});
