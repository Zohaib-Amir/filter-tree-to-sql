// Runs the naive SQL an earlier compiler emitted for two counterexamples the differential test
// found, next to the current compiled SQL, on the seeded sample data. The evaluator is the reference.

import { compile } from '../src/compile.js';
import { evaluate } from '../src/evaluate.js';
import { loadDatabase, queryIds, sampleData } from '../src/sample-db.js';
import type { Context, Filter } from '../src/schema.js';

const ctx: Context = { now: new Date('2026-03-09T12:00:00Z'), timeZone: 'UTC' }; // these filters do not use it

const cases: { filter: Filter; naive: string; params: unknown[] }[] = [
  {
    filter: { not: { and: [{ field: 'years_experience', op: 'eq', compareTo: 'years_experience' }] } },
    naive: 'NOT ((t0.years_experience = t0.years_experience))', params: [],
  },
  {
    filter: { field: 'name', op: 'contains', value: '\\a' },
    naive: "t0.name ILIKE '%' || $1::text || '%'", params: ['\\a'],
  },
];

const data = sampleData();
const db = await loadDatabase(data);
const total = data.candidate.length;
console.log(`Seeded sample data (simulated): ${total} candidates.\n`);
for (const { filter, naive, params } of cases) {
  const expected = evaluate('candidate', filter, data, ctx);
  const describe = (ids: string[]) => {
    const missing = expected.filter((id) => !ids.includes(id)).length;
    const extra = ids.filter((id) => !expected.includes(id)).length;
    return `${ids.length} of ${total} candidates`
      + (missing || extra ? ` (${missing} dropped, ${extra} extra vs evaluator)` : ' (same ids as evaluator)');
  };
  const fixed = compile('candidate', filter, ctx);
  const before = await queryIds(db, { sql: `SELECT t0.id FROM candidate t0 WHERE ${naive} ORDER BY t0.id`, params });
  console.log(`filter:    ${JSON.stringify(filter)}`);
  console.log(`evaluator: ${expected.length} of ${total} candidates`);
  console.log(`naive:     ${naive} -> ${describe(before)}`);
  console.log(`fixed:     ${fixed.sql} -> ${describe(await queryIds(db, fixed))}\n`);
}
await db.close();
