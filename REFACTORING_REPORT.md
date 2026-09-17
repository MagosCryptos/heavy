**Heavy: correct-by-construction refactoring opportunities**

Reviewed 2026-09-17 at commit `af85f6e3f11d7e900d4a79480f3abc0ffa88c630`.

The largest opportunity is to make validated transaction intent, execution ownership, and data provenance explicit domain objects. Heavy already has substantial defensive logic and regression coverage. Many guarantees still depend on callers remembering which boolean, optional field, parser, or sequence guard to use. Moving those guarantees into constructors and narrow interfaces would prevent recurring classes of mistakes.

Scope: Heavy's transaction system, forms and routes, stores, financial calculations, configuration, and GraphQL/REST boundaries. The BOLD submodule supplied selected protocol references; its contracts and reference frontend were not comprehensively audited. Application behavior was reviewed through source inspection and mocked tests; no live wallet transactions were submitted.

Here, correct by construction means invalid combinations cannot be produced through the normal application API. TypeScript unions enforce structural relationships; private constructors and boundary parsers establish numeric and semantic invariants; owned async operations enforce lifecycle rules. None of these can guarantee that blockchain state remains unchanged before mining. Existing execution-time reads, contract constraints, and receipt checks must remain.

Validation completed:

- `bun run check`: passed, with 0 errors and 0 warnings.
- `bun run test:run`: 76 test files and 1,216 tests passed.
- Four temporary transaction-controller probes confirmed the lifecycle behaviors described under R01 and R02. They passed assertions of the current behavior, rather than asserting the desired refactored behavior. The [probe source](/tmp/heavy-refactoring-review.probe.test.ts) was retained outside the project. To rerun it, copy it under `tests/` and run Vitest against that file.
- A direct calculation using the installed Viem confirmed the parser and precision examples under R04.
- Vitest emitted the existing configuration warning about the Svelte plugin's `hot` option. It did not fail the run.

Priority reflects refactoring value, not a security severity classification. Small means a localized type/API change; medium spans several producers and consumers; large changes shared orchestration. Sizes are relative, not delivery estimates.

| ID | Opportunity | Priority | Size | Invariant to establish |
| --- | --- | --- | --- | --- |
| R01 | Own preparation, execution, and outcome in one flow run | High | Large | A caller receives its own result; superseded work cannot become active |
| R02 | Tag transaction identities and model legal step transitions | High | Medium–large | A Safe proposal cannot be mistaken for an Ethereum transaction |
| R03 | Bind quotes and transaction arguments to an immutable intent | High | Medium | Preview, limits, and submitted arguments refer to the same inputs |
| R04 | Parse amounts once and retain exact, unit-specific values | High | Medium | Invalid text and display numbers cannot become executable amounts |
| R05 | Replace optional-field and boolean combinations with variants | High | Small–medium | Each operation carries precisely its required payload |
| R06 | Represent governance allocations as coherent records | Medium | Medium | Initiative, direction, and amount cannot lose their association |
| R07 | Derive contract selection and funding from a branch operation | Medium | Medium | Branch, ABI, native value, and approval requirements agree |
| R08 | Construct configuration and external data through parsers | Medium | Medium | Unchecked strings and payloads cannot masquerade as domain values |
| R09 | Introduce a canonical trove reference and loaded-loan context | Medium | Medium | Display IDs and unloaded placeholders cannot identify a transaction target |
| R10 | Preserve unknown, partial, fallback, and stale data states | High | Medium | A failed read cannot silently become a known zero or fresh value |
| R11 | Centralize keyed async ownership and guarded commits | Medium | Medium–large | An obsolete request cannot update another account's or generation's state |
| R12 | Build protocol actions from explicit position states | Medium | Medium | Callers express intent without choosing an incompatible entrypoint |

