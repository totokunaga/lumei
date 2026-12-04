// A fake of the sync API for one user, with the API's conflict rules and
// change numbers, so tests can sync several device databases through it. See
// docs/architecture/offline-sync.md. It runs the API's own cases in
// backend/testdata/sync (test/helpers/sync-server.test.ts), so it can't drift
// from the API unnoticed.
import type { PullResponse, PushResponse, SyncRow } from '@/api/generated/model';
import { nameKey } from '@/domain/category';
import { wins } from '@/domain/sync';

/** A row the fake server stores, with its change number. */
interface Stored {
  row: SyncRow;
  seq: number;
}

/** One more than the highest number a category's name gets, as on the API (`maxNameNumber`). */
const MAX_NAME_NUMBER = 1000;

/**
 * Gives a pushed category the next free number in its name when another
 * stored category has it, ignoring case and spaces, as the API does
 * (BR-CAT-04), e.g. "Coffee (2)". A name that ends in a number below 1000
 * counts on from it; the API tries no number above 999.
 * @returns The row as the server stores it, its name trimmed; null when
 *   every number is taken, which fails the API's push.
 */
const withFreeName = (row: SyncRow, rows: Map<string, Stored>): SyncRow | null => {
  if (row.table !== 'categories' || row.deleted_at) {
    return row;
  }
  const taken = new Set(
    [...rows.values()]
      .map((s) => s.row)
      .filter((r) => r.table === 'categories' && r.id !== row.id && !r.deleted_at)
      .map((r) => nameKey((r as { name: string }).name)),
  );
  const name = row.name.trim();
  if (!taken.has(nameKey(name))) {
    return { ...row, name };
  }
  const numbered = /^(.*\S) \((\d+)\)$/.exec(name);
  const countsOn = numbered !== null && Number(numbered[2]) < MAX_NAME_NUMBER;
  const base = countsOn ? numbered[1] : name;
  for (let n = countsOn ? Number(numbered[2]) + 1 : 2; n < MAX_NAME_NUMBER; n++) {
    const candidate = `${base} (${n})`;
    if (!taken.has(nameKey(candidate))) {
      return { ...row, name: candidate };
    }
  }
  return null;
};

/**
 * Checks whether a stored expense that isn't deleted has the category
 * (BR-CAT-05).
 */
const categoryInUse = (id: string, rows: Map<string, Stored>): boolean =>
  [...rows.values()].some(
    (s) => s.row.table === 'expenses' && !s.row.deleted_at && s.row.category_id === id,
  );

/**
 * Turns a category's deletion into archiving it while an expense has it,
 * dated when it was deleted unless it was archived already, as the API does
 * (BR-CAT-05).
 * @returns The row as the server stores it.
 */
const keepUsedCategory = (row: SyncRow, rows: Map<string, Stored>): SyncRow =>
  row.table === 'categories' && row.deleted_at && categoryInUse(row.id, rows)
    ? { ...row, deleted_at: null, archived_at: row.archived_at ?? row.deleted_at }
    : row;

/** How far ahead of the server's clock a change may be dated, as on the API (`MaxClockSkew`, BR-OFF-05). */
const MAX_CLOCK_SKEW = 5 * 60_000;

/**
 * Checks a pushed row before the conflict rules, as the API does: a change
 * dated more than 5 minutes ahead of the clock is rejected (BR-OFF-05), and
 * so is a settings row that changes the account currency, even an older one
 * (BR-SET-04). The fake doesn't check fields or owners: the app checks fields
 * before saving, and the fake has one user.
 * @param stored The stored version of the row, if any.
 * @returns The rejection's code, e.g. "future_change", or null if the row goes on.
 */
const rejection = (row: SyncRow, stored: SyncRow | undefined): string | null => {
  const latest = Date.now() + MAX_CLOCK_SKEW;
  if (row.updated_at > latest || (row.deleted_at ?? 0) > latest) {
    return 'future_change';
  }
  if (
    row.table === 'settings' &&
    stored?.table === 'settings' &&
    row.currency !== stored.currency
  ) {
    return 'currency_change';
  }
  return null;
};

