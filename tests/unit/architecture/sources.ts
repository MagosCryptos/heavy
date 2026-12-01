import { readdirSync, statSync } from 'fs';
import { dirname, join, normalize } from 'path';

/** Every .ts and .svelte file under `dir` */
export function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return sources(path);
		return /\.(ts|svelte)$/.test(name) ? [path] : [];
	});
}

/** The module specifiers a source imports (static, dynamic and re-exported), comments left out */
export function specifiers(source: string): string[] {
	const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	return [...code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((match) => match[1]!);
}

/** The specifiers in `source` (the text of `file`) that reach into `layer` past its index.js */
export function pastTheIndex(layer: string, file: string, source: string): string[] {
	return specifiers(source).filter((specifier) => {
		const path = specifier.startsWith('#lib/')
			? join('src/lib', specifier.slice('#lib/'.length))
			: specifier.startsWith('.')
				? normalize(join(dirname(file), specifier))
				: null;
		return path !== null && path.startsWith(`${layer}/`) && path !== `${layer}/index.js`;
	});
}
