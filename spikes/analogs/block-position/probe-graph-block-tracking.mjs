// @graphprotocol/client-block-tracking 2.0.6: what it adds to a query and what it
// does with the block number that comes back. The transform is driven directly
// with a schema of a subgraph's shape; no network, no gateway.
import { buildSchema, parse, print } from 'graphql';
import BlockTrackingTransform from '@graphprotocol/client-block-tracking';

console.log('PROBE graph-block-tracking');

const schema = buildSchema(/* GraphQL */ `
	input Block_height {
		hash: String
		number: Int
		number_gte: Int
	}
	type _Block_ {
		hash: String
		number: Int!
	}
	type _Meta_ {
		block: _Block_!
		hasIndexingErrors: Boolean!
	}
	type Trove {
		id: ID!
		debt: String!
	}
	type Query {
		troves(first: Int, block: Block_height): [Trove!]!
		trove(id: ID!, block: Block_height): Trove
		_meta(block: Block_height): _Meta_
	}
`);

const transform = new BlockTrackingTransform();
const subschema = { schema }; // the identity the minimum block is remembered under
const context = { subschema, subschemaConfig: subschema, transformedSchema: schema };
transform.transformSchema(schema, subschema);

const send = (label, query) => {
	const request = transform.transformRequest({ document: parse(query), context: {} }, context);
	console.log(`${label} sent:`, print(request.document).replace(/\s+/g, ' '));
};
const receive = (label, number) => {
	transform.transformResult({ data: { troves: [], _meta: { block: { number } } } }, context);
	console.log(`${label} the answer says _meta.block.number = ${number}`);
};

send('A first query', '{ troves(first: 5) { id debt } }');
receive('A', 100);
send('B next query', '{ troves(first: 5) { id debt } }');
receive('B', 97); // an indexer that is behind answers
send('C query after an answer from block 97', '{ trove(id: "1") { debt } }');
receive('C', 104);
send('D query after an answer from block 104', '{ troves(first: 5) { id } }');
send('E a query that names a block itself', '{ troves(first: 5, block: { number: 90 }) { id } }');
