# `src/config/`

- `src/config/` - Read by `vite.config.ts` in Node as well as by the app, so it imports nothing from `src/lib`: `csp.ts` (the Content Security Policy), `addresses.ts` (the build's check of every contract address against the submodule's deployment file), `buildInfo.ts` (`__BUILD_INFO__` and the version name), `rpcAllowList.ts`, `legacy.ts`, `sbold.ts`
