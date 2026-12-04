package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"

	"github.com/totokunaga/lumei/backend/internal/application"
)

// Pushing, pulling, and the conflict rules are covered by test/integration.
// These cases cover what it can't produce: the database failing at each step
// of a push or a pull, a record type or table the repository doesn't know,
// and a date only the use case's validation would have caught.

type syncRepoMocks struct {
	repo *SyncRepository
	db   sqlmock.Sqlmock
}

func newSyncRepoTestEnv(db *bun.DB, dbMock sqlmock.Sqlmock) syncRepoMocks {
	return syncRepoMocks{repo: NewSyncRepository(db), db: dbMock}
}

// unknownRecord is a record of a table the repository doesn't store.
type unknownRecord struct{}

func (unknownRecord) Table() application.SyncTable { return "budgets" }
func (unknownRecord) Validate() error              { return nil }

// ptr returns a pointer to v.
func ptr[T any](v T) *T { return &v }

const syncRowID = "0199a6c5-3f4e-7c2a-9b1d-5e8f2a4c6d20"

// expectLocked expects Apply's transaction to start and lock the user's change
// counter at 0.
func expectLocked(m syncRepoMocks) {
	m.db.ExpectBegin()
	m.db.ExpectExec(`INSERT INTO sync_state`).WillReturnResult(sqlmock.NewResult(0, 1))
	m.db.ExpectQuery(`SELECT change_seq FROM sync_state`).
		WillReturnRows(sqlmock.NewRows([]string{"change_seq"}).AddRow(0))
}

// assertErrorWithout builds an assertFunc requiring an error with the
// expected message whose text leaves out secret, e.g. a name the user typed.
func assertErrorWithout[O any](secret string) func(*testing.T, O, O, error, string) {
	return func(t *testing.T, _, _ O, err error, expectedErrMsg string) {
		t.Helper()

		require.Error(t, err)
		assert.Contains(t, err.Error(), expectedErrMsg)
		assert.NotContains(t, err.Error(), secret)
	}
}

// applyFunc is the callback Apply runs in its transaction.
type applyFunc = func(context.Context, application.SyncWriter) error

// saving returns an Apply callback that saves the row.
func saving(row application.SyncRow) applyFunc {
	return func(ctx context.Context, w application.SyncWriter) error {
		return w.Save(ctx, row)
	}
}

