# Heavy

A frontend for the BOLD stablecoin protocol (Liquity V2), built with SvelteKit and Viem.

## Developing

You need Bun 1.4.2 or newer and Node 22.22.2 or newer on 22, 24.15.0 or newer on 24, or 26 and up (`engines` in `package.json`; the tools run on Node; it is developed on Node 24.20). Install exactly what `bun.lock` records with `bun install --frozen-lockfile`, and copy `.env.example` to `.env`. `web3state-svelte`, which reads the chain and sends, is a library of its own (the repository beside this one) and installs from the tarball in `vendor/`. `bunfig.toml` keeps `bun install` and `bun add` from taking a version less than 7 days old. For a security fix that can't wait, pass `--minimum-release-age 0`. Then start a development server:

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

## Testing

```sh
bun run verify     # check, lint, test:run and build in turn: run this before merging
bun run test:run   # unit, component and integration tests (vitest, jsdom)
bun run test:coverage  # the same, with a v8 coverage report over src/
bun run e2e        # browser tests against build/ (Playwright)
```

`bun run e2e` needs a fresh `bun run build`, Google Chrome installed (it runs the system Chrome, so nothing is downloaded) and the `.env` RPC and subgraph reachable. It serves `build/` at the root and under `/ipfs/bafytest/`, as an IPFS path gateway would, and runs every test at both. Each page loads without an uncaught error or a CSP violation. A test wallet, announced to the app over EIP-6963, records each transaction instead of sending it; tests that need funds give a fresh key a balance through `eth_call` state overrides on the app's RPC requests. Nothing reaches the chain.

CodeceptJS is installed beside Playwright (`tests/codecept/`), mainly for its MCP server: the `codeceptjs` entry in `.mcp.json` lets an agent drive the built app in Chrome (`start_browser`, `run_code`, `snapshot`; traces and screenshots go to `tests/codecept/output/`). It serves `build-sepolia/` with the same server and system Chrome as `bun run e2e`, and `E2E_PREFIX=/ipfs/bafytest` selects the gateway copy. Open pages with a leading slash (`I.amOnPage('/earn/')`): a base URL ending in `/` makes `//earn/`, which the app shows as the dashboard. `bun run codecept` and `bun run codecept:ipfs` run its journeys (`tests/codecept/sepolia/`, feature tests of the built app on Sepolia, never mainnet) at the root and under the gateway prefix; they need a fresh `bun run build:sepolia`, Chrome and the `.env.sepolia` RPC, and they share the Playwright tier's test wallet and `eth_call` state overrides (`tests/e2e/wallet.ts`).

## Deploying

Heavy has no server: every page reads the wallet, the RPC and the subgraph from the browser. Any static file host can serve `build/` as it is, for example Netlify, Cloudflare Pages, GitHub Pages, S3, nginx or an IPFS gateway.

- Every route is prerendered as `<route>/index.html`, and URLs end in a slash (`/earn/`), so deep links work without rewrite rules. Hosts redirect `/earn` to `/earn/` on their own.
- `build/404.html` is an app shell for every other URL, so unknown paths show the app's own error page. Netlify, Cloudflare Pages and GitHub Pages serve it automatically; on nginx, add `error_page 404 /404.html;`. It loads its scripts from the domain root, so it only works when the app is served from the root.
- The prerendered pages load their scripts by relative path, so the site also works under an IPFS gateway's `/ipfs/<cid>/` prefix. Unknown paths there get the gateway's 404 page instead of the app's.
- Heavy refuses to run inside another site's frame, so it can't be overlaid for clickjacking. Netlify and Cloudflare Pages read `build/_headers`, which sends `frame-ancestors 'none'` and `X-Frame-Options: DENY`. On nginx, add `add_header Content-Security-Policy "frame-ancestors 'none'" always;` and `add_header X-Frame-Options DENY always;`. Where headers can't be set (IPFS, GitHub Pages), the app checks for itself: inside a frame it shows only a link that opens it in its own tab.
- `build/_headers` also sends `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. On nginx, add `add_header Referrer-Policy no-referrer always;` and `add_header X-Content-Type-Options nosniff always;`. They have no fallback where headers can't be set.
- Caching: files under `_app/immutable/` are named by their content hash, so they can be cached for good (`Cache-Control: public, max-age=31536000, immutable`). Everything else must revalidate on each load (`Cache-Control: no-cache`): the pages (`index.html` and every `<route>/index.html`), `_app/version.json`, which SvelteKit uses to notice a new deploy, and `_app/env.js`, the runtime settings. `env.js` is not hashed, so a cached copy keeps serving the old addresses and URLs after a redeploy. A host that sets a default `max-age` on them needs a rule for those paths.

### GitHub Pages: bold.magoscryptos.dev

`.github/workflows/deploy.yml` checks, tests and builds each push to `main`, and publishes it to GitHub Pages at https://bold.magoscryptos.dev. It builds from `.env.example`, with two values taken from the repository's secrets (Settings, Secrets and variables, Actions):

- `PUBLIC_WALLET_CONNECT_PROJECT_ID`: the Reown project, with the site's domain on its allowlist. Without it nothing is published, since no wallet could connect.
- `PUBLIC_SUBGRAPH_URL`: the gateway URL, with a key restricted to the site's domain. The key can be read in the published JavaScript. Without it the site runs on chain reads, and a banner says the data is degraded.

The domain needs a DNS record, `CNAME` from `bold` to `magoscryptos.github.io`, and is set in the repository's Pages settings.

### IPFS: use a subdomain gateway or DNSLink

Link to an IPFS copy of Heavy as `https://<cid>.ipfs.<gateway>/` (a subdomain gateway such as `dweb.link`, with a CIDv1 in base32) or through a DNSLink domain. Don't link to a path gateway URL like `https://<gateway>/ipfs/<cid>/`.

