# filter-tree-to-sql

Compiles a JSON filter tree (And/Or/Not, field-to-field comparisons, empty checks, relative dates) to one parameterized Postgres query, and evaluates the same tree in memory. A seeded fast-check test runs 500 random filters, up to 3 levels deep, through both (SQL on in-process Postgres, [PGlite](https://pglite.dev)) and asserts equal id sets. Another test parses each statement with [`@ashbyhq/libpg-query-native`](https://github.com/ashbyhq/libpg-query-node/blob/main/native/README.md) to check that user values arrive only as bind params.

The behaviour is my reading of Ashby's public docs, not their implementation: [field comparison](https://docs.ashbyhq.com/field-comparison-filters), [And/Or/Not](https://docs.ashbyhq.com/how-do-i-enable-advanced-filters), [Yes/No empty states](https://docs.ashbyhq.com/candidate-search), ["Last week" vs "In the last 1 week"](https://docs.ashbyhq.com/custom-reports).

## Run

Node 22+; no Docker or credentials.

```
npm install && npm test   # prints the seed; set FC_SEED / FC_RUNS to change it
npm run example           # SQL, params, and Postgres vs evaluator row counts
npm run naive             # naive vs fixed SQL for the bugs below
```

Data is seeded, simulated sample data (`src/sample-db.ts`).

## What the differential test caught

Shrunk counterexamples that failed an earlier, naive compiler (`npm run naive` reruns both):

1. `{"not":{"and":[{"field":"years_experience","op":"eq","compareTo":"years_experience"}]}}` dropped 22 candidates: an empty side makes `=` NULL, and `NOT NULL` is NULL.
   - naive: `NOT ((t0.years_experience = t0.years_experience))`
   - fixed: `((t0.years_experience = t0.years_experience)) IS NOT TRUE`
2. `{"field":"name","op":"contains","value":"\\a"}` matched 64 of 80 candidates (expected 0); LIKE treats `\` as an escape.
   - naive: `t0.name ILIKE '%' || $1::text || '%'`
   - fixed: `strpos(lower(t0.name), lower($1::text)) > 0`

## Rough edges

- Only to-one relations are generated; to-many (next: `EXISTS` subqueries) is out of scope.
- Random rows rarely hit the one wrong hour a DST bug creates, so DST has a hand-written test.
- The native parser needs linux (glibc 2.38+) or darwin-arm64; elsewhere the test falls back to upstream `libpg-query` (WASM) and says so.
- PGlite checks correctness, not speed.
