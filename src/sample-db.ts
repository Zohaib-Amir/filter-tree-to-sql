// Seeded sample data (simulated records, not real ones) and an in-process Postgres (PGlite) to run it on.

import { PGlite } from '@electric-sql/pglite';
import type { Compiled } from './compile.js';
import type { Dataset, Row } from './evaluate.js';
import { records, type FieldType, type RecordType } from './schema.js';

const SQL_TYPE: Record<FieldType, string> = { text: 'text', number: 'integer', yesno: 'boolean', user: 'text', datetime: 'timestamptz' };
const DAY = 86_400_000;

export const USERS = ['u1', 'u2', 'u3', 'u4'];
export const TIME_ZONES = ['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata'];
/** Mon 2026-02-23 to Mon 2026-04-06 (UTC). Covers the US (03-08) and EU (03-29) DST switches. */
export const WINDOW: [number, number] = [Date.UTC(2026, 1, 23), Date.UTC(2026, 3, 6)];

/** mulberry32: a tiny deterministic PRNG, so every machine builds the same sample data. */
function prng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Builds the simulated sample dataset. About a quarter of every optional field is left empty. */
export function sampleData(seed = 1): Dataset {
  const r = prng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const maybe = <T>(v: T): T | null => (r() < 0.25 ? null : v);
  const id = (prefix: string, i: number) => `${prefix}${String(i + 1).padStart(3, '0')}`;
  // Most timestamps sit within 90 minutes of a local midnight in one of TIME_ZONES,
  // where day and week boundaries are easy to get wrong.
  const when = () => {
    const day = WINDOW[0] + Math.floor((r() * (WINDOW[1] - WINDOW[0])) / DAY) * DAY;
    const minute = r() < 0.2 ? Math.floor(r() * 1440) : pick([0, -60, -120, 300, 240, -330]) + Math.floor(r() * 181) - 90;
    return new Date(day + minute * 60_000);
  };

  const job: Row[] = Array.from({ length: 12 }, (_, i) => {
    const recruiter = maybe(pick(USERS));
    return {
      id: id('j', i), title: pick(['Backend Engineer', 'Product Designer', 'Data Analyst', 'Engineering Manager']),
      level: maybe(1 + Math.floor(r() * 6)), is_remote: maybe(r() < 0.5), recruiter_id: recruiter,
      hiring_manager_id: r() < 0.3 ? recruiter : maybe(pick(USERS)), opened_at: maybe(when()),
    };
  });
  const candidate: Row[] = Array.from({ length: 80 }, (_, i) => ({
    id: id('c', i), name: `${pick(['Ada', 'Grace', 'Linus', 'Margaret', 'Ken', 'Barbara'])} ${pick(['A.', 'B.', 'C.'])}`,
    source: maybe(pick(['Referral', 'Employee Referral', 'LinkedIn', 'Agency', 'Career Fair', 'Inbound'])),
    has_resume_uploaded: maybe(r() < 0.5), years_experience: maybe(Math.floor(r() * 16)),
    follow_up_assignee_id: maybe(pick(USERS)), created_at: maybe(when()),
  }));
  const application: Row[] = Array.from({ length: 160 }, (_, i) => ({
    id: id('a', i), candidate_id: pick(candidate).id, job_id: pick(job).id,
    stage: maybe(pick(['Application Review', 'Phone Screen', 'Onsite', 'Offer', 'Hired'])),
    recruiter_id: maybe(pick(USERS)), credited_to_id: maybe(pick(USERS)), started_at: maybe(when()),
  }));
  return { candidate, job, application };
}

/** CREATE TABLE statements derived from the field registry. */
export function ddl(): string {
  return Object.values(records).map((rec) => {
    const cols = [
      'id text PRIMARY KEY',
      ...Object.values(rec.fields).map((f) => `${f.column} ${SQL_TYPE[f.type]}`),
      ...Object.values(rec.relations).map((rel) => `${rel.foreignKey} text`),
    ];
    return `CREATE TABLE ${rec.table} (${cols.join(', ')});`;
  }).join('\n');
}

/** A fresh in-process Postgres holding `data`. */
export async function loadDatabase(data: Dataset): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(ddl());
  for (const rt of Object.keys(records) as RecordType[]) {
    for (const row of data[rt] ?? []) {
      const cols = Object.keys(row);
      const values = cols.map((_, i) => `$${i + 1}`).join(', ');
      await db.query(`INSERT INTO ${records[rt].table} (${cols.join(', ')}) VALUES (${values})`, cols.map((c) => row[c]));
    }
  }
  return db;
}

/** Runs a compiled filter and returns the sorted ids. */
export async function queryIds(db: PGlite, { sql, params }: Compiled): Promise<string[]> {
  const res = await db.query<{ id: string }>(sql, params);
  return res.rows.map((row) => row.id).sort();
}
