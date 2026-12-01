// A deeply reactive object for state object mocks whose fields a component's effects
// can track. Import it after vi.resetModules(), as the component does Svelte,
// or the two use different runtimes and nothing is tracked.

export function createReactiveState<T extends object>(initial: T): T {
	const state = $state(initial);
	return state;
}