func TestSyncRepository_Apply(t *testing.T) {
	t.Parallel()

	expense := application.SyncRow{
		ID: syncRowID, UpdatedAt: 1,
		Record: application.ExpenseRecord{Amount: 1, CategoryID: syncRowID, Date: "2026-11-05", SpentAt: 1},
	}
	errCallback := errors.New("callback failed")

	tests := []testRepositoryInput[applyFunc, struct{}, syncRepoMocks]{
		{
			name:  "wraps a failure to create the change counter",
			input: saving(expense),
			setupMocks: func(m syncRepoMocks) {
				m.db.ExpectBegin()
				m.db.ExpectExec(`INSERT INTO sync_state`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to create the change counter",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "wraps a failure to lock the change counter",
			input: saving(expense),
			setupMocks: func(m syncRepoMocks) {
				m.db.ExpectBegin()
				m.db.ExpectExec(`INSERT INTO sync_state`).WillReturnResult(sqlmock.NewResult(0, 1))
				m.db.ExpectQuery(`SELECT change_seq FROM sync_state`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to lock the change counter",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "rolls back when the callback fails",
			input: func(context.Context, application.SyncWriter) error { return errCallback },
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "callback failed",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "wraps a failure to advance the change counter",
			input: saving(expense),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectExec(`INSERT INTO "expenses"`).WillReturnResult(sqlmock.NewResult(0, 1))
				m.db.ExpectExec(`UPDATE sync_state`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to advance the change counter",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "fails to find a row of an unknown table",
			input: func(ctx context.Context, w application.SyncWriter) error {
				_, err := w.Find(ctx, "budgets", syncRowID)
				return err
			},
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `unknown table "budgets"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			// The API logs the error, and logs leave out names (BR-NFR-02).
			name: "wraps a failure to look up a category name, leaving the name out (BR-CAT-04, BR-NFR-02)",
			input: func(ctx context.Context, w application.SyncWriter) error {
				_, err := w.CategoryNameTaken(ctx, "Coffee", syncRowID)
				return err
			},
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectQuery(`SELECT EXISTS`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to look up a category name",
			assertFunc:     assertErrorWithout[struct{}]("Coffee"),
		},
		{
			name: "wraps a failure to look up a category's expenses (BR-CAT-05)",
			input: func(ctx context.Context, w application.SyncWriter) error {
				_, err := w.CategoryInUse(ctx, syncRowID)
				return err
			},
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectQuery(`SELECT EXISTS`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to look up the expenses of category " + syncRowID,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "wraps a failure to find a row",
			input: func(ctx context.Context, w application.SyncWriter) error {
				_, err := w.Find(ctx, application.TableExpenses, syncRowID)
				return err
			},
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectQuery(`SELECT .* FROM "expenses"`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to select expenses",
			assertFunc:     assertWrappedNotSentinel[struct{}](translatedSentinels...),
		},
		{
			name:  "fails to save a record of an unknown type",
			input: saving(application.SyncRow{ID: syncRowID, UpdatedAt: 1, Record: unknownRecord{}}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "unknown record type",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "fails to save a period with an invalid start date",
			input: saving(application.SyncRow{
				ID: syncRowID, UpdatedAt: 1,
				Record: application.PeriodRecord{StartDate: "2026-13-01", EndDate: "2026-11-24"},
			}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `invalid date "2026-13-01"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "fails to save a period with an invalid end date",
			input: saving(application.SyncRow{
				ID: syncRowID, UpdatedAt: 1,
				Record: application.PeriodRecord{StartDate: "2026-10-25", EndDate: "Nov 24"},
			}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `invalid date "Nov 24"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "fails to save settings with an invalid next period end",
			input: saving(application.SyncRow{
				ID: syncRowID, UpdatedAt: 1,
				Record: application.SettingsRecord{NextPeriodEnd: ptr("Dec 31")},
			}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `invalid date "Dec 31"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "fails to save an income item with an invalid first payment date (BR-INC-07)",
			input: saving(application.SyncRow{
				ID: syncRowID, UpdatedAt: 1,
				Record: application.IncomeRecord{
					PeriodID: syncRowID, Name: "Salary",
					RepeatEvery: ptr(2), RepeatUnit: ptr("week"), RepeatFrom: ptr("Nov 3"),
				},
			}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `invalid date "Nov 3"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "fails to save a fixed expense with an invalid first charge date (BR-INC-07)",
			input: saving(application.SyncRow{
				ID: syncRowID, UpdatedAt: 1,
				Record: application.FixedExpenseRecord{
					PeriodID: syncRowID, Name: "Cleaning",
					RepeatEvery: ptr(2), RepeatUnit: ptr("week"), RepeatFrom: ptr("Nov 3"),
				},
			}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `invalid date "Nov 3"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "fails to save an expense with an invalid date",
			input: saving(application.SyncRow{
				ID: syncRowID, UpdatedAt: 1,
				Record: application.ExpenseRecord{
					Amount: 1, CategoryID: syncRowID, Date: "today", SpentAt: 1,
				},
			}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `invalid date "today"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name: "fails to save extra income with an invalid date",
			input: saving(application.SyncRow{
				ID: syncRowID, UpdatedAt: 1,
				Record: application.ExtraIncomeRecord{Amount: 1, Date: "soon", ReceivedAt: 1},
			}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `invalid date "soon"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "wraps a failure to upsert the row",
			input: saving(expense),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectExec(`INSERT INTO "expenses"`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to upsert expenses",
			assertFunc:     assertWrappedNotSentinel[struct{}](translatedSentinels...),
		},
		{
			name:  "fails when the driver can't count the upserted rows",
			input: saving(expense),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectExec(`INSERT INTO "expenses"`).
					WillReturnResult(sqlmock.NewErrorResult(errRowsAffected))
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to count the upserted rows",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "ErrConflict when the ID was stored for another user in the meantime",
			input: saving(expense),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectExec(`INSERT INTO "expenses"`).WillReturnResult(sqlmock.NewResult(0, 0))
				m.db.ExpectRollback()
			},
			assertFunc: assertSentinel[struct{}](application.ErrConflict),
		},
	}

	runRepositoryTestCases(t, tests, newSyncRepoTestEnv,
		func(ctx context.Context, m syncRepoMocks, fn applyFunc) (struct{}, error) {
			return struct{}{}, m.repo.Apply(ctx, repoUser.ID, fn)
		})
}

func TestSyncRepository_Changes(t *testing.T) {
	t.Parallel()

	tests := []testRepositoryInput[struct{}, []application.StoredRow, syncRepoMocks]{
		{
			name: "wraps a failure to read a table's changes",
			setupMocks: func(m syncRepoMocks) {
				m.db.ExpectBegin()
				m.db.ExpectQuery(`SELECT .* FROM "settings"`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to select the changes",
			assertFunc:     assertErrorOnly[[]application.StoredRow],
		},
	}

	runRepositoryTestCases(t, tests, newSyncRepoTestEnv,
		func(ctx context.Context, m syncRepoMocks, _ struct{}) ([]application.StoredRow, error) {
			return m.repo.Changes(ctx, repoUser.ID, 0, application.PullLimit)
		})
}

// pgSyncEnv is a case's SyncRepository on the test database. hook sees every
// statement repo sends. plain is a repository on the same database without
// the hook, for a push that a case makes while one of repo's statements runs.
type pgSyncEnv struct {
	repo  *SyncRepository
	plain *SyncRepository
	db    *bun.DB
	hook  *queryHook
}

func newPGSyncEnv(db *bun.DB, _ sqlmock.Sqlmock) pgSyncEnv {
	hook := &queryHook{}
	plain := bun.NewDB(db.DB, pgdialect.New())
	db.AddQueryHook(hook)
	return pgSyncEnv{repo: NewSyncRepository(db), plain: NewSyncRepository(plain), db: plain, hook: hook}
}

// savingAll returns an Apply callback that saves the rows in order.
func savingAll(rows ...application.SyncRow) applyFunc {
	return func(ctx context.Context, w application.SyncWriter) error {
		for _, row := range rows {
			if err := w.Save(ctx, row); err != nil {
				return err
			}
		}
		return nil
	}
}

// pulledIDs returns the IDs of the rows, in order.
func pulledIDs(rows []application.StoredRow) []string {
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.Row.ID)
	}
	return ids
}

// pullDuringPush is a pull while another device's push commits.
type pullDuringPush struct {
	// pushAfter is a table the pull reads. The push commits right after the
	// pull's statement that reads it.
	pushAfter application.SyncTable
	push      []application.SyncRow
}

func TestSyncRepository_ChangesAgainstPostgres(t *testing.T) {
	t.Parallel()

	category := application.SyncRow{
		ID: uuid.NewString(), UpdatedAt: 1,
		Record: application.CategoryRecord{Name: "Coffee", Emoji: "☕"},
	}
	expense := application.SyncRow{
		ID: uuid.NewString(), UpdatedAt: 1,
		Record: application.ExpenseRecord{Amount: 1, CategoryID: category.ID, Date: "2026-11-05", SpentAt: 1},
	}

	tests := []testRepositoryInput[pullDuringPush, []string, pgSyncEnv]{
		{
			// Phone A renames a category and records an expense in it while
			// phone B pulls. B's cursor must not pass the rename while B
			// misses it (BR-OFF-03, finding F1 of the verify-offline-sync skill).
			name: "a push that commits during a pull is pulled whole, by that pull or the next",
			input: pullDuringPush{
				pushAfter: application.TableCategories,
				push:      []application.SyncRow{category, expense},
			},
			postgres:       true,
			expectedOutput: []string{category.ID, expense.ID},
			assertFunc:     assertOutput[[]string],
		},
	}

	runRepositoryTestCases(t, tests, newPGSyncEnv,
		func(ctx context.Context, env pgSyncEnv, in pullDuringPush) ([]string, error) {
			userID, err := newTestUser(ctx, env.db)
			if err != nil {
				return nil, err
			}
			var once sync.Once
			var pushErr error
			env.hook.after = func(ctx context.Context, query string) {
				if strings.Contains(query, fmt.Sprintf("FROM %q", in.pushAfter)) {
					once.Do(func() { pushErr = env.plain.Apply(ctx, userID, savingAll(in.push...)) })
				}
			}

			first, err := env.repo.Changes(ctx, userID, 0, application.PullLimit)
			if err != nil {
				return nil, err
			}
			if pushErr != nil {
				return nil, pushErr
			}
			cursor := int64(0)
			if len(first) > 0 {
				cursor = first[len(first)-1].ChangeSeq
			}
			next, err := env.repo.Changes(ctx, userID, cursor, application.PullLimit)
			if err != nil {
				return nil, err
			}
			return append(pulledIDs(first), pulledIDs(next)...), nil
		})
}
