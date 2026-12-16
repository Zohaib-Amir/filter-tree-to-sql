// Hand-written cases for the documented behaviour, each checked in SQL and in the evaluator.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { PGlite } from '@electric-sql/pglite';
import { compile } from '../src/compile.js';
import { evaluate, type Dataset } from '../src/evaluate.js';
import { loadDatabase, queryIds } from '../src/sample-db.js';
import type { Context, Filter, RecordType } from '../src/schema.js';

const at = (iso: string) => new Date(iso);
const data: Dataset = {
  job: [
    { id: 'j1', recruiter_id: 'u1', hiring_manager_id: 'u1' },
    { id: 'j2', recruiter_id: 'u1', hiring_manager_id: 'u2' },
    { id: 'j3', recruiter_id: null, hiring_manager_id: 'u1' },
    { id: 'j4', recruiter_id: null, hiring_manager_id: null },
  ],
  candidate: [
    { id: 'c1', has_resume_uploaded: true, source: 'Employee Referral' },
    { id: 'c2', has_resume_uploaded: false, source: 'LinkedIn' },
    { id: 'c3', has_resume_uploaded: null, source: null },
  ],
  // Europe/Berlin is UTC+1 in early March 2026.
  application: [
    { id: 'a1', started_at: at('2026-03-02T08:00:00Z') }, // Mon 03-02 09:00 Berlin
    { id: 'a2', started_at: at('2026-03-08T11:00:00Z') }, // Sun 03-08 12:00 Berlin
    { id: 'a3', started_at: at('2026-03-08T23:10:00Z') }, // Mon 03-09 00:10 Berlin
    { id: 'a4', started_at: at('2026-03-01T22:59:00Z') }, // Sun 03-01 23:59 Berlin
  ],
};
const sunday = at('2026-03-08T22:30:00Z'); // Sun 23:30 in Berlin
const monday = at('2026-03-08T23:30:00Z'); // Mon 00:30 in Berlin, still Sunday in UTC
const berlin = (now: Date): Context => ({ now, timeZone: 'Europe/Berlin' });

let db: PGlite;
before(async () => { db = await loadDatabase(data); });
after(async () => { await db.close(); });

async function check(rt: RecordType, filter: Filter, expected: string[], ctx = berlin(monday)) {
  assert.deepEqual(await queryIds(db, compile(rt, filter, ctx)), expected, 'SQL');
  assert.deepEqual(evaluate(rt, filter, data, ctx), expected, 'evaluator');
}

const recruiterIsHm: Filter = { field: 'recruiter', op: 'eq', compareTo: 'hiring_manager' };

test('field comparison: an empty side never equals anything', () => check('job', recruiterIsHm, ['j1']));
test('NOT (field comparison) keeps rows where either side is empty', () =>
  check('job', { not: recruiterIsHm }, ['j2', 'j3', 'j4']));

test('Yes/No: is not empty returns Yes and No rows', () =>
  check('candidate', { field: 'has_resume_uploaded', op: 'is_not_empty' }, ['c1', 'c2']));
test('Yes/No: is empty returns only rows with no stored value', () =>
  check('candidate', { field: 'has_resume_uploaded', op: 'is_empty' }, ['c3']));
test('Yes/No: NOT (is Yes) returns No and empty rows', () =>
  check('candidate', { not: { field: 'has_resume_uploaded', op: 'eq', value: true } }, ['c2', 'c3']));

test('contains is case-insensitive and NOT contains keeps empty values', async () => {
  await check('candidate', { field: 'source', op: 'contains', value: 'referral' }, ['c1']);
  await check('candidate', { not: { field: 'source', op: 'contains', value: 'referral' } }, ['c2', 'c3']);
});
test('contains treats % and _ as plain characters', async () => {
  await check('candidate', { field: 'source', op: 'contains', value: '%' }, []);
  await check('candidate', { field: 'source', op: 'starts_with', value: 'Linked_n' }, []);
});

test('week boundary: Sunday 23:30 vs Monday 00:30 (Europe/Berlin)', async () => {
  const lastWeek: Filter = { field: 'started_at', op: 'last_week' };
  const inLastWeek: Filter = { field: 'started_at', op: 'in_last', amount: 1, unit: 'week' };
  // Sunday night: "last week" is Mon 02-23..Sun 03-01; "in the last 1 week" is the 7 days before today.
  await check('application', lastWeek, ['a4'], berlin(sunday));
  await check('application', inLastWeek, ['a1', 'a4'], berlin(sunday));
  // An hour later it is Monday: both ranges now cover Mon 03-02..Sun 03-08.
  await check('application', lastWeek, ['a1', 'a2'], berlin(monday));
  await check('application', inLastWeek, ['a1', 'a2'], berlin(monday));
  await check('application', { ...inLastWeek, includeToday: true }, ['a1', 'a2', 'a3'], berlin(monday));
  await check('application', { field: 'started_at', op: 'this_week' }, ['a3'], berlin(monday));
});

test('the same instant in UTC is still Sunday, so "last week" is the week before', () =>
  check('application', { field: 'started_at', op: 'last_week' }, ['a4'], { now: monday, timeZone: 'UTC' }));

test('"last week" spanning a DST switch still starts at local Monday 00:00 (America/New_York)', async () => {
  // US clocks moved forward on Sun 2026-03-08, so that week is 167 hours long.
  const dst: Dataset = { candidate: [], job: [], application: [
    { id: 'd1', started_at: at('2026-03-02T04:30:00Z') }, // Sun 03-01 23:30 EST
    { id: 'd2', started_at: at('2026-03-02T05:30:00Z') }, // Mon 03-02 00:30 EST
    { id: 'd3', started_at: at('2026-03-09T03:30:00Z') }, // Sun 03-08 23:30 EDT
  ] };
  const ctx = { now: at('2026-03-09T16:00:00Z'), timeZone: 'America/New_York' };
  const filter: Filter = { field: 'started_at', op: 'last_week' };
  const dstDb = await loadDatabase(dst);
  try {
    assert.deepEqual(await queryIds(dstDb, compile('application', filter, ctx)), ['d2', 'd3'], 'SQL');
    assert.deepEqual(evaluate('application', filter, dst, ctx), ['d2', 'd3'], 'evaluator');
  } finally {
    await dstDb.close();
  }
});
