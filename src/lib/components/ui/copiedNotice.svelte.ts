// How long a copy button says it copied
const SHOWN_FOR_MS = 2000;

/**
 * Copies text to the clipboard and says so: `shown` is true from a copy that
 * worked until two seconds later. Create during component initialisation:
 * the timer that turns it off is cleared when the component goes.
 */
export class CopiedNotice {
	shown = $state(false);
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor() {
		$effect(() => () => clearTimeout(this.#timer));
	}

	/** Never rejects: a denied permission or an insecure context is logged, and nothing is shown */
	async copy(text: string, what: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
		} catch (error) {
			console.error(`Failed to copy ${what}:`, error);
			return;
		}
		this.shown = true;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => (this.shown = false), SHOWN_FOR_MS);
	}

	hide(): void {
		clearTimeout(this.#timer);
		this.shown = false;
	}
}
