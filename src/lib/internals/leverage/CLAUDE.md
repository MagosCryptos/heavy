# Leverage Utilities

Leverage/multiply position calculations are in `internals/protocol/rules.ts`, reached through `models/loan/leverage.ts`; the swap quotes in `internals/leverage/quotes.ts`, and a quote that carries the inputs it was taken for (the form's current one only while they still match the screen) is `models/loan/matchedQuote.svelte.ts`.
