// Prints the compiled SQL and params for filters modelled on examples in the Ashby docs,
// then runs each on the seeded sample data in PGlite and in the evaluator.

import { compile } from '../src/compile.js';
import { evaluate } from '../src/evaluate.js';
import { loadDatabase, queryIds, sampleData } from '../src/sample-db.js';
import type { Context, Filter, RecordType } from '../src/schema.js';

const sunday: Context = { now: new Date('2026-03-08T22:30:00Z'), timeZone: 'Europe/Berlin' }; // Sun 23:30 local
const monday: Context = { now: new Date('2026-03-08T23:30:00Z'), timeZone: 'Europe/Berlin' }; // Mon 00:30 local

const examples: { title: string; rt: RecordType; filter: Filter; ctxs?: Context[] }[] = [
  { title: 'Recruiter = Hiring Manager', rt: 'job', filter: { field: 'recruiter', op: 'eq', compareTo: 'hiring_manager' } },
  { title: 'NOT (Recruiter = Hiring Manager)', rt: 'job', filter: { not: { field: 'recruiter', op: 'eq', compareTo: 'hiring_manager' } } },
  { title: 'Has Resume Uploaded is empty/unassigned', rt: 'candidate', filter: { field: 'has_resume_uploaded', op: 'is_empty' } },
  { title: 'Has Resume Uploaded is NOT empty/unassigned', rt: 'candidate', filter: { field: 'has_resume_uploaded', op: 'is_not_empty' } },
  { title: 'Started At: Last week', rt: 'application', filter: { field: 'started_at', op: 'last_week' }, ctxs: [sunday, monday] },
  {
    title: 'Started At: In the last 1 week', rt: 'application', ctxs: [sunday, monday],
    filter: { field: 'started_at', op: 'in_last', amount: 1, unit: 'week' },
  },
  { title: "NOT (Source contains 'referral')", rt: 'candidate', filter: { not: { field: 'source', op: 'contains', value: 'referral' } } },
];

const data = sampleData();
const db = await loadDatabase(data);
console.log('Seeded sample data (simulated). Time zone Europe/Berlin; now = Mon 00:30 unless two params lines are shown.\n');
for (const { title, rt, filter, ctxs = [monday] } of examples) {
  console.log(`-- ${title}`);
  console.log(`filter: ${JSON.stringify(filter)}`);
  console.log(`sql:    ${compile(rt, filter, ctxs[0]).sql}`);
  for (const ctx of ctxs) {
    const compiled = compile(rt, filter, ctx);
    const sql = await queryIds(db, compiled);
    const agrees = sql.join() === evaluate(rt, filter, data, ctx).join();
    console.log(`params: ${JSON.stringify(compiled.params)} -> ${sql.length} of ${data[rt].length} rows`
      + ` (evaluator ${agrees ? 'returns the same ids' : 'DISAGREES'})`);
  }
  console.log();
}
await db.close();