1. **R01: Own preparation, execution, and outcome in one flow run.**

   Evidence: [startFlow and preparation](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/context.svelte.ts:74), [execution ownership](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/context.svelte.ts:142), and [dismissal](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/context.svelte.ts:448). `_signer` is assigned before awaiting step construction, but the execution epoch is claimed only after construction. The flow, definitions, signer, and epoch are separate fields. `startFlow()` ultimately returns the singleton's `isComplete`, rather than the outcome of the run it started.

   Three controller probes confirmed concrete consequences: dismissing during deferred preparation still permits later submission and reopens the modal; an older preparation resolving late replaces a newer completed flow; a superseded caller returns `true` after a newer flow succeeds, although its own transaction was never receipt-confirmed by the controller. These are controller-level reproductions; reachability depends on the surrounding UI sequence.

   Construct a `FlowRun` before the first await. It should own the immutable request, signer and chain context, step definitions and states, cancellation token, and a run-specific outcome promise. Preparation and skip checks must use that ownership too. Expose an explicit result such as `confirmed | failed | cancelled | superseded | no-op`, and attach success-only form updates to an `onConfirmed` callback owned by the run. This also addresses callers that currently ignore the boolean and clear inputs after a failed flow, such as [sBOLD deposit/redeem](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/earn/sbold/+page.svelte:177) and [earn deposit/withdraw](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/earn/[pool]/+page.svelte:152).

   Bind the request once. Currently [flow factories](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/openBorrow.ts:147) capture one request in zero-argument closures, while `startFlow(request, definition)` accepts another request separately. A `prepareFlow(request)` dispatcher or opaque prepared plan removes that second, potentially inconsistent source of identity.

   First step: extract run ownership while preserving the existing executor. Validate cancellation during preparation and skip checks, overlapping starts, run-specific outcomes, and failed submissions retaining form inputs. Preserve the existing behavior that records a hash arriving after a wallet change: cancellation can prevent future submissions, but cannot undo an already submitted transaction.

2. **R02: Tag transaction identities and model legal step transitions.**

   Evidence: [TxStep and TxStepDefinition](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/types.ts:9), [post-submission hash classification](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/context.svelte.ts:208), and [Safe detection state](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/wallet.svelte.ts:19). Both proposal and transaction hashes use the same hex-string type. `execute()` returns an untagged hash, and the controller inspects the mutable `wallet.isSafe` after the await. Safe detection also represents both an EOA and an unsuccessful detection as `null`.

   A fourth probe started a Safe submission, switched the wallet context to an EOA while submission was pending, and then resolved the original proposal. The controller stored that proposal in `txHash`, leaving `safeTxHash` absent. Independently, the `TxStep` interface permits combinations such as `confirming` without either identity or `error` without an error payload, and partial-update helpers can create them.

   Return the identity from the adapter that submitted the operation, using the wallet context captured for that submission:

   ```ts
   type Submission =
     | { kind: 'ethereum'; hash: EthereumTxHash }
     | { kind: 'safe-proposal'; hash: SafeProposalHash };
   ```

   Use separate step variants for awaiting signature, awaiting Safe execution, awaiting a receipt, confirmed, and failed. A failed variant must retain enough information to distinguish resuming observation from resubmitting. Transition functions should require the appropriate source state instead of accepting `Partial<TxStep>`. Derive flow completion from its steps, and represent an empty plan explicitly. Model Safe detection as disabled, resolving, EOA, Safe, or failed; a detection failure should not manufacture an EOA result.

   First step: introduce tagged submissions at the wallet boundary, then migrate retry state. Validate Safe-to-EOA and EOA-to-Safe switches during submission, unresolved proposals, receipt timeouts, reverts, cancellations, and repricing. Keep the existing retry/replacement tests as regression anchors.

