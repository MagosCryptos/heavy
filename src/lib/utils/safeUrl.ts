// Links that come from external JSON (the known delegates and initiatives
// lists). Svelte puts an href into the DOM as given, so a `javascript:` URL
// there would run in this page when clicked.

/** The value if it parses as an https: URL, otherwise undefined */
export function httpsUrl(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	try {
		return new URL(value).protocol === 'https:' ? value : undefined;
	} catch {
		return undefined;
	}
}
