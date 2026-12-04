package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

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

// mislabeledRecord claims the expenses table but isn't an expense.
type mislabeledRecord struct{}

func (mislabeledRecord) Table() application.SyncTable { return application.TableExpenses }
func (mislabeledRecord) Validate() error              { return nil }

// ptr returns a pointer to v.
func ptr[T any](v T) *T { return &v }

const syncRowID = "0199a6c5-3f4e-7c2a-9b1d-5e8f2a4c6d20"

// expectLocked expects Apply's transaction to start and lock the user's change
// counter at 0.
func expectLocked(m syncRepoMocks) {
	m.db.ExpectBegin()
	m.db.ExpectQuery(`INSERT INTO sync_state`).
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

// savingThen returns an Apply callback that saves the row, then runs read.
func savingThen(row application.SyncRow, read applyFunc) applyFunc {
	return func(ctx context.Context, w application.SyncWriter) error {
		if err := w.Save(ctx, row); err != nil {
			return err
		}
		return read(ctx, w)
	}
}

// findingAll returns an Apply callback that finds the rows of the table.
func findingAll(table application.SyncTable) applyFunc {
	return func(ctx context.Context, w application.SyncWriter) error {
		_, err := w.FindAll(ctx, table, []string{syncRowID})
		return err
	}
}

// checkingNames returns an Apply callback that looks up the category names.
func checkingNames(names ...string) applyFunc {
	return func(ctx context.Context, w application.SyncWriter) error {
		_, err := w.CategoryNamesTaken(ctx, names, syncRowID)
		return err
	}
}

// checkingInUse is an Apply callback that looks up whether a category is used.
func checkingInUse(ctx context.Context, w application.SyncWriter) error {
	_, err := w.CategoriesInUse(ctx, []string{syncRowID})
	return err
}

func TestSyncRepository_Apply(t *testing.T) {
	t.Parallel()

	expense := application.SyncRow{
		ID: syncRowID, UpdatedAt: 1,
		Record: application.ExpenseRecord{Amount: 1, CategoryID: syncRowID, Date: "2026-11-05", SpentAt: 1},
	}
	category := application.SyncRow{
		ID: syncRowID, UpdatedAt: 1, Record: application.CategoryRecord{Name: "Coffee", Emoji: "☕"},
	}
	errCallback := errors.New("callback failed")

	tests := []testRepositoryInput[applyFunc, struct{}, syncRepoMocks]{
		{
			name:  "wraps a failure to lock the change counter",
			input: saving(expense),
			setupMocks: func(m syncRepoMocks) {
				m.db.ExpectBegin()
				m.db.ExpectQuery(`INSERT INTO sync_state`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to lock the change counter",
			assertFunc:     assertWrappedNotSentinel[struct{}](translatedSentinels...),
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
			name:  "fails to find rows of an unknown table",
			input: findingAll("budgets"),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `unknown table "budgets"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			// The API logs the error, and logs leave out names (BR-NFR-02).
			name:  "wraps a failure to look up category names, leaving the names out (BR-CAT-04, BR-NFR-02)",
			input: checkingNames("Coffee", "Coffee (2)"),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectQuery(`SELECT .* FROM unnest`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to look up category names",
			assertFunc:     assertErrorWithout[struct{}]("Coffee"),
		},
		{
			name:  "wraps a failure to look up the expenses of categories (BR-CAT-05)",
			input: checkingInUse,
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectQuery(`SELECT DISTINCT category_id`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to look up the expenses of the categories",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "wraps a failure to find rows",
			input: findingAll(application.TableExpenses),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectQuery(`SELECT .* FROM "expenses"`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to select expenses",
			assertFunc:     assertWrappedNotSentinel[struct{}](translatedSentinels...),
		},
		{
			name:  "writes the saved rows of a table before finding its rows, failing with the write",
			input: savingThen(expense, findingAll(application.TableExpenses)),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectExec(`INSERT INTO "expenses"`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to upsert expenses",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "writes the saved categories before looking up names, failing with the write (BR-CAT-04)",
			input: savingThen(category, checkingNames("Tea")),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectExec(`INSERT INTO "categories"`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to upsert categories",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "writes the saved expenses before looking up used categories, failing with it (BR-CAT-05)",
			input: savingThen(expense, checkingInUse),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectExec(`INSERT INTO "expenses"`).WillReturnError(errConnReset)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "failed to upsert expenses",
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "fails to save a record of an unknown table",
			input: saving(application.SyncRow{ID: syncRowID, UpdatedAt: 1, Record: unknownRecord{}}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: `unknown table "budgets"`,
			assertFunc:     assertErrorOnly[struct{}],
		},
		{
			name:  "fails to save a record of a type its table doesn't store",
			input: saving(application.SyncRow{ID: syncRowID, UpdatedAt: 1, Record: mislabeledRecord{}}),
			setupMocks: func(m syncRepoMocks) {
				expectLocked(m)
				m.db.ExpectRollback()
			},
			expectedErrMsg: "unknown record type repository.mislabeledRecord",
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
				Record: application.IncomeRecord{PeriodItem: application.PeriodItem{
					PeriodID: syncRowID, Name: "Salary",
					RepeatEvery: ptr(2), RepeatUnit: ptr("week"), RepeatFrom: ptr("Nov 3"),
				}},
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
				Record: application.FixedExpenseRecord{PeriodItem: application.PeriodItem{
					PeriodID: syncRowID, Name: "Cleaning",
					RepeatEvery: ptr(2), RepeatUnit: ptr("week"), RepeatFrom: ptr("Nov 3"),
				}},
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
			expectedErrMsg: "failed to count the upserted expenses",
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

// pushCost is what one push did: the statements it sent to the database,
// BEGIN and COMMIT included, and how many rows got each outcome.
type pushCost struct {
	statements int
	outcomes   map[application.PushOutcome]int
}

// pushBatches are the pushes of a case: the earlier ones set the account up,
// and the last one is the push the case measures.
type pushBatches func(userID string) (earlier [][]application.SyncRow, measured []application.SyncRow)

// syncRowAt builds a row with an ID, dated ms milliseconds after a fixed
// moment in the past.
func syncRowAt(id string, ms int64, record application.SyncRecord) application.SyncRow {
	return application.SyncRow{ID: id, UpdatedAt: 1_793_000_000_000 + ms, Record: record}
}

// fullPush is a 200-row push of every table, against an account that already
// has settings, four categories, and 20 expenses. It edits rows the account
// has, adds new ones, and deletes two categories: one that an expense still
// has, which is archived instead (BR-CAT-05), and one that no expense has.
func fullPush(userID string) (earlier [][]application.SyncRow, measured []application.SyncRow) {
	settings := application.SettingsRecord{
		Region: "jp", Currency: "JPY", PeriodStartDay: 25, BigPurchaseSpread: "daysLeft", SetupCompletedAt: 1,
	}
	categories := make([]application.SyncRow, 4)
	for i := range categories {
		categories[i] = syncRowAt(uuid.NewString(), 0, application.CategoryRecord{
			Name: fmt.Sprintf("Category %d", i), Emoji: "🍔", Position: i,
		})
	}
	expense := func(id string, ms int64, categoryID string) application.SyncRow {
		return syncRowAt(id, ms, application.ExpenseRecord{
			Amount: 1200, CategoryID: categoryID, Date: "2026-11-05", SpentAt: 1,
		})
	}
	setup := append([]application.SyncRow{syncRowAt(userID, 0, settings)}, categories...)
	stored := make([]application.SyncRow, 20)
	for i := range stored {
		stored[i] = expense(uuid.NewString(), 0, categories[i%3].ID)
	}
	setup = append(setup, stored...)

	period := uuid.NewString()
	deleted := func(row application.SyncRow) application.SyncRow {
		at := row.UpdatedAt + 1
		row.UpdatedAt, row.DeletedAt = at, &at
		return row
	}
	settings.PeriodStartDay, settings.BigPurchaseSpread = 1, "wholePeriod"
	measured = make([]application.SyncRow, 0, application.MaxPushRows)
	measured = append(measured,
		syncRowAt(userID, 1, settings),
		syncRowAt(period, 1, application.PeriodRecord{StartDate: "2026-11-01", EndDate: "2026-11-30"}),
		syncRowAt(uuid.NewString(), 1, application.SavingTargetRecord{PeriodID: period, Amount: 10000}),
		// Renames two categories, and deletes one an expense has and one no expense has.
		syncRowAt(categories[0].ID, 1, application.CategoryRecord{Name: "Food", Emoji: "🍔"}),
		syncRowAt(categories[1].ID, 1, application.CategoryRecord{Name: "Fun", Emoji: "🎉", Position: 1}),
		deleted(categories[2]),
		deleted(categories[3]),
	)
	for i := range 5 {
		measured = append(measured, syncRowAt(uuid.NewString(), 1, application.CategoryRecord{
			Name: fmt.Sprintf("New %d", i), Emoji: "☕", Position: 4 + i,
		}))
	}
	for range 3 {
		measured = append(measured, syncRowAt(uuid.NewString(), 1, application.IncomeRecord{
			PeriodItem: application.PeriodItem{PeriodID: period, Name: "Salary", Amount: 300000},
		}))
	}
	for range 5 {
		measured = append(measured, syncRowAt(uuid.NewString(), 1, application.FixedExpenseRecord{
			PeriodItem: application.PeriodItem{PeriodID: period, Name: "Rent", Amount: 85000},
		}))
	}
	// Edits every stored expense, each staying in its category.
	for i, row := range stored {
		measured = append(measured, expense(row.ID, 2, categories[i%3].ID))
	}
	for range 150 {
		measured = append(measured, expense(uuid.NewString(), 2, categories[0].ID))
	}
	for range 10 {
		measured = append(measured, syncRowAt(uuid.NewString(), 2, application.ExtraIncomeRecord{
			Amount: 3000, Date: "2026-11-01", ReceivedAt: 1,
		}))
	}
	return [][]application.SyncRow{setup}, measured
}

func TestSyncRepository_ApplyAgainstPostgres(t *testing.T) {
	t.Parallel()

	tests := []testRepositoryInput[pushBatches, pushCost, pgSyncEnv]{
		{
			// A push holds the user's lock for its whole transaction, so each
			// round trip delays the user's other devices too. The count is
			// exact, so any change to it shows in review: BEGIN and the lock,
			// one read per table (8), one name look-up per category saved
			// unarchived (8), each after writing the category saved before it
			// (7), the used-category look-up after writing the expenses (2),
			// the other tables' writes at the end (7), and the counter's
			// update and COMMIT.
			name:     "a push of 200 rows sends a fixed number of statements",
			input:    fullPush,
			postgres: true,
			expectedOutput: pushCost{
				statements: 36,
				outcomes: map[application.PushOutcome]int{
					application.OutcomeApplied: application.MaxPushRows,
				},
			},
			assertFunc: assertOutput[pushCost],
		},
	}

	runRepositoryTestCases(t, tests, newPGSyncEnv,
		func(ctx context.Context, env pgSyncEnv, build pushBatches) (pushCost, error) {
			userID, err := newTestUser(ctx, env.db)
			if err != nil {
				return pushCost{}, err
			}
			ctx = application.WithPrincipal(ctx, application.Principal{User: application.User{ID: userID}})
			syncer := application.NewSyncer(env.repo, time.Now)

			earlier, measured := build(userID.String())
			for _, rows := range earlier {
				if _, err := syncer.Push(ctx, rows); err != nil {
					return pushCost{}, err
				}
			}
			before := env.hook.count()
			results, err := syncer.Push(ctx, measured)
			if err != nil {
				return pushCost{}, err
			}
			cost := pushCost{
				statements: env.hook.count() - before,
				outcomes:   map[application.PushOutcome]int{},
			}
			for _, r := range results {
				cost.outcomes[r.Outcome]++
			}
			return cost, nil
		})
}