A path gateway serves every site it hosts from the same origin. They all share one `localStorage` and IndexedDB, and one set of wallet "connected site" permissions. Any other page on that gateway can read the WalletConnect session keys Heavy state objects, and can ask an injected wallet for the accounts already granted to Heavy, without a prompt. Its signing requests then show the same site name as Heavy's. A subdomain gateway or a DNSLink domain gives Heavy an origin of its own.

When the app runs under `/ipfs/` or `/ipns/`, it shows a warning banner saying this, which the user can dismiss.

### Configuration

`.env` is read at build time, so each chain needs its own build:

- The chain, RPC, the same RPC's WebSocket (`PUBLIC_CHAIN_WS_URL`, optional: it pushes each new block, which the footer shows and the reads are made at), WalletConnect project ID, subgraph and contract addresses are compiled into the JavaScript.
- The build compares every contract address in `.env` with the protocol's deployment file, `submodules/bold/contracts/addresses/<chainId>.json`, and stops on any mismatch. The submodule must be checked out for this (`git submodule update --init submodules/bold`). A chain without a deployment file, such as a local one, builds with a warning.
- `PUBLIC_LIQUITY_STATS_URL`, `PUBLIC_SAFE_API_URL`, `PUBLIC_CONTRACT_SBOLD`, `PUBLIC_YBOLD_ENABLED`, `PUBLIC_YBOLD_URL`, `PUBLIC_AIRDROP_VAULTS_URL` and `PUBLIC_LEGACY_CHECK` are written to `build/_app/env.js` instead. The pages load that file at runtime, so you can edit it after the build to change these values for one deployment.
- `PUBLIC_CONTRACT_SBOLD` is also checked against K3 Capital's vault, pinned in `src/config/sbold.ts`: on a chain with a pinned address (mainnet), the build stops on any other address, and the app leaves sBOLD off if `_app/env.js` is edited to one.

### Content Security Policy

Every page carries a Content Security Policy in a `<meta>` tag, built from `src/config/csp.ts`. Scripts run only from the app's own files. Network requests can go only to the hosts in the build's `.env` (RPC, subgraph, Liquity API, Safe service, airdrop vault list), plus WalletConnect/Reown and the Coinbase connectors, including their telemetry endpoints. Images load only from the app's own files, wallet icons and the airdrop vault list's host. Only the origins go into the policy, never the paths.

Users can switch to their own RPC or subgraph in the app's Data sources modal. The policy allows the RPC providers listed in `src/config/rpcAllowList.ts`, and the modal takes an RPC only from those, and only if it serves the build's chain. A custom subgraph has to be the configured subgraph itself, with the user's own key: the same host and the same subgraph id (the gateway serves anyone's published subgraph on one host). A custom RPC is checked again at each load: one that serves another chain, or whose latest block is more than 30 minutes behind the build's RPC's, is removed and the app reloads on the build's RPC with a notice. Neither applies under `/ipfs/` or `/ipns/`, where other sites share the origin's storage. Build with `PUBLIC_DATA_SOURCES_ANY_HOST=true` to allow any https host for both: it adds `https:` to the policy's network requests.

So if you point `PUBLIC_LIQUITY_STATS_URL`, `PUBLIC_SAFE_API_URL` or `PUBLIC_AIRDROP_VAULTS_URL` in `_app/env.js` at a host that isn't `api.liquity.org` or `api.safe.global`, rebuild. Otherwise the browser blocks the requests. If a wallet library update adds a host, the browser console names the blocked URL. Add the host in `src/config/csp.ts`.

## Licence

[MIT](LICENSE). The OpenMono fonts are under the SIL Open Font License 1.1 (`static/licenses/OpenMono-OFL.txt`), and `submodules/bold` is Liquity's, under its own licence.