3. **R03: Bind quotes and transaction arguments to an immutable intent.**

   Evidence: [Multiply quote and request construction](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/multiply/[collateral]/+page.svelte:246) and [leverage adjustment](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/loan/leverage/+page.svelte:121). Multiply passes deposit, leverage, and branch into an async quote, then rereads deposit, branch, account, and delegation state when constructing the request. Inputs remain editable during this interval. The loan leverage page similarly reads the loan/account after awaiting a quote.

   This permits a request assembled from two different moments: an old quote can be combined with a newly edited deposit or a different selected position. Validation also uses oracle-based projected borrowing before the DEX quote produces the actual BOLD amount. The quote result does not carry the inputs needed to establish that correspondence.

   Construct an immutable `LeverageIntent` containing account, deployment, branch/trove reference, exact amounts, direction, and rate policy. Quote that object and return an opaque quoted intent with its input identity, computed amounts, and observation metadata. Build the preview, resulting-position validation, and execution plan from that same object. An edit creates a new intent and invalidates acceptance of the old one. Heavy's [redemption quote binding](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/redeem/+page.svelte:87) is an existing pattern to extend.

   Include explicit fee/slippage policies. [Rate adjustment](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/adjustRate.ts:42) predicts its fee again at execution, so its cap is not inherently bound to the earlier displayed fee. Borrow, Multiply, and batch switching deliberately use unbounded caps. Preserve that policy initially as an explicit `unbounded` variant; changing it to a user-accepted maximum is a separate behavior decision. Where a maximum or minimum is promised, carry it through to contract arguments.

   First step: snapshot Multiply inputs before quoting and make its builder consume the returned quote object. Validate edits and account/branch changes during a delayed quote, as well as actual quoted debt near the minimum-debt and collateral-ratio boundaries. Quote freshness still requires execution-time policy and on-chain limits.

4. **R04: Parse amounts once and retain exact, unit-specific values.**

   Evidence: [human-unit validation](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/validation/position.ts:18), [borrow validation and conversion](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/borrow/[collateral]/+page.svelte:201), [earn deposit validation](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/earn/[pool]/+page.svelte:128), and [leverage collateral sizing](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/loan/leverage/+page.svelte:131).

   Forms mix `parseFloat`, parsers that convert failures to `0n`, and a later `parseEther` during submission. For example, `1abc` parses as the positive number `1`, but the installed Viem rejects it. An earn deposit can therefore satisfy its positive-float check and its fallback-zero balance check before failing at submission. Separately, leverage reconstructs an executable amount from `LoanView` numbers despite that view's [display-only contract](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/utils/loanView.ts:3). The exact value `1000000000000000001n` becomes `1000000000000000000n` through the number-to-display-to-wei round trip.

   Introduce one parser returning `empty | invalid | valid`, with the valid variant containing an exact amount. Use its result for validation, preview, Max, and request construction. Define opaque values for positive/nonnegative amounts, asset-specific amounts, annual rates, and bounded slippage. Constructors should check sign, precision, and ABI range. Operations should consume these values through named arithmetic functions; presentation converts them to numbers only at the final display boundary.

   Move minimum debt, nonzero change, and resulting-position checks into command factories that return either a validated command or field errors. A boolean UI gate does not establish an invariant for exported flow builders. Compute new balances from raw trove bigints, and convert percent strings directly into the required fixed-point rate scale without an intermediate floating-point division.

   First step: migrate leverage sizing and deposit parsing. Validate malformed text, excess precision, zero/negative values, exact Max, one wei around thresholds, and cross-asset misuse with compile-time checks. Keep approximate chart and formatting calculations as presentation concerns.

5. **R05: Replace optional-field and boolean combinations with variants.**

   Evidence: [UpdateLeverageRequest](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/types.ts:175), [lever execution defaults](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/leverage.ts:195), [open rate fields](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/types.ts:47), and [UnstakingStrategy](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/stake.ts:132).

   `direction: 'up'` currently compiles without `boldAmount` or a fee policy; `'down'` compiles without `minBoldAmount`. Execution substitutes zero or `maxUint256`. `UnstakingStrategy` permits both flags to be true or reallocation to be selected without allocations. Manual/delegated rate selection is spread across a mode, a nullable selected delegate, and a rate that may or may not apply.

   Use discriminated unions with required payloads, for example:

   ```ts
   type LeverageChange =
     | { direction: 'up'; boldAmount: PositiveBold; feePolicy: FeePolicy }
     | { direction: 'down'; minBoldAmount: PositiveBold };

   type UnstakingStrategy =
     | { kind: 'withdraw-only' }
     | { kind: 'reset-and-withdraw' }
     | { kind: 'reallocate-and-withdraw'; allocations: AllocationSet };
   ```

   Represent rate policy as manual with a valid annual rate, or delegated with a branch-specific manager selection. Keep a delegated batch's observed rate for hints/preview within that selection; derive the on-chain zero-rate sentinel in the ABI adapter. Do not use the sentinel as the user-facing domain model.

   First step: split `UpdateLeverageRequest` into up/down variants and narrow executor signatures. Remove fallback defaults only once every producer provides the intended value. Compile-time negative cases should reject missing direction-specific values and mismatched strategy payloads. This is the best small initial refactor.

