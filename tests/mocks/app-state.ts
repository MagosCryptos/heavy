// Mock for SvelteKit's $app/state module (runes-based navigation state).
// Components read these synchronously during render; a plain object suffices
// for tests. Defaults to the app root so path-based logic has something real.
export const page = {
	params: {},
	url: new URL('http://localhost/'),
	route: { id: '/' },
	status: 200,
	error: null,
	data: {},
	form: null,
	state: {}
};

export const navigating = {
	from: null,
	to: null,
	type: null,
	willUnload: false,
	delta: null,
	complete: Promise.resolve()
};

export const updated = {
	current: false,
	check: async () => false
};
