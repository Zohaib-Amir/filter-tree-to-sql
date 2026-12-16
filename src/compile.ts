// Compiles a filter tree to one parameterized Postgres SELECT returning matching ids.
// Every user-supplied value (and `now`, and the time zone) is a bind param; identifiers come
// only from the registry.

import { checkCondition, records, type Condition, type Context, type FieldType, type Filter, type RecordType, type ResolvedField } from './schema.js';

export interface Compiled { sql: string; params: unknown[] }

const CAST: Record<FieldType, string> = { text: 'text', number: 'int', yesno: 'boolean', user: 'text', datetime: 'timestamptz' };

export function compile(rt: RecordType, filter: Filter, ctx: Context): Compiled {
  const root = records[rt];
  const params: unknown[] = [];
  const joins = new Map<string, string>(); // relation name -> table alias
  const param = (value: unknown, cast: string) => `$${params.push(value)}::${cast}`;

  const column = (f: ResolvedField) => {
    if (!f.relation) return `t0.${f.field.column}`;
    let alias = joins.get(f.relation);
    if (!alias) joins.set(f.relation, (alias = `t${joins.size + 1}`));
    return `${alias}.${f.field.column}`;
  };

  // `now` in the filter's time zone as a local timestamp; day/week arithmetic happens on local
  // wall-clock time and converts back to an instant only at the range edges.
  let zone: string | undefined;
  let local: string | undefined;
  const tz = () => (zone ??= param(ctx.timeZone, 'text'));
  const trunc = (unit: 'day' | 'week') =>
    `date_trunc('${unit}', ${(local ??= `(${param(ctx.now.toISOString(), 'timestamptz')} AT TIME ZONE ${tz()})`)})`;
  const within = (col: string, from: string, to: string) =>
    `(${col} >= (${from}) AT TIME ZONE ${tz()} AND ${col} < (${to}) AT TIME ZONE ${tz()})`;

  const condition = (c: Condition): string => {
    const { left, right } = checkCondition(rt, c);
    const col = column(left);
    switch (c.op) {
      case 'is_empty': return `${col} IS NULL`;
      case 'is_not_empty': return `${col} IS NOT NULL`;
      case 'this_week': return within(col, trunc('week'), `${trunc('week')} + make_interval(days => 7)`);
      case 'last_week': return within(col, `${trunc('week')} - make_interval(days => 7)`, trunc('week'));
      case 'in_last': {
        const from = `${trunc('day')} - make_interval(${c.unit === 'week' ? 'weeks' : 'days'} => ${param(c.amount, 'int')})`;
        return within(col, from, c.includeToday ? `${trunc('day')} + make_interval(days => 1)` : trunc('day'));
      }
    }
    const rhs = right ? column(right) : param((c as { value: unknown }).value, CAST[left.field.type]);
    switch (c.op) {
      case 'eq': return `${col} = ${rhs}`;
      case 'gt': return `${col} > ${rhs}`;
      case 'lt': return `${col} < ${rhs}`;
      // Not LIKE: user text would be read as a pattern, with %, _ and \ as wildcards and escapes.
      case 'contains': return `strpos(lower(${col}), lower(${rhs})) > 0`;
      case 'starts_with': return `starts_with(lower(${col}), lower(${rhs}))`;
    }
  };

  const node = (f: Filter): string => {
    if ('and' in f) return f.and.length ? `(${f.and.map(node).join(' AND ')})` : 'TRUE';
    if ('or' in f) return f.or.length ? `(${f.or.map(node).join(' OR ')})` : 'FALSE';
    // A comparison with an empty side is NULL in SQL, and NOT NULL is NULL, so plain NOT would drop
    // those rows. IS NOT TRUE makes NOT the complement of the inner filter, as in the evaluator.
    if ('not' in f) return `(${node(f.not)}) IS NOT TRUE`;
    return condition(f);
  };

  const where = node(filter);
  const joinSql = [...joins].map(([name, alias]) => {
    const rel = root.relations[name];
    return ` LEFT JOIN ${records[rel.target].table} ${alias} ON ${alias}.id = t0.${rel.foreignKey}`;
  });
  return { sql: `SELECT t0.id FROM ${root.table} t0${joinSql.join('')} WHERE ${where} ORDER BY t0.id`, params };
}
