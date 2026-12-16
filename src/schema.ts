// Field registry for three sample record types, and the JSON filter tree that refers to it.

export type FieldType = 'text' | 'number' | 'yesno' | 'user' | 'datetime';
export type RecordType = 'candidate' | 'job' | 'application';

export interface FieldDef { label: string; type: FieldType; column: string }
export interface RelationDef { target: RecordType; foreignKey: string }
export interface RecordDef { table: string; fields: Record<string, FieldDef>; relations: Record<string, RelationDef> }

export const records: Record<RecordType, RecordDef> = {
  candidate: {
    table: 'candidate',
    fields: {
      name: { label: 'Name', type: 'text', column: 'name' },
      source: { label: 'Source', type: 'text', column: 'source' },
      has_resume_uploaded: { label: 'Has Resume Uploaded', type: 'yesno', column: 'has_resume_uploaded' },
      years_experience: { label: 'Years of Experience', type: 'number', column: 'years_experience' },
      follow_up_assignee: { label: 'Follow Up Assignee', type: 'user', column: 'follow_up_assignee_id' },
      created_at: { label: 'Created At', type: 'datetime', column: 'created_at' },
    },
    relations: {},
  },
  job: {
    table: 'job',
    fields: {
      title: { label: 'Title', type: 'text', column: 'title' },
      level: { label: 'Level', type: 'number', column: 'level' },
      is_remote: { label: 'Is Remote', type: 'yesno', column: 'is_remote' },
      recruiter: { label: 'Recruiter', type: 'user', column: 'recruiter_id' },
      hiring_manager: { label: 'Hiring Manager', type: 'user', column: 'hiring_manager_id' },
      opened_at: { label: 'Opened At', type: 'datetime', column: 'opened_at' },
    },
    relations: {},
  },
  application: {
    table: 'application',
    fields: {
      stage: { label: 'Current Stage', type: 'text', column: 'stage' },
      recruiter: { label: 'Recruiter', type: 'user', column: 'recruiter_id' },
      credited_to: { label: 'Credited To', type: 'user', column: 'credited_to_id' },
      started_at: { label: 'Started At', type: 'datetime', column: 'started_at' },
    },
    relations: {
      candidate: { target: 'candidate', foreignKey: 'candidate_id' },
      job: { target: 'job', foreignKey: 'job_id' },
    },
  },
};

export type ValueOp = 'eq' | 'gt' | 'lt' | 'contains' | 'starts_with';
export type Condition =
  | { field: string; op: 'is_empty' | 'is_not_empty' }
  | { field: string; op: ValueOp; value: string | number | boolean }
  | { field: string; op: 'eq' | 'gt' | 'lt'; compareTo: string }
  | { field: string; op: 'this_week' | 'last_week' }
  | { field: string; op: 'in_last'; amount: number; unit: 'day' | 'week'; includeToday?: boolean };
export type Filter = { and: Filter[] } | { or: Filter[] } | { not: Filter } | Condition;

/** Operators each field type accepts, besides is_empty / is_not_empty. */
export const OPERATORS: Record<FieldType, Condition['op'][]> = {
  text: ['eq', 'contains', 'starts_with'],
  number: ['eq', 'gt', 'lt'],
  yesno: ['eq'],
  user: ['eq'],
  datetime: ['gt', 'lt', 'this_week', 'last_week', 'in_last'],
};
const VALUE_TYPE: Record<FieldType, string> = { text: 'string', number: 'number', yesno: 'boolean', user: 'string', datetime: 'string' };

export interface ResolvedField { path: string; relation?: string; field: FieldDef }

/** Resolves `field` or `relation.field` (one to-one hop). Unknown names throw. */
export function resolveField(rt: RecordType, path: string): ResolvedField {
  const parts = path.split('.');
  if (parts.length > 2) throw new Error(`Only one relation hop is supported: ${path}`);
  const [relation, name] = parts.length === 2 ? parts : [undefined, parts[0]];
  const relations = records[rt].relations;
  if (relation !== undefined && !Object.hasOwn(relations, relation)) throw new Error(`Unknown relation ${relation} on ${rt}`);
  const fields = records[relation === undefined ? rt : relations[relation].target].fields;
  if (!Object.hasOwn(fields, name)) throw new Error(`Unknown field ${path} on ${rt}`);
  return { path, relation, field: fields[name] };
}

/** Validates a condition against the registry; returns the resolved left (and right) fields. */
export function checkCondition(rt: RecordType, c: Condition): { left: ResolvedField; right?: ResolvedField } {
  const left = resolveField(rt, c.field);
  if (c.op === 'is_empty' || c.op === 'is_not_empty') return { left };
  const type = left.field.type;
  if (!OPERATORS[type].includes(c.op)) throw new Error(`Operator ${c.op} does not apply to ${type} field ${c.field}`);
  if ('compareTo' in c) {
    const right = resolveField(rt, c.compareTo);
    if (right.field.type !== type || !['eq', 'gt', 'lt'].includes(c.op)) {
      throw new Error(`Cannot ${c.op}-compare ${type} field ${c.field} to ${right.field.type} field ${c.compareTo}`);
    }
    return { left, right };
  }
  if (['eq', 'gt', 'lt', 'contains', 'starts_with'].includes(c.op)) {
    const value = (c as { value?: unknown }).value;
    const ok = typeof value === VALUE_TYPE[type] && (type !== 'number' || Number.isInteger(value))
      && (type !== 'datetime' || !Number.isNaN(Date.parse(value as string)));
    if (!ok) throw new Error(`Bad value for ${type} field ${c.field}: ${JSON.stringify(value)}`);
  }
  if (c.op === 'in_last' && !(Number.isInteger(c.amount) && c.amount >= 0 && ['day', 'week'].includes(c.unit))) {
    throw new Error(`Bad in_last range on ${c.field}`);
  }
  return { left };
}

/** Relative date operators are evaluated against this, never against the database clock. */
export interface Context { now: Date; timeZone: string }
