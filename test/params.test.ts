// Parses every compiled statement with libpg_query and checks that user values only reach
// Postgres as bind params: the only string constants allowed are the compiler's own keywords.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import { compile } from '../src/compile.js';
import type { Filter } from '../src/schema.js';
import { caseArb } from './arbitraries.js';

// Strings the compiler itself writes into SQL: the date_trunc units.
const COMPILER_CONSTANTS = new Set(['day', 'week']);

type Parse = (sql: string) => Promise<{ stmts: unknown[] }>;

/** @ashbyhq/libpg-query-native ships linux and darwin-arm64 binaries; elsewhere use the upstream WASM build. */
async function loadParser(): Promise<{ name: string; parse: Parse }> {
  try {
    const native = await import('@ashbyhq/libpg-query-native');
    return { name: '@ashbyhq/libpg-query-native', parse: native.parse as Parse };
  } catch (err) {
    const wasm = await import('libpg-query');
    return { name: `libpg-query WASM (native unavailable: ${(err as Error).message.split('\n')[0]})`, parse: wasm.parse as Parse };
  }
}

function collect(node: unknown, strings: string[], paramRefs: number[]): void {
  if (Array.isArray(node)) return node.forEach((n) => collect(n, strings, paramRefs));
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, any>;
  if (obj.A_Const?.sval) strings.push(obj.A_Const.sval.sval);
  if (obj.ParamRef) paramRefs.push(obj.ParamRef.number);
  Object.values(obj).forEach((v) => collect(v, strings, paramRefs));
}

function userStrings(f: Filter): string[] {
  if ('and' in f) return f.and.flatMap(userStrings);
  if ('or' in f) return f.or.flatMap(userStrings);
  if ('not' in f) return userStrings(f.not);
  return 'value' in f && typeof f.value === 'string' ? [f.value] : [];
}

test('user values only arrive as bind params', async () => {
  const parser = await loadParser();
  console.log(`# parser: ${parser.name}`);
  await fc.assert(
    fc.asyncProperty(caseArb, async ({ rt, filter, now, timeZone }) => {
      const { sql, params } = compile(rt, filter, { now, timeZone });
      const tree = await parser.parse(sql);
      assert.equal(tree.stmts.length, 1, 'exactly one statement');
      const strings: string[] = [];
      const refs: number[] = [];
      collect(tree, strings, refs);
      for (const s of strings) assert.ok(COMPILER_CONSTANTS.has(s), `string constant ${JSON.stringify(s)} in ${sql}`);
      assert.deepEqual([...new Set(refs)].sort((a, b) => a - b), params.map((_, i) => i + 1), 'every param is referenced');
      for (const v of userStrings(filter)) assert.ok(params.includes(v), `value ${JSON.stringify(v)} is a param`);
    }),
    { seed: 1, numRuns: 300 },
  );
});

test('a quote-breaking value stays a single parameterized statement', async () => {
  const { parse } = await loadParser();
  const value = "x'); DROP TABLE candidate; --";
  const { sql, params } = compile('candidate', { field: 'name', op: 'eq', value }, { now: new Date(), timeZone: 'UTC' });
  const tree = await parse(sql);
  assert.equal(tree.stmts.length, 1);
  assert.ok(!sql.includes('DROP'));
  assert.deepEqual(params, [value]);
});