6. **R06: Represent governance allocations as coherent records.**

   Evidence: [allocation request arrays](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/types.ts:228), [VoteAllocation](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/types/index.ts:129), [UI conversion](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/components/governance/VotingPanel.svelte:177), and [flow argument construction](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/governance.ts:27).

   `initiatives`, `votes`, and `vetoes` are independent arrays with no structural length or association guarantee. A single initiative can carry both a vote and a veto. UI allocations also carry both a raw value and percentage; edits intentionally store `value: 0n` until submission, making those fields represent different stages of processing in the same type.

   Keep draft percentages and executable allocations as different types. Use validated integer basis points for drafts and one canonical allocation record containing normalized initiative address, direction, and positive LQTY amount. An opaque allocation-set constructor establishes uniqueness, total allocation bounds, and the chosen rounding rule. Encode the three ABI arrays together at the final adapter boundary. Model reset-only submission explicitly so an empty new allocation set remains valid.

   Reuse that representation for unstaking reallocation. Bribe claims can similarly be grouped by normalized initiative and converted into sorted, unique epoch entries before encoding; the current flow sorts entries but does not establish uniqueness at the request boundary.

   First step: replace the three request arrays with allocation records and migrate the voting panel and unstaking encoder. Validate duplicate/mixed-case addresses, fractional shares that round to zero, partial allocations, the 100% boundary, and reset-only operations. Preserve execution-time discovery of existing allocations and the current cutoff/initiative-status rules.

7. **R07: Derive contract selection and funding from a branch operation.**

   Evidence: [branch contract getter](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/web3/contracts.ts:68), [branch registry](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/web3/env.ts:114), [adjustment routing/approvals](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/adjustTrove.ts:35), and [leverage zapper selection](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/leverage.ts:27).

   The getter permits any branch ID with either zapper ABI. Some flows choose native behavior from `branchId === 0`, while others inspect the configurable symbol. ABI selection, native value, and approval target are decided separately, with duplicated symbol arrays and branch maps throughout the app. Correct combinations currently depend on the caller's knowledge of the operation.

   Establish one readonly deployment registry with explicit native-collateral/ERC20 branch variants. Derive symbols, route lookup, parameters, and supported operations from it. A branch operation adapter should construct the transaction target, ABI arguments, native funding, and token spending requirements together. Approval steps should consume those spending requirements rather than independently reconstructing their targets.

   Keep spender and transaction recipient distinct: staking deposits target Governance while the LQTY allowance belongs to the derived user proxy. Likewise, native collateral does not need an ERC20 approval. The invariant belongs to the operation-specific adapter, not a generic rule that approves the write target. Preserve concrete ABI types instead of casting a union to one zapper ABI.

   First step: migrate open/adjust/close routing into branch operation adapters, using the existing flow tests to validate native value, asset, spender, and entrypoint combinations. Prevent unsupported branch/operation pairs at the API boundary. Actual deployed addresses remain a trusted configuration input checked under R08.

8. **R08: Construct configuration and external data through parsers.**

   Evidence: [environment casts and parsing](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/web3/env.ts:62), [caller-selected GraphQL response type](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/graphql/client.ts:32), [delegate JSON cast](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/delegates.svelte.ts:47), and [stats transformation](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/liquityStats.svelte.ts:76).

   Environment strings are asserted to be addresses and symbols without validation. `parseInt` can produce invalid configuration values. REST JSON is assigned or cast to interfaces, and `graphQuery<T>` lets the caller assert a result independently of the query. `transformStats` starts with an empty object cast to a complete branch record, then fills only the branches present in the response; its type promises more than construction guarantees.

   Parse deployment configuration once into a validated object: supported chain ID, valid addresses/URLs, branch identity, and explicit enabled/disabled optional integrations. Enabled sBOLD should carry its contract directly, eliminating repeated boolean/address checks and the state where an enabled feature has no valid contract.

   Treat external JSON as `unknown` and decode the fields actually consumed. Convert amounts, IDs, addresses, and statuses into domain values at that boundary. Represent incomplete branch data as partial unless the parser establishes completeness. Couple GraphQL result and variable types to query documents using schema-derived types; runtime parsers still establish application-specific constraints such as supported branches and numeric ranges. Avoid merely moving existing `as` assertions into helpers.

   First step: validate configuration and delegate metadata, then migrate transaction-relevant GraphQL projections. Validate malformed addresses, invalid chain IDs, missing branches, unexpected statuses, and changed response shapes at the boundary. Type fixtures should catch a query projection that no longer supplies a consumed field.

