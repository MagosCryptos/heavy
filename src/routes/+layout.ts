// Heavy has no server. Every page reads the wallet, the RPC and the subgraph
// from the browser, so pages render only on the client. Each route is still
// prerendered as an app shell at <route>/index.html, which lets any static
// host, IPFS gateways included, serve deep links without rewrite rules.
export const ssr = false;
export const prerender = true;
export const trailingSlash = 'always';
