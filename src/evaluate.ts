// Plain in-memory evaluator: the reference the SQL compiler is tested against.
// Two-valued logic throughout: an empty value fails every comparison, and NOT is set complement.

import { relativeRange } from './dates.js';
import { checkCondition, records, type Condition, type Context, type Filter, type RecordType, type ResolvedField } from './schema.js';

export type Row = { id: string } & Record<string, unknown>;
export type Dataset = Record<RecordType, Row[]>;

/** Sorted ids of `rt` rows in `data` that match `filter`. */
export function evaluate(rt: RecordType, filter: Filter, data: Dataset, ctx: Context): string[] {
  const index = new Map((Object.keys(data) as RecordType[]).map((t) => [t, new Map(data[t].map((r) => [r.id, r]))]));

  const get = (row: Row, f: ResolvedField): unknown => {
    let target: Row | undefined = row;
    if (f.relation) {
      const rel = records[rt].relations[f.relation];
      target = index.get(rel.target)!.get(row[rel.foreignKey] as string);
    }
    return target?.[f.field.column] ?? null;
  };

  const condition = (row: Row, c: Condition): boolean => {
    const { left, right } = checkCondition(rt, c);
    const a = get(row, left);
    if (c.op === 'is_empty') return a === null;
    if (c.op === 'is_not_empty') return a !== null;
    if (a === null) return false;
    if (c.op === 'this_week' || c.op === 'last_week' || c.op === 'in_last') {
      const [start, end] = relativeRange(c, ctx.now, ctx.timeZone);
      const t = (a as Date).getTime();
      return t >= start && t < end;
    }
    const b = right ? get(row, right) : (c as { value: unknown }).value;
    if (b === null) return false;
    const key = (v: unknown) => (v instanceof Date ? v.getTime() : left.field.type === 'datetime' ? Date.parse(v as string) : v);
    const [x, y] = [key(a), key(b)] as [number, number];
    switch (c.op) {
      case 'eq': return x === y;
      case 'gt': return x > y;
      case 'lt': return x < y;
      case 'contains': return String(x).toLowerCase().includes(String(y).toLowerCase());
      case 'starts_with': return String(x).toLowerCase().startsWith(String(y).toLowerCase());
    }
  };

  const test = (row: Row, f: Filter): boolean => {
    if ('and' in f) return f.and.every((g) => test(row, g));
    if ('or' in f) return f.or.some((g) => test(row, g));
    if ('not' in f) return !test(row, f.not);
    return condition(row, f);
  };

  return data[rt].filter((row) => test(row, filter)).map((row) => row.id).sort();
}
