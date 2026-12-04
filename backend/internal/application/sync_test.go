package application_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"go.uber.org/mock/gomock"

	"github.com/totokunaga/lumei/backend/internal/application"
	"github.com/totokunaga/lumei/backend/internal/mock"
)

// test/integration covers pushing and pulling, the conflict rules, and the
// validation. These cases cover what it can't produce: a request without a
// principal, the repository failing at each read and write of a push, and
// running out of numbers for a category's name.

// applyFunc is the callback SyncRepository.Apply runs in its transaction.
type applyFunc = func(context.Context, application.SyncWriter) error

type syncMocks struct {
	records *mock.MockSyncRepository
	writer  *mock.MockSyncWriter
}

func newSyncTestEnv(ctrl *gomock.Controller) syncMocks {
	m := syncMocks{records: mock.NewMockSyncRepository(ctrl), writer: mock.NewMockSyncWriter(ctrl)}
	// A push runs its writes through the writer, as the repository's transaction would.
	m.records.EXPECT().Apply(gomock.Any(), gomock.Any(), gomock.Any()).
		DoAndReturn(func(ctx context.Context, _ uuid.UUID, fn applyFunc) error { return fn(ctx, m.writer) }).
		AnyTimes()
	return m
}

// syncInput is a request: whether it is signed in, and the rows it pushes.
type syncInput struct {
	signedIn bool
	rows     []application.SyncRow
}

var syncNow = time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC)

// syncUserID is the signed-in user.
var syncUserID = uuid.MustParse("0199a6c5-3f4e-7c2a-9b1d-5e8f2a4c6d00")

// syncContext returns the request's context, with a principal when signed in.
func syncContext(ctx context.Context, signedIn bool) context.Context {
	if !signedIn {
		return ctx
	}
	return application.WithPrincipal(ctx, application.Principal{User: application.User{ID: syncUserID}})
}

var errSyncDB = errors.New("connection reset")