/** Builds a JSON response. */
const respond = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

/**
 * Starts an empty fake server.
 * @param pageSize How many rows a pull returns at most, 500 as the API by default.
 * @returns Its `mockApi` routes, and its stored rows to inspect.
 */
export const fakeSyncServer = ({ pageSize = 500 } = {}) => {
  let rows = new Map<string, Stored>();
  let seq = 0;

  const routes = {
    'POST /sync/push': (init: RequestInit | undefined, _url?: URL) => {
      const { rows: pushed } = JSON.parse(String(init?.body)) as { rows: SyncRow[] };
      // A push is one transaction, as on the API: it writes to a draft, kept
      // only if every row goes in.
      const draft = new Map(rows);
      let draftSeq = seq;
      /**
       * Stores a row in the draft as the next change, its name numbered if taken.
       * @returns False when its name has no free number.
       */
      const save = (row: SyncRow): boolean => {
        const named = withFreeName(row, draft);
        if (!named) {
          return false;
        }
        draftSeq += 1;
        draft.set(`${row.table}/${row.id}`, { row: named, seq: draftSeq });
        return true;
      };
      /** Answers as the API does when a push fails, which stores none of its rows. */
      const failed = () =>
        respond(500, { code: 'internal_error', message: 'something went wrong' });

      // Category deletions are applied after the push's other rows, as the API does (BR-CAT-05).
      const isCategoryDeletion = (row: SyncRow) => row.table === 'categories' && !!row.deleted_at;
      const order = [
        ...pushed.filter((row) => !isCategoryDeletion(row)),
        ...pushed.filter(isCategoryDeletion),
      ];
      const outcomes = new Map<SyncRow, PushResponse['results'][number]>();
      for (const row of order) {
        const stored = draft.get(`${row.table}/${row.id}`);
        const code = rejection(row, stored?.row);
        if (code) {
          outcomes.set(row, { table: row.table, id: row.id, outcome: 'rejected', code });
          continue;
        }
        const incoming = { updatedAt: row.updated_at, deletedAt: row.deleted_at };
        if (
          stored &&
          !wins(incoming, { updatedAt: stored.row.updated_at, deletedAt: stored.row.deleted_at })
        ) {
          outcomes.set(row, { table: row.table, id: row.id, outcome: 'superseded' });
          continue;
        }
        if (!save(keepUsedCategory(row, draft))) {
          return failed();
        }
        // An expense brings back its deleted category, archived (BR-CAT-05).
        const category =
          row.table === 'expenses' && !row.deleted_at
            ? draft.get(`categories/${row.category_id}`)
            : undefined;
        if (category?.row.table === 'categories' && category.row.deleted_at) {
          const revived = {
            ...category.row,
            deleted_at: null,
            archived_at: category.row.archived_at ?? category.row.deleted_at,
          };
          if (!save(revived)) {
            return failed();
          }
        }
        outcomes.set(row, { table: row.table, id: row.id, outcome: 'applied' });
      }
      rows = draft;
      seq = draftSeq;
      const results = pushed.map((row) => outcomes.get(row)!);
      return respond(200, { results });
    },
    'GET /sync/pull': (_init: RequestInit | undefined, url: URL) => {
      const since = Number(url.searchParams.get('since'));
      const changed = [...rows.values()].filter((s) => s.seq > since).sort((a, b) => a.seq - b.seq);
      const page = changed.slice(0, pageSize);
      const body: PullResponse = {
        rows: page.map((s) => s.row),
        cursor: page.at(-1)?.seq ?? since,
        has_more: changed.length > pageSize,
      };
      return respond(200, body);
    },
  };

  return {
    routes,
    /** The stored version of a record, or undefined. */
    stored: (table: string, id: string): SyncRow | undefined => rows.get(`${table}/${id}`)?.row,
    /** Stores a change as if another device pushed it. */
    store: (row: SyncRow) => {
      seq += 1;
      rows.set(`${row.table}/${row.id}`, { row, seq });
    },
    /** The last change number. */
    seq: () => seq,
  };
};