9. **R09: Introduce a canonical trove reference and loaded-loan context.**

   Evidence: [FormattedTrove](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/graphql/types.ts:82), [LoanView](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/utils/loanView.ts:13), [loan lookup and context](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/loan/+layout.svelte:44), and [transaction trove identifiers](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/types.ts:60).

   Composite subgraph IDs and contract trove IDs are both strings. Branch IDs and symbols widen to `number`/`string` in formatted data and are later cast back. The loan context always exposes a `LoanView`, so the layout constructs a fake loan while no real trove exists. The template currently prevents children from mounting on that fallback; the opportunity is to remove the invalid context value and the repeated `hasTrove` checks, not to claim users currently see the placeholder.

   Decode a canonical `TroveRef` containing a supported branch and a parsed, bounded contract ID. Keep any composite subgraph identifier as a separately named/opaque value. Transaction builders should accept the reference as one value instead of independent branch and string-ID parameters. Preserve account ownership alongside the fetched position or in its resource key.

   Make loading, not-found, error, and loaded route states explicit. Only a loaded state can construct the context used by loan action components; derive display data from the same loaded domain position. Centralize parsing of both current and legacy URL forms into the canonical reference.

   First step: introduce the reference at GraphQL/route boundaries and migrate close/adjust requests. Validate malformed and out-of-range IDs, legacy URLs, same contract ID on different branches, absent loans, and direct navigation. Compile-time checks should reject passing a composite display ID to a contract operation.

10. **R10: Preserve unknown, partial, fallback, and stale data states.**

    Evidence: [earn position reads](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/positions.svelte.ts:76), [price fallback](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/prices.svelte.ts:47), [shutdown lookup](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/shutdown.svelte.ts:107), and [sBOLD error handling](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/sbold/index.ts:69).

    Failed multicall fields in earn positions become `0n`, including `initialDeposit`, which chooses a claim entrypoint. Price simulation, stored last-good-price fallback, and retained previous values all become the same bigint; the global timestamp can advance despite failures. Unknown shutdown status returns `false` by deliberate policy. sBOLD helpers return `null` for both disabled configuration and RPC failure, preventing the store's catch branch from receiving those failures.

    Construct observation types that retain value, source, observation time/block where available, and fresh/stale/error status. For partial multicalls, either produce a complete transaction-relevant snapshot or retain field-specific unknown states. A successfully read zero must remain distinct from a failed read. Keep optional integration availability separate from fetch success. Derive redundant booleans such as shutdown from validated underlying state.

    This changes what downstream code must handle, so migrate policy explicitly. Read-only views can display a retained value with its provenance; transaction preparation must apply a named eligibility/freshness policy. Preserve the existing fail-open shutdown behavior initially if desired, but represent it as a policy decision over `unknown`, not evidence that the branch is active. Do not label `lastGoodPrice` as a fresh oracle observation.

    First step: fix the representation of transaction-relevant earn fields and price provenance. Validate partial failures, zero values, fallback prices, stale refreshes, and disabled versus failed vault access. Some current tests explicitly require failed reads to become zero, including [initialDeposit fallback](/Users/andriytyurnikov/Code/MagosCryptos/heavy/tests/integration/positions-store.test.ts:414); update those expectations when the intended behavior changes.

