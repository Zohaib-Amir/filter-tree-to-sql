// fast-check generators for random filter trees over the sample registry.
// Only to-one relation paths (application -> candidate, application -> job) are generated.

import fc from 'fast-check';
import { TIME_ZONES, USERS, WINDOW } from '../src/sample-db.js';
import { OPERATORS, records, type Condition, type FieldType, type Filter, type RecordType } from '../src/schema.js';

/** Every field path reachable from a record type: its own fields plus one to-one hop. */
export function fieldPaths(rt: RecordType): { path: string; type: FieldType }[] {
  const rec = records[rt];
  return [
    ...Object.entries(rec.fields).map(([name, f]) => ({ path: name, type: f.type })),
    ...Object.entries(rec.relations).flatMap(([rel, r]) =>
      Object.entries(records[r.target].fields).map(([name, f]) => ({ path: `${rel}.${name}`, type: f.type }))),
  ];
}

// Text values mix sample-data fragments with characters that mean something to LIKE, quoting or escaping.
const text = fc.oneof(
  fc.constantFrom('Referral', 'referral', 'ref', 'Engineer', 'Onsite', 'Ada', 'in'),
  fc.string({ unit: fc.constantFrom('a', 'e', 'r', 'R', 'f', ' ', '%', '_', '\\', "'"), maxLength: 4 }),
);
// A week either side of the sample window, so "last week" and "this week" can fall partly outside it.
const instant = fc.integer({ min: (WINDOW[0] - 7 * 86_400_000) / 60_000, max: (WINDOW[1] + 7 * 86_400_000) / 60_000 })
  .map((minute) => new Date(minute * 60_000));
const VALUES: Record<FieldType, fc.Arbitrary<string | number | boolean>> = {
  text,
  number: fc.integer({ min: -1, max: 16 }),
  yesno: fc.boolean(),
  user: fc.constantFrom(...USERS, 'u9'),
  datetime: instant.map((d) => d.toISOString()),
};

export function conditionArb(rt: RecordType): fc.Arbitrary<Condition> {
  const paths = fieldPaths(rt);
  return fc.constantFrom(...paths).chain(({ path, type }) => {
    const valueOps = OPERATORS[type].filter((op) => ['eq', 'gt', 'lt', 'contains', 'starts_with'].includes(op));
    const compareOps = valueOps.filter((op) => ['eq', 'gt', 'lt'].includes(op));
    const sameType = paths.filter((p) => p.type === type).map((p) => p.path);
    const options: fc.WeightedArbitrary<Condition>[] = [
      { weight: 1, arbitrary: fc.constantFrom('is_empty', 'is_not_empty').map((op) => ({ field: path, op }) as Condition) },
      { weight: 2, arbitrary: fc.record({ op: fc.constantFrom(...valueOps), value: VALUES[type] }).map((c) => ({ field: path, ...c }) as Condition) },
      { weight: 2, arbitrary: fc.record({ op: fc.constantFrom(...compareOps), compareTo: fc.constantFrom(...sameType) })
        .map((c) => ({ field: path, ...c }) as Condition) },
    ];
    if (type === 'datetime') {
      // Relative ranges get extra weight: their edges depend on `now`, the time zone and DST.
      options.push(
        { weight: 3, arbitrary: fc.constantFrom('this_week', 'last_week').map((op) => ({ field: path, op }) as Condition) },
        { weight: 3, arbitrary: fc.record({ amount: fc.integer({ min: 0, max: 3 }), unit: fc.constantFrom('day', 'week'), includeToday: fc.boolean() })
          .map((c) => ({ field: path, op: 'in_last', ...c }) as Condition) },
      );
    }
    return fc.oneof(...options);
  });
}

/** Filter trees with up to `depth` levels of And/Or/Not above the conditions. */
export function filterArb(rt: RecordType, depth: number): fc.Arbitrary<Filter> {
  const leaf = conditionArb(rt);
  if (depth === 0) return leaf;
  const child = filterArb(rt, depth - 1);
  return fc.oneof(
    leaf,
    fc.array(child, { maxLength: 3 }).map((and) => ({ and })),
    fc.array(child, { maxLength: 3 }).map((or) => ({ or })),
    child.map((not) => ({ not })),
  );
}

/** A record type, a filter of depth <= 3, and the injected `now` and time zone. */
export const caseArb = fc.constantFrom<RecordType>('candidate', 'job', 'application').chain((rt) =>
  fc.record({ rt: fc.constant(rt), filter: filterArb(rt, 3), now: instant, timeZone: fc.constantFrom(...TIME_ZONES) }));
