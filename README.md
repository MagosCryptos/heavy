# Heavy

A frontend for the BOLD stablecoin protocol (Liquity V2), built with SvelteKit and Viem.

## Developing

Once you've installed dependencies with `bun install` and copied `.env.example` to `.env`, start a development server:

```sh
bun run dev

# or start the server and open the app in a new browser tab
bun run dev -- --open
```

## Building

To create a production build:

```sh
bun run build
```

The site is written to `build/` as static files. You can preview it with `bun run preview`.

## Deploying

Heavy has no server: every page reads the wallet, the RPC and the subgraph from the browser. Any static file host can serve `build/` as it is, for example Netlify, Cloudflare Pages, GitHub Pages, S3, nginx or an IPFS gateway.

- Every route is prerendered as `<route>/index.html`, and URLs end in a slash (`/earn/`), so deep links work without rewrite rules. Hosts redirect `/earn` to `/earn/` on their own.
- `build/404.html` is an app shell for every other URL, so unknown paths show the app's own error page. Netlify, Cloudflare Pages and GitHub Pages serve it automatically; on nginx, add `error_page 404 /404.html;`. It loads its scripts from the domain root, so it only works when the app is served from the root.
- The prerendered pages load their scripts by relative path, so the site also works under an IPFS gateway's `/ipfs/<cid>/` prefix. Unknown paths there get the gateway's 404 page instead of the app's.

### Configuration

`.env` is read at build time, so each chain needs its own build:

- The chain, RPC, WalletConnect project ID, subgraph and contract addresses are compiled into the JavaScript.
- `PUBLIC_LIQUITY_STATS_URL`, `PUBLIC_SAFE_API_URL`, `PUBLIC_CONTRACT_SBOLD`, `PUBLIC_YBOLD_ENABLED` and `PUBLIC_YBOLD_URL` are written to `build/_app/env.js` instead. The pages load that file at runtime, so you can edit it after the build to change these values for one deployment.
