// Differential test: random filters go through both the SQL compiler (run on PGlite) and the
// in-memory evaluator; both must return the same ids.

import fc from 'fast-check';
import { test } from 'node:test';
import { compile } from '../src/compile.js';
import { evaluate } from '../src/evaluate.js';
import { loadDatabase, queryIds, sampleData } from '../src/sample-db.js';
import { caseArb } from './arbitraries.js';

const SEED = Number(process.env.FC_SEED ?? 20260308);
const RUNS = Number(process.env.FC_RUNS ?? 500);

test(`SQL and evaluator agree on ${RUNS} random filters`, async () => {
  console.log(`# fast-check seed=${SEED} runs=${RUNS} (override with FC_SEED / FC_RUNS)`);
  const data = sampleData();
  const db = await loadDatabase(data);
  let partial = 0;
  try {
    await fc.assert(
      fc.asyncProperty(caseArb, async ({ rt, filter, now, timeZone }) => {
        const ctx = { now, timeZone };
        const compiled = compile(rt, filter, ctx);
        const sql = await queryIds(db, compiled);
        const mem = evaluate(rt, filter, data, ctx);
        if (mem.length > 0 && mem.length < data[rt].length) partial++;
        const onlySql = sql.filter((id) => !mem.includes(id));
        const onlyMem = mem.filter((id) => !sql.includes(id));
        if (onlySql.length || onlyMem.length) {
          throw new Error(`results differ\n  sql: ${compiled.sql}\n  params: ${JSON.stringify(compiled.params)}\n`
            + `  only in SQL: ${onlySql.join(', ') || '-'}\n  only in evaluator: ${onlyMem.join(', ') || '-'}`);
        }
      }),
      { seed: SEED, numRuns: RUNS, includeErrorInReport: true },
    );
  } finally {
    await db.close();
  }
  console.log(`# ${partial} of ${RUNS} filters matched some but not all rows`);
});
