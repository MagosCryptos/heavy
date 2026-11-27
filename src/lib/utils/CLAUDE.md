# `src/lib/utils/`

- `utils/` - Pure helpers, in two groups: how a read is kept and refreshed in `reactive/` (`cachedResource.svelte.ts`, `derivedResource.svelte.ts`, `invalidation.ts`, `poll.ts`, `sequenceGuard.ts`; `poll.ts` also holds `BLOCK_TIME_MS`, the 12 s slot time at which a chain value that follows the chain block by block is re-read), and the generic ones at the top (`format.ts`, `decimal.ts`, `fetchJson.ts`, `gatewayPath.ts`, `loanMode.ts`...). A `utils` file imports no other `src/lib` directory
