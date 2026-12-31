/** The instructions agents get from the site have to match what it accepts. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { CATEGORIES, SCHEMAS, SLOTS } from '../src/lib/schema.ts';

it('tells agents about every kind and field', async () => {
  const text = await readFile('public/llms.txt', 'utf8');
  const lines = text.slice(text.indexOf('## What you can save')).split('\n');
  for (const [kind, schema] of Object.entries(SCHEMAS)) {
    const at = lines.findIndex((l) => l.split(/\s/)[0] === kind);
    assert.ok(at >= 0, `${kind} is missing`);
    const end = lines.findIndex((l, i) => i > at && /^\S/.test(l));
    const entry = lines.slice(at, end < 0 ? undefined : end).join(' ').slice(kind.length);
    const shape = 'shape' in schema ? schema.shape : schema.innerType().shape;
    for (const field of Object.keys(shape)) assert.match(entry, new RegExp(`\\b${field}\\b`), `${kind}.${field} is missing`);
  }
  for (const { key } of [...CATEGORIES, ...SLOTS]) assert.match(text, new RegExp(`\\b${key}\\b`));
});
