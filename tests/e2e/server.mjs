// Serves build/ at the root and under /ipfs/bafytest/, as a static host and
// an IPFS path gateway would, with 404.html for a missing path.
// Usage: node tests/e2e/server.mjs <buildDir> <port>
import { createServer } from 'http';
import { createReadStream, statSync } from 'fs';
import { extname, join, normalize } from 'path';

const [root, port] = [process.argv[2] ?? 'build', Number(process.argv[3] ?? 4173)];
const PREFIX = '/ipfs/bafytest';
/** @type {Record<string, string>} */
const TYPES = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.txt': 'text/plain'
};

/** @param {string} path */
const isFile = (path) => {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
};

/**
 * @param {import('http').ServerResponse} res
 * @param {number} status
 * @param {string} file
 */
function send(res, status, file) {
	res.writeHead(status, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
	createReadStream(file).pipe(res);
}

createServer((req, res) => {
	const url = new URL(req.url ?? '/', 'http://localhost');
	let path = decodeURIComponent(url.pathname);
	if (path === PREFIX) {
		res.writeHead(301, { location: `${PREFIX}/${url.search}` }).end();
		return;
	}
	if (path.startsWith(`${PREFIX}/`)) path = path.slice(PREFIX.length);
	if (path.endsWith('/')) path += 'index.html';
	const file = join(root, normalize(path));
	if (!file.startsWith(join(root))) return send(res, 404, join(root, '404.html'));
	if (isFile(file)) return send(res, 200, file);
	if (isFile(join(file, 'index.html'))) {
		res.writeHead(301, { location: `${url.pathname}/${url.search}` }).end();
		return;
	}
	send(res, 404, join(root, '404.html'));
}).listen(port, () => console.log(`serving ${root} on ${port}`));
