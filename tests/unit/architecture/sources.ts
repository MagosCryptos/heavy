import { readdirSync, statSync } from 'fs';
import { join } from 'path';

/** Every .ts and .svelte file under `dir` */
export function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return sources(path);
		return /\.(ts|svelte)$/.test(name) ? [path] : [];
	});
}

/** A source with its block comments, and the comments that have a line to themselves, left out */
export function withoutComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** The module specifiers a source imports (static, dynamic and re-exported), comments left out */
export function specifiers(source: string): string[] {
	const code = withoutComments(source);
	return [...code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((match) => match[1]!);
}
