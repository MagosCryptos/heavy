// The colours of the stylesheet as a browser would resolve them for a page
// of one theme: `var()` followed, the neutrals' formula worked out, every
// colour as #rrggbb. For the tests that hold the themes to their contrast.

export const THEMES = ['main', 'borrow', 'multiply', 'earn', 'stake'] as const;
export type ThemeName = (typeof THEMES)[number];

interface Rule {
	selectors: string[];
	declarations: [name: string, value: string][];
}

/** The rules of a stylesheet that declare custom properties, in source order */
function rules(css: string): Rule[] {
	const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
	return [...code.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
		selectors: selectors!.split(',').map((selector) => selector.trim()),
		declarations: [...body!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(
			([, name, value]) => [name!, value!.trim()] as [string, string]
		)
	}));
}

/** The custom properties a theme's own rule declares: `[data-theme='borrow'] { … }` */
export function ownDeclarations(css: string, theme: ThemeName): string[] {
	return rules(css)
		.filter((rule) => rule.selectors.includes(`[data-theme='${theme}']`))
		.flatMap((rule) => rule.declarations.map(([name]) => name));
}

/** OKLCH to sRGB, each channel clipped to 0..1 */
function oklchToSrgb(l: number, c: number, h: number): [number, number, number] {
	const a = c * Math.cos((h * Math.PI) / 180);
	const b = c * Math.sin((h * Math.PI) / 180);
	const [L, M, S] = [
		l + 0.3963377774 * a + 0.2158037573 * b,
		l - 0.1055613458 * a - 0.0638541728 * b,
		l - 0.0894841775 * a - 1.291485548 * b
	].map((x) => x ** 3) as [number, number, number];
	const gamma = (x: number) => {
		const clipped = Math.min(1, Math.max(0, x));
		return clipped <= 0.0031308 ? 12.92 * clipped : 1.055 * clipped ** (1 / 2.4) - 0.055;
	};
	return [
		gamma(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
		gamma(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
		gamma(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S)
	];
}

const toHex = (channels: [number, number, number]) =>
	'#' +
	channels
		.map((c) =>
			Math.round(c * 255)
				.toString(16)
				.padStart(2, '0')
		)
		.join('');

/**
 * Every custom property an element with `data-theme={theme}` on <html> has,
 * resolved. A colour written as hex or as oklch() comes back as #rrggbb;
 * anything else (a size, a colour with alpha) as written.
 */
export function themeTokens(css: string, theme: ThemeName): Record<string, string> {
	const raw: Record<string, string> = {};
	const matches = new Set([':root', '[data-theme]', `[data-theme='${theme}']`]);
	for (const rule of rules(css)) {
		if (!rule.selectors.some((selector) => matches.has(selector))) continue;
		for (const [name, value] of rule.declarations) raw[name] = value;
	}

	const resolve = (value: string): string => {
		let out = value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
			if (!(name in raw)) throw new Error(`${name} is not declared for ${theme}`);
			return resolve(raw[name]!);
		});
		out = out.replace(/calc\(\s*([\d.]+)\s*\*\s*([\d.]+)\s*\)/g, (_, x: string, y: string) =>
			String(Number(x) * Number(y))
		);
		const oklch = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(out);
		if (oklch) return toHex(oklchToSrgb(Number(oklch[1]), Number(oklch[2]), Number(oklch[3])));
		const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(out);
		if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
		return /^#[0-9a-f]{6}$/i.test(out) ? out.toLowerCase() : out;
	};

	return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, resolve(value)]));
}

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two #rrggbb colours */
export function contrast(a: string, b: string): number {
	if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b))
		throw new Error(`not two #rrggbb colours: ${a}, ${b}`);
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (light + 0.05) / (dark + 0.05);
}
