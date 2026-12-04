package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sync"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"

	"github.com/totokunaga/lumei/backend/internal/config"
	"github.com/totokunaga/lumei/backend/internal/infrastructure/database/rdb/driver"
)

// errConnReset stands in for any error the driver returns from a statement that
// is neither a constraint violation nor a missing row. The repositories only wrap
// it, so its text doesn't matter. The cases check the wrapper.
var errConnReset = errors.New("connection reset")

// errRowsAffected stands in for a driver that accepts the statement but cannot
// report how many rows it changed. That count tells an updated row from a
// missing one, so losing it must be an error and not a success.
var errRowsAffected = errors.New("rows affected boom")

type testRepositoryInput[I, O, M any] struct {
	name  string
	input I

	expectedOutput O
	expectedErrMsg string

	// setupMocks configures mock expectations before the repository method is executed.
	setupMocks func(M)

	// setupFunc runs before the repository method and sets up what it needs.
	setupFunc func()

	// postgres runs the case against the test database `make test` starts,
	// instead of sqlmock, for behavior only a real database shows, e.g. what
	// concurrent transactions see. newTestEnv then gets a nil Sqlmock.
	postgres bool

	// assertFunc checks the output and error the repository method returns.
	assertFunc func(t *testing.T, output, expected O, err error, expectedErrMsg string)
}

// runRepositoryTestCases runs a slice of repository test cases.
// Each subtest calls newTestEnv to create fresh mocks and repository instances.
// newTestEnv gets a *bun.DB backed by sqlmock and the sqlmock.Sqlmock, or, for
// a postgres case, a *bun.DB connected to the test database and a nil Sqlmock.
// execute calls the repository method with the given input and mocks.
func runRepositoryTestCases[I, O, M any](
	t *testing.T,
	tests []testRepositoryInput[I, O, M],
	newTestEnv func(*bun.DB, sqlmock.Sqlmock) M,
	execute func(ctx context.Context, mocks M, input I) (O, error),
) {

	t.Helper()
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			var db *bun.DB
			var dbMock sqlmock.Sqlmock
			var err error
			if tt.postgres {
				db = openTestDatabase(t)
			} else {
				var sqlDB *sql.DB
				sqlDB, dbMock, err = sqlmock.New()
				require.NoError(t, err)
				defer sqlDB.Close()
				db = bun.NewDB(sqlDB, pgdialect.New())
			}

			mocks := newTestEnv(db, dbMock)

			if tt.setupMocks != nil {
				tt.setupMocks(mocks)
			}
			if tt.setupFunc != nil {
				tt.setupFunc()
			}

			var output O
			func() {
				// Treat a panic as an error.
				defer func() {
					if r := recover(); r != nil {
						err = fmt.Errorf("%v", r)
					}
				}()
				output, err = execute(context.Background(), mocks, tt.input)
			}()

			if tt.assertFunc != nil {
				tt.assertFunc(t, output, tt.expectedOutput, err, tt.expectedErrMsg)
			}

			if dbMock != nil {
				assert.NoError(t, dbMock.ExpectationsWereMet())
			}
		})
	}
}

// openTestDatabase connects to the test database with the RDB_* variables
// `make test` sets, and closes the connection when the test ends. The
// database is migrated and shared with every other test, so a case must give
// its rows IDs no other case uses, e.g. with newTestUser.
func openTestDatabase(t *testing.T) *bun.DB {
	t.Helper()

	cfg, err := config.LoadMigrate()
	require.NoError(t, err)
	sqlDB, err := driver.NewPostgresDriver(cfg.RDB).Open(cfg.RDB.DSN())
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })
	return bun.NewDB(sqlDB, pgdialect.New())
}

// newTestUser adds a user no other case uses to the test database and
// returns its ID.
func newTestUser(ctx context.Context, db bun.IDB) (uuid.UUID, error) {
	id := uuid.New()
	_, err := db.NewRaw("INSERT INTO users (id, email) VALUES (?, ?)", id, id.String()+"@example.com").Exec(ctx)
	return id, err
}

// queryHook is a bun query hook that counts the statements a database
// handle sends and runs after, if set, once each statement has finished.
type queryHook struct {
	mu      sync.Mutex
	queries []string
	after   func(ctx context.Context, query string)
}

// BeforeQuery implements bun.QueryHook.
func (*queryHook) BeforeQuery(ctx context.Context, _ *bun.QueryEvent) context.Context { return ctx }

// AfterQuery implements bun.QueryHook.
func (h *queryHook) AfterQuery(ctx context.Context, event *bun.QueryEvent) {
	h.mu.Lock()
	h.queries = append(h.queries, event.Query)
	after := h.after
	h.mu.Unlock()
	if after != nil {
		after(ctx, event.Query)
	}
}

// count returns how many statements the handle has sent.
func (h *queryHook) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.queries)
}

func assertError[O any](t *testing.T, output O, _ O, err error, expectedErrMsg string) {
	t.Helper()

	require.Error(t, err)
	assert.Nil(t, output)

	// Assert that the actual error message contains the expected error message
	assert.Contains(t, err.Error(), expectedErrMsg)
}

// assertErrorOnly asserts that the error contains the expected message, and
// doesn't check the output value. Use it for operations that return struct{}.
func assertErrorOnly[O any](t *testing.T, _ O, _ O, err error, expectedErrMsg string) {
	t.Helper()

	require.Error(t, err)
	assert.Contains(t, err.Error(), expectedErrMsg)
}

// assertOutput asserts a successful call returned the expected output. It is the
// success counterpart to assertErrorOnly, and unlike assertError it works for a
// value output as well as a pointer one.
func assertOutput[O any](t *testing.T, output, expected O, err error, _ string) {
	t.Helper()

	require.NoError(t, err)
	assert.Equal(t, expected, output)
}

// assertSentinel builds an assertFunc requiring the error to unwrap to the given
// sentinel. Matching the sentinel, not the message, proves the repository
// translated the driver's error into an application error. The use cases can
// branch only on those errors.
func assertSentinel[O any](sentinel error) func(*testing.T, O, O, error, string) {
	return func(t *testing.T, _, _ O, err error, _ string) {
		t.Helper()

		require.Error(t, err)
		assert.ErrorIs(t, err, sentinel)
	}
}

// assertWrappedNotSentinel builds an assertFunc for an error the repository must
// wrap with context but not translate. The check is that none of the sentinels
// match. A dropped connection reported as a missing row would turn a transient
// fault into a 404 and hide an outage. Pass more than one sentinel when a single
// statement could return any of them.
func assertWrappedNotSentinel[O any](sentinels ...error) func(*testing.T, O, O, error, string) {
	return func(t *testing.T, _, _ O, err error, expectedErrMsg string) {
		t.Helper()

		require.Error(t, err)
		for _, sentinel := range sentinels {
			assert.NotErrorIs(t, err, sentinel)
		}
		assert.Contains(t, err.Error(), expectedErrMsg)
	}
}

func emptyEnvSetup(_ *bun.DB, _ sqlmock.Sqlmock) struct{} {
	return struct{}{}
}

func strPtr(s string) *string {
	return &s
}

func boolPtr(b bool) *bool {
	return &b
}

func newRepositoryMockDB(t *testing.T) (*bun.DB, sqlmock.Sqlmock) {
	t.Helper()

	sqlDB, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })

	return bun.NewDB(sqlDB, pgdialect.New()), mock
}
