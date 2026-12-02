// A query of the subgraph, as every one is written: by `subgraphQuery`, which
// has it name the block its answer must not be from before.
//
// A subgraph's indexers follow the chain a moment behind it, and the gateway
// sends a query to any of them: one read right after a transaction of the
// app's was mined could be answered from the block before, and what it
// brought was shown as the state after. The Graph refuses a query that names
// a block the indexer has not reached (`block: { number_gte }`), and its
// gateway sends such a query to an indexer that has. Named on `_meta` alone
// it holds for the whole query (asked of the gateway 2026-12-02: the refusal
// is "bad indexers: {…: Unavailable(missing block: N, latest: M)}"), so the
// selection of a query stays as it would be written without it.

declare const floored: unique symbol;

/** A query that names its floor: made by `subgraphQuery`, and by nothing else */
export type SubgraphQuery = string & { readonly [floored]: true };

/**
 * The query `name`, of `selection`, with the variables it declares
 * (`'$borrower: String!'`, or `''` for none):
 *
 *     subgraphQuery('InterestBatches', '$ids: [ID!]!', `interestBatches(where: { id_in: $ids }) { id }`)
 *
 * It declares `$floor` beside them, which `graphQuery` supplies: no reader
 * passes it, and no query can be sent without it.
 */
export function subgraphQuery(name: string, variables: string, selection: string): SubgraphQuery {
	const declared = [...(variables ? [variables] : []), '$floor: Int!'].join(', ');
	return `query ${name}(${declared}) {
	_meta(block: { number_gte: $floor }) {
		block {
			number
		}
	}
${selection}
}` as SubgraphQuery;
}