// noneStored makes the writer find no stored row of any table.
func noneStored(m syncMocks) {
	m.writer.EXPECT().FindAll(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(map[string]application.StoredRow{}, nil).AnyTimes()
}

func TestSyncUsecase_Push(t *testing.T) {
	t.Parallel()

	const expenseCategoryID = "0199a6c5-3f4e-7c2a-9b1d-5e8f2a4c6d02"
	expense := application.SyncRow{
		ID:        "0199a6c5-3f4e-7c2a-9b1d-5e8f2a4c6d01",
		UpdatedAt: syncNow.UnixMilli(),
		Record: application.ExpenseRecord{
			Amount: 1200, CategoryID: expenseCategoryID, Date: "2026-11-05", SpentAt: 1,
		},
	}

	category := application.SyncRow{
		ID:        "0199a6c5-3f4e-7c2a-9b1d-5e8f2a4c6d03",
		UpdatedAt: syncNow.UnixMilli(),
		Record:    application.CategoryRecord{Name: "Coffee", Emoji: "☕"},
	}

	deletedAt := syncNow.UnixMilli()
	deletedCategory := category
	deletedCategory.DeletedAt = &deletedAt

	// expenseCategory is the expense's category, deleted before the expense
	// reached the API.
	expenseCategory := deletedCategory
	expenseCategory.ID = expenseCategoryID

	tests := []testUseCaseInput[syncInput, []application.PushResult, syncMocks]{
		{
			name:       "ErrUnauthenticated without a principal",
			input:      syncInput{rows: []application.SyncRow{expense}},
			assertFunc: assertSentinelError[[]application.PushResult](application.ErrUnauthenticated),
		},
		{
			name:  "wraps a failure to find the stored rows",
			input: syncInput{signedIn: true, rows: []application.SyncRow{expense}},
			setupMocks: func(m syncMocks) {
				m.writer.EXPECT().FindAll(gomock.Any(), application.TableExpenses, []string{expense.ID}).
					Return(nil, errSyncDB)
			},
			expectedErrMsg: "failed to find the stored expenses",
			assertFunc:     assertError[[]application.PushResult],
		},
		{
			name:  "wraps a failure to save the row",
			input: syncInput{signedIn: true, rows: []application.SyncRow{expense}},
			setupMocks: func(m syncMocks) {
				noneStored(m)
				m.writer.EXPECT().Save(gomock.Any(), expense).Return(errSyncDB)
			},
			expectedErrMsg: "failed to save expenses",
			assertFunc:     assertError[[]application.PushResult],
		},
		{
			name:  "wraps a failure to check a category's name (BR-CAT-04)",
			input: syncInput{signedIn: true, rows: []application.SyncRow{category}},
			setupMocks: func(m syncMocks) {
				noneStored(m)
				m.writer.EXPECT().CategoryNamesTaken(gomock.Any(), []string{"Coffee"}, category.ID).
					Return(nil, errSyncDB)
			},
			// The error leaves out the name, because the API logs the error
			// (BR-NFR-02).
			expectedErrMsg: "failed to check a category name",
			assertFunc:     assertError[[]application.PushResult],
		},
		{
			name:  "fails when every number up to 1000 is taken (BR-CAT-04)",
			input: syncInput{signedIn: true, rows: []application.SyncRow{category}},
			setupMocks: func(m syncMocks) {
				noneStored(m)
				allTaken := func(_ context.Context, names []string, _ string) (map[string]bool, error) {
					taken := map[string]bool{}
					for _, name := range names {
						taken[name] = true
					}
					return taken, nil
				}
				// The name first, then "Coffee (2)" to "Coffee (999)" in one look-up.
				m.writer.EXPECT().CategoryNamesTaken(gomock.Any(), []string{"Coffee"}, category.ID).
					DoAndReturn(allTaken)
				m.writer.EXPECT().CategoryNamesTaken(gomock.Any(), gomock.Len(998), category.ID).
					DoAndReturn(allTaken)
			},
			expectedErrMsg: "no free number for the name of category " + category.ID,
			assertFunc:     assertError[[]application.PushResult],
		},
		{
			name:  "wraps a failure to check whether a deleted category is used (BR-CAT-05)",
			input: syncInput{signedIn: true, rows: []application.SyncRow{deletedCategory}},
			setupMocks: func(m syncMocks) {
				noneStored(m)
				m.writer.EXPECT().CategoriesInUse(gomock.Any(), []string{category.ID}).Return(nil, errSyncDB)
			},
			expectedErrMsg: "failed to check whether the deleted categories are used",
			assertFunc:     assertError[[]application.PushResult],
		},
		{
			name:  "wraps a failure to bring back the deleted category of an expense (BR-CAT-05)",
			input: syncInput{signedIn: true, rows: []application.SyncRow{expense}},
			setupMocks: func(m syncMocks) {
				m.writer.EXPECT().FindAll(gomock.Any(), application.TableExpenses, []string{expense.ID}).
					Return(map[string]application.StoredRow{}, nil)
				stored := application.StoredRow{Row: expenseCategory, UserID: syncUserID}
				m.writer.EXPECT().
					FindAll(gomock.Any(), application.TableCategories, []string{expenseCategoryID}).
					Return(map[string]application.StoredRow{expenseCategoryID: stored}, nil)
				m.writer.EXPECT().Save(gomock.Any(), expense).Return(nil)
				m.writer.EXPECT().CategoryNamesTaken(gomock.Any(), []string{"Coffee"}, expenseCategory.ID).
					Return(nil, errSyncDB)
			},
			expectedErrMsg: "failed to check a category name",
			assertFunc:     assertError[[]application.PushResult],
		},
	}

	runUseCaseTestCases(t, tests, newSyncTestEnv,
		func(ctx context.Context, m syncMocks, in syncInput) ([]application.PushResult, error) {
			syncer := application.NewSyncer(m.records, func() time.Time { return syncNow })
			return syncer.Push(syncContext(ctx, in.signedIn), in.rows)
		})
}

func TestSyncUsecase_Pull(t *testing.T) {
	t.Parallel()

	tests := []testUseCaseInput[syncInput, application.PullResult, syncMocks]{
		{
			name:       "ErrUnauthenticated without a principal",
			assertFunc: assertSentinelError[application.PullResult](application.ErrUnauthenticated),
		},
	}

	runUseCaseTestCases(t, tests, newSyncTestEnv,
		func(ctx context.Context, m syncMocks, in syncInput) (application.PullResult, error) {
			syncer := application.NewSyncer(m.records, func() time.Time { return syncNow })
			return syncer.Pull(syncContext(ctx, in.signedIn), 0)
		})
}
