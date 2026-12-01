// The app applies drizzle/migrations.js, but the test database and the Swift
// tests read drizzle/*.sql directly, so a broken migrations.js (e.g. a stale
// import left by renaming a generated migration) would pass every other test
// and only fail when the app bundles. This keeps the three in step.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const drizzle = join(__dirname, '../../drizzle');
const journal: { entries: { idx: number; tag: string }[] } = JSON.parse(
  readFileSync(join(drizzle, 'meta/_journal.json'), 'utf8'),
);
const source = readFileSync(join(drizzle, 'migrations.js'), 'utf8');
const imports = [...source.matchAll(/^import (m\d{4}) from '\.\/(.+)\.sql';$/gm)].map(
  ([, name, tag]) => ({ name, tag }),
);

describe('drizzle/migrations.js', () => {
  it('imports each journal entry once, in order, under its index', () => {
    expect(imports).toEqual(
      journal.entries.map(({ idx, tag }) => ({ name: `m${String(idx).padStart(4, '0')}`, tag })),
    );
  });

  it.each(journal.entries.map(({ tag }) => ({ tag })))('has the file for $tag', ({ tag }) => {
    expect(existsSync(join(drizzle, `${tag}.sql`))).toBe(true);
  });
});