11. **R11: Centralize keyed async ownership and guarded commits.**

    Evidence: [SequenceGuard](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/utils/sequenceGuard.ts:10), [price writes without ownership guards](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/prices.svelte.ts:41), [governance refresh](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/governance.svelte.ts:681), and [its mutating child fetch](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/stores/governance.svelte.ts:267).

    The shared sequence guard is helpful, but callers must remember to check it at every mutation. Several loaders have no guard. Governance's outer refresh checks happen after child methods have already assigned shared state, so they cannot protect all those assignments. A sequence guard also does not establish who owns the value currently displayed while a new account's data is loading. Early clear/disconnect paths can invalidate a pending fetch without resetting loading flags, leaving cleanup dependent on a now-stale `finally` block.

    Introduce a small keyed resource abstraction owning the request generation, loading/error state, and sole commit point. Loaders return data rather than mutating stores. Keys should include the relevant account, deployment, branch, and query parameters. Switching keys should expose the correct key's cached/loading state immediately, and an obsolete generation should have no API through which to commit.

    Propagate cancellation to fetches and polling where supported. [Safe polling](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/web3/safe.ts:76) currently has an endless loop without an external cancellation signal. Stopping observation must preserve the submitted identity under R01/R02 so it can be resumed safely.

    First step: migrate prices and one account-dependent store, then convert governance child loaders to return snapshots. Validate A→B→A wallet changes, out-of-order success and failure, disconnect during load, and nested refresh overlap. Preserve redemption's deliberate ability to accept a newer completed quote for unchanged inputs even if another refresh has started; one universal latest-started-request rule would introduce starvation on slow RPCs.

12. **R12: Build protocol actions from explicit position states.**

    Evidence: [earn claim routing in the UI](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/earn/[pool]/+page.svelte:203), [withdraw/reward flow builders](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/earnWithdraw.ts:25), [loan leverage eligibility](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/routes/loan/leverage/+page.svelte:94), and [zombie status projection](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/troveData.ts:69).

    The UI chooses between `earnClaim` and `earnClaimColl`, and separately forces reward claiming on a full withdrawal. Those guarantees are absent from the request types and exported flow builders. Loan eligibility similarly relies on combinations of the indexed status, `mightBeLeveraged`, `isZombie`, and batch-manager fields; projecting on-chain status into one boolean loses distinctions between active, closed, and nonexistent positions.

    Let callers express domain intents such as claim available rewards, withdraw a specified amount, exit the pool, adjust a position, or change its rate. A resolver should read the relevant current state and construct the compatible operation variant. For pools, preserve the distinction between recorded initial deposit and compounded withdrawable deposit. The reference [withdrawFromSP](/Users/andriytyurnikov/Code/MagosCryptos/heavy/submodules/bold/contracts/src/StabilityPool.sol:286) and [claimAllCollGains](/Users/andriytyurnikov/Code/MagosCryptos/heavy/submodules/bold/contracts/src/StabilityPool.sol:336) require opposite recorded-deposit states.

    For loans, decode the full on-chain status and represent rate mode and verified management capability separately from subgraph hints. Preparation can return either an eligible command or a specific reason it cannot proceed. Keep the final execution-time status read: [adjustTrove already does this](/Users/andriytyurnikov/Code/MagosCryptos/heavy/src/lib/transactions/flows/adjustTrove.ts:119), which is a stronger existing pattern than trusting a UI snapshot.

    First step: unify the pool claim API behind one intent resolver and model full exit explicitly. Validate compounded-zero/recorded-positive deposits, stashed collateral after exit, a deposit changing between preview and execution, active/zombie transitions, and rate changes on delegated versus manual positions. Structural variants guarantee a coherent prepared action; on-chain state changes still require contract enforcement and refresh/retry handling.

Recommended sequence: start with R05 for a small, demonstrable type-level improvement, then implement R01/R02 together around the reproduced lifecycle cases. Follow with R03/R04 for executable financial inputs and R10 for the quality of the data that validates them. Migrate the remaining boundaries and consumers incrementally through R07/R08/R09, R06, and R11/R12.

During migration, keep unsafe casts confined to audited parsing/adaptation boundaries and expose readonly values through narrow APIs. Consider `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` after the initial type changes: the current strict configuration still leaves many unchecked array/record lookups and optional-field combinations. These compiler options support the domain redesign; they do not replace it. Each migrated invariant should have a compile-time misuse case where applicable and a behavioral boundary test where runtime or async state is involved.
