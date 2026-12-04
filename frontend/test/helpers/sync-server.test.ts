import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PullResponse, PushResponse } from '@/api/generated/model';
import { newId } from '@/db/ids';

import { fakeSyncServer } from './sync-server';

// The API's TestPushChanges (backend/test/integration/sync_test.go) runs the
// same cases, so the fake keeps the API's rules: a change to either that the
// other doesn't make fails one of the two suites.

/**
 * A row of a case. Its IDs are names, e.g. "coffee", each standing for a new
 * ID, and a time written `{ "after_now": ms }` is that long after now.
 */
type CaseRow = Record<string, unknown>;

/** One push and what it must do; see `sharedPushCase` in the API's test. */
interface PushCase {
  name: string;
  /** Earlier pushes, each answered 200. */
  before?: CaseRow[][];
  push: CaseRow[];
  /** The response status, 200 when left out. */
  status?: number;
  /** The error code of a response other than 200. */
  error?: string;
  /** Each row's outcome, in order, e.g. "applied" or "rejected:future_change". */
  outcomes?: string[];
  /** Fields of the rows stored after the push, by ID; null for a row not stored. */
  stored?: Record<string, CaseRow | null>;
}

/** A file of push cases. */
interface PushCaseFile {
  /** The fields each row of a table starts with. */
  defaults: Record<string, CaseRow>;
  cases: PushCase[];
}

/**
 * Reads a file of the API's push cases.
 * @returns Its parsed contents.
 */
const readCases = (file: string): PushCaseFile =>
  JSON.parse(readFileSync(join(__dirname, '../../../backend/testdata/sync', file), 'utf8'));

/** The fields that hold a row ID. */
const ID_FIELDS = new Set(['id', 'category_id', 'period_id']);

/**
 * Runs one case against a new fake server: the earlier pushes, then the push
 * to test, then a pull of every change.
 * @returns The push's status and body, the latest pulled version of each
 *   named row (undefined if none), and how a row of the case is sent.
 */
const runCase = async ({ before = [], push }: PushCase, defaults: PushCaseFile['defaults']) => {
  const server = fakeSyncServer();
  const ids = new Map<string, string>();
  const now = Date.now();
  /** Fills in a row's named IDs, and its times counted from now. */
  const fields = (row: CaseRow): CaseRow =>
    Object.fromEntries(
      Object.entries(row).map(([field, value]) => {
        if (ID_FIELDS.has(field) && typeof value === 'string') {
          if (!ids.has(value)) {
            ids.set(value, newId());
          }
          return [field, ids.get(value)];
        }
        if (typeof value === 'object' && value !== null && 'after_now' in value) {
          return [field, now + Number(value.after_now)];
        }
        return [field, value];
      }),
    );
  /** Pushes rows, each with its table's defaults. */
  const send = async (rows: CaseRow[]) => {
    const body = JSON.stringify({
      rows: rows.map((row) => fields({ ...defaults[String(row.table)], ...row })),
    });
    const response = await server.routes['POST /sync/push']({ method: 'POST', body });
    return { status: response.status, body: await response.json() };
  };

  for (const batch of before) {
    expect((await send(batch)).status).toBe(200);
  }
  const answer = await send(push);
  const pull = await server.routes['GET /sync/pull'](
    undefined,
    new URL('https://api.test/sync/pull?since=0'),
  );
  const { rows } = (await pull.json()) as PullResponse;
  /**
   * Finds the latest pulled version of the row with a named ID.
   * @returns The row, or undefined if none was pulled.
   * @throws For a name no row of the case has, which would pass any check.
   */
  const stored = (name: string) => {
    if (!ids.has(name)) {
      throw new Error(`${name} is in no row of the case`);
    }
    return rows.findLast((row) => row.id === ids.get(name));
  };
  return { ...answer, stored, fields };
};

describe.each(['push.json', 'category-names.json'])('fakeSyncServer, as the API, on %s', (file) => {
  const { defaults, cases } = readCases(file);

  it.each(cases)('$name', async (shared) => {
    const { status, body, stored, fields } = await runCase(shared, defaults);

    expect(status).toBe(shared.status ?? 200);
    expect(
      status === 200
        ? (body as PushResponse).results.map(({ outcome, code }) =>
            code ? `${outcome}:${code}` : outcome,
          )
        : body.code,
    ).toEqual(shared.error ?? shared.outcomes);
    for (const [name, want] of Object.entries(shared.stored ?? {})) {
      expect([name, stored(name)]).toEqual([
        name,
        want ? expect.objectContaining(fields(want)) : undefined,
      ]);
    }
  });
});
