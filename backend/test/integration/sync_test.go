package integration

import (
	"bytes"
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/totokunaga/lumei/backend/internal/interface/generated"
)

// sharedCasesDir holds the push cases that the app's fake sync server runs
// too (frontend/test/helpers/sync-server.test.ts), so the fake can't drift
// from the API unnoticed.
const sharedCasesDir = "../../testdata/sync"

// sharedPushFile is a file of push cases.
type sharedPushFile struct {
	Description string `json:"description"`
	// Defaults are the fields each row of a table starts with.
	Defaults map[string]syncRow `json:"defaults"`
	Cases    []sharedPushCase   `json:"cases"`
}

// sharedPushCase is one push and what it must do. Its rows name their IDs,
// e.g. "coffee", and each name stands for a new row ID; "user" stands for the
// user's ID. A time written {"after_now": ms} is that long after the API's
// clock.
type sharedPushCase struct {
	Name string `json:"name"`
	// Before are earlier pushes, each answered 200.
	Before [][]syncRow `json:"before"`
	// Push is the push to test.
	Push []syncRow `json:"push"`
	// Status is the push's response status, 200 when left out.
	Status int `json:"status"`
	// Error is the error code of a response other than 200.
	Error string `json:"error"`
	// Outcomes are the rows' outcomes, in order, as assertOutcomes takes them.
	Outcomes []string `json:"outcomes"`
	// Stored are fields of the rows stored after the push, by ID. A null row
	// is one not stored at all.
	Stored map[string]syncRow `json:"stored"`
}

// caseIDFields are the fields that hold a row ID.
var caseIDFields = map[string]bool{"id": true, "category_id": true, "period_id": true}

// caseRows turns the rows of a shared case into rows to push.
type caseRows struct {
	defaults map[string]syncRow
	userID   string
	ids      map[string]string
	now      int64
}

// id returns the row ID a name stands for.
func (c caseRows) id(name string) string {
	if name == "user" {
		return c.userID
	}
	if _, ok := c.ids[name]; !ok {
		c.ids[name] = newRowID()
	}
	return c.ids[name]
}

// fields returns the fields with their named IDs and times from the clock
// filled in.
func (c caseRows) fields(fields syncRow) syncRow {
	out := syncRow{}
	for field, value := range fields {
		switch v := value.(type) {
		case string:
			if caseIDFields[field] {
				value = c.id(v)
			}
		case map[string]any:
			value = c.now + int64(v["after_now"].(float64))
		}
		out[field] = value
	}
	return out
}

// rows returns the rows to push, each with its table's defaults.
func (c caseRows) rows(rows []syncRow) []syncRow {
	out := make([]syncRow, 0, len(rows))
	for _, row := range rows {
		full := syncRow{}
		maps.Copy(full, c.defaults[row["table"].(string)])
		maps.Copy(full, row)
		out = append(out, c.fields(full))
	}
	return out
}

// sharedPushCases reads the push cases of a file in sharedCasesDir. Each case
// pushes its earlier batches, then the push it tests, then pulls every change
// to check the stored rows.
func sharedPushCases(t *testing.T, file string) []testIntegrationInput {
	t.Helper()

	raw, err := os.ReadFile(filepath.Join(sharedCasesDir, file))
	require.NoError(t, err)
	var cases sharedPushFile
	decoder := json.NewDecoder(bytes.NewReader(raw))
	// A field the cases don't define fails the read, so a misspelled one can't go unnoticed.
	decoder.DisallowUnknownFields()
	require.NoError(t, decoder.Decode(&cases), file)
	require.NotEmpty(t, cases.Cases, file)

	tests := make([]testIntegrationInput, 0, len(cases.Cases))
	for _, c := range cases.Cases {
		status := cmp.Or(c.Status, http.StatusOK)
		tests = append(tests, testIntegrationInput{
			name: fmt.Sprintf("%d %s", status, c.Name),
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				rows := caseRows{
					defaults: cases.Defaults, userID: session.User.Id, ids: map[string]string{},
					now: time.Now().UnixMilli(),
				}
				for _, batch := range c.Before {
					push(t, ts, session.AccessToken, rows.rows(batch)...)
				}
				return pushReq(session.AccessToken, rows.rows(c.Push)...), func(t *testing.T, resp response) {
					t.Helper()

					if status == http.StatusOK {
						assertOutcomes(c.Outcomes...)(t, resp)
					} else {
						assertErrorCode(c.Error)(t, resp)
					}
					assertStoredRows(t, pull(t, ts, session.AccessToken, 0), rows, c.Stored)
				}
			},
			expectedStatus: status,
		})
	}
	return tests
}

// assertStoredRows requires the latest pulled version of each named row to
// have the wanted fields, or no row to be pulled for a null one.
func assertStoredRows(t *testing.T, got pulled, rows caseRows, want map[string]syncRow) {
	t.Helper()

	latest := map[string]syncRow{}
	for _, row := range got.Rows {
		latest[row["id"].(string)] = row
	}
	for name, fields := range want {
		row, found := latest[rows.id(name)]
		if fields == nil {
			assert.False(t, found, "%s is stored", name)
			continue
		}
		if !assert.True(t, found, "%s isn't stored", name) {
			continue
		}
		for field, value := range rows.fields(fields) {
			assert.EqualValues(t, value, row[field], "%s.%s", name, field)
		}
	}
}

// outcomes describes each push result as "applied", "superseded", or
// "rejected:<code>", in order.
func outcomes(results []generated.PushResult) []string {
	out := make([]string, 0, len(results))
	for _, r := range results {
		if r.Code != nil {
			out = append(out, string(r.Outcome)+":"+*r.Code)
		} else {
			out = append(out, string(r.Outcome))
		}
	}
	return out
}

// assertOutcomes builds an assertFunc requiring a push response with these
// outcomes, in order.
func assertOutcomes(want ...string) func(t *testing.T, resp response) {
	return func(t *testing.T, resp response) {
		t.Helper()

		if want == nil {
			want = []string{}
		}
		assert.Equal(t, want, outcomes(decode[generated.PushResponse](t, resp.body).Results))
	}
}

// expenseVersions returns an expense with an ID no other case uses, a later
// edit of it, and a deletion between the two.
func expenseVersions() (expense, edited, deleted syncRow) {
	expense = expenseSyncRow(newRowID(), newRowID(), syncBaseTime)
	edited = expense.with(syncRow{"amount": 1500, "updated_at": syncBaseTime + 1000})
	deleted = expense.with(syncRow{"updated_at": syncBaseTime + 500, "deleted_at": syncBaseTime + 500})
	return expense, edited, deleted
}

// pushThen builds the rows of a case and sends the earlier ones in their own
// pushes, as other syncs would. It then returns the push of the rest to test,
// with the outcomes that push must get. Building the rows per case keeps their
// IDs unique to it.
func pushThen(
	build func() (earlier [][]syncRow, rows []syncRow),
	want ...string,
) func(*testing.T, *TestServer) (req, func(*testing.T, response)) {

	return func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
		t.Helper()

		earlier, rows := build()
		session := newGoogleSession(t, ts)
		for _, batch := range earlier {
			push(t, ts, session.AccessToken, batch...)
		}
		return pushReq(session.AccessToken, rows...), assertOutcomes(want...)
	}
}

// pushCategoryBatches builds the rows of a case and sends each batch in its
// own push, as separate syncs would. It then pulls every change. It requires
// the latest version of the category with the ID that build returns to have
// want's fields (BR-CAT-05).
func pushCategoryBatches(
	build func() (batches [][]syncRow, categoryID string),
	want syncRow,
) func(*testing.T, *TestServer) (req, func(*testing.T, response)) {

	return func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
		t.Helper()

		session := newGoogleSession(t, ts)
		batches, id := build()
		for _, batch := range batches {
			push(t, ts, session.AccessToken, batch...)
		}
		return pullReq(session.AccessToken, 0), assertPulledRow(id, want)
	}
}

// assertPulledRow builds an assertFunc requiring the pulled row with the ID,
// whose latest version comes last, to have want's fields.
func assertPulledRow(id string, want syncRow) func(*testing.T, response) {
	return func(t *testing.T, resp response) {
		t.Helper()

		var got syncRow
		for _, row := range decodePull(t, resp.body).Rows {
			if row["id"] == id {
				got = row
			}
		}
		require.NotNil(t, got, "no row %s pulled", id)
		for field, value := range want {
			assert.EqualValues(t, value, got[field], field)
		}
	}
}

// usedCategory returns a category with an ID no other case uses, an expense
// in it, and the category's deletion, later than both.
func usedCategory() (category, expense, deleted syncRow) {
	category = namedCategory("Coffee", syncBaseTime)
	expense = expenseSyncRow(newRowID(), category["id"].(string), syncBaseTime)
	deleted = category.with(syncRow{"updated_at": syncBaseTime + 500, "deleted_at": syncBaseTime + 500})
	return category, expense, deleted
}

// namedCategory builds a category row with an ID no other case uses.
func namedCategory(name string, updatedAt int64) syncRow {
	return categorySyncRow(newRowID(), updatedAt).with(syncRow{"name": name})
}

// signedTokenOnly returns an access token that needs no database, for a case
// whose database is gone.
func signedTokenOnly(t *testing.T) string {
	t.Helper()

	return signAccessToken(t, validAccessToken(uniqueEmail()))
}

func TestPushChanges(t *testing.T) {
	t.Parallel()

	now := time.Now()
	tooLate := now.Add(10 * time.Minute).UnixMilli()
	soonEnough := now.Add(4 * time.Minute).UnixMilli()
	period := newRowID()
	// No case stores this expense as is. Every case that stores it changes its ID first.
	expense, _, _ := expenseVersions()
	// A new fixed expense charged every 2 weeks, with an ID no other row has (BR-INC-07).
	repeating := func() syncRow { return repeatingFixedExpenseSyncRow(newRowID(), period, syncBaseTime) }
	// A new income item paid every 2 weeks, with an ID no other row has (BR-INC-07).
	repeatingIncome := func() syncRow { return repeatingIncomeSyncRow(newRowID(), period, syncBaseTime) }

	// Each of these rows fails one validation rule. The API rejects each one
	// as invalid_row and never stores it.
	invalid := []syncRow{
		expense.with(syncRow{"id": newRowID(), "amount": 0}), // BR-EXP-08
		expense.with(syncRow{"id": newRowID(), "date": "2026-02-30"}),
		expense.with(syncRow{"id": newRowID(), "category_id": "not-a-uuid"}),
		expense.with(syncRow{"id": newRowID(), "longitude": nil, "latitude": 35.0}),
		expense.with(syncRow{"id": newRowID(), "latitude": 91.0}),
		expense.with(syncRow{"id": newRowID(), "spent_at": 0}),
		expense.with(syncRow{"id": "0196F35E-7A10-7C3E-9A51-8A3B6C1D2E4F"}), // upper case
		expense.with(syncRow{"id": newRowID(), "updated_at": 0}),
		expense.with(syncRow{"id": newRowID(), "deleted_at": -1}),
		categorySyncRow(newRowID(), syncBaseTime).with(syncRow{"name": "  "}),
		categorySyncRow(newRowID(), syncBaseTime).with(syncRow{"emoji": ""}),
		categorySyncRow(newRowID(), syncBaseTime).with(syncRow{"position": -1}),
		categorySyncRow(newRowID(), syncBaseTime).with(syncRow{"archived_at": 0}),
		periodSyncRow(newRowID(), syncBaseTime).with(syncRow{"end_date": "2026-10-24"}),
		periodSyncRow(newRowID(), syncBaseTime).with(syncRow{"start_date": "10/25/2026"}),
		incomeSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"name": ""}),
		incomeSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"amount": -1}),
		// An income item's repeat follows a fixed expense's rules (BR-INC-07).
		repeatingIncome().with(syncRow{"repeat_every": nil}),
		repeatingIncome().with(syncRow{"repeat_unit": "fortnight"}),
		repeatingIncome().with(syncRow{"repeat_every": 100}),
		repeatingIncome().with(syncRow{"repeat_from": "2026-02-30"}),
		fixedExpenseSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"period_id": ""}),
		// A repeat has all three fields or none (BR-INC-07).
		repeating().with(syncRow{"repeat_every": nil}),
		repeating().with(syncRow{"repeat_unit": nil}),
		repeating().with(syncRow{"repeat_from": nil}),
		repeating().with(syncRow{"repeat_unit": "fortnight"}),
		repeating().with(syncRow{"repeat_every": 0}),
		repeating().with(syncRow{"repeat_every": 100}),
		repeating().with(syncRow{"repeat_from": "2026-02-30"}),
		repeating().with(syncRow{"repeat_from": "Nov 3"}),
		// A set icon is never empty, like a category's emoji (BR-INC-01, BR-INC-02).
		incomeSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"icon": ""}),
		fixedExpenseSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"icon": ""}),
		savingTargetSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"amount": -1}),
		extraIncomeSyncRow(newRowID(), syncBaseTime).with(syncRow{"amount": 0}), // BR-EXP-08
		extraIncomeSyncRow(newRowID(), syncBaseTime).with(syncRow{"date": "2026-11-31"}),
		extraIncomeSyncRow(newRowID(), syncBaseTime).with(syncRow{"received_at": 0}),
	}
	invalidOutcomes := make([]string, len(invalid))
	for i := range invalid {
		invalidOutcomes[i] = "rejected:invalid_row"
	}

	tests := []testIntegrationInput{
		{
			name: "200 applies a new row of every table (BR-OFF-03)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				category := newRowID()
				return pushReq(session.AccessToken,
						settingsSyncRow(session.User.Id, syncBaseTime),
						categorySyncRow(category, syncBaseTime),
						periodSyncRow(period, syncBaseTime),
						incomeSyncRow(newRowID(), period, syncBaseTime),
						fixedExpenseSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"note": nil}),
						savingTargetSyncRow(newRowID(), period, syncBaseTime),
						expenseSyncRow(newRowID(), category, syncBaseTime),
						extraIncomeSyncRow(newRowID(), syncBaseTime),
					), assertAll(
						assertOutcomes(
							"applied", "applied", "applied", "applied", "applied", "applied", "applied",
							"applied",
						),
						func(t *testing.T, resp response) {
							t.Helper()

							results := decode[generated.PushResponse](t, resp.body).Results
							assert.Equal(t, "settings", results[0].Table)
							assert.Equal(t, session.User.Id, results[0].Id)
							assert.Equal(t, "expenses", results[6].Table)
						},
					)
			},
			expectedStatus: http.StatusOK,
		},
		{
			name:           "200 with no rows",
			prepare:        pushThen(func() ([][]syncRow, []syncRow) { return nil, nil }),
			expectedStatus: http.StatusOK,
			assertFunc:     assertOutcomes(),
		},
		{
			name: "200 superseded when the same row is pushed again, so a retry changes nothing (BR-OFF-03)",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				expense, _, _ := expenseVersions()
				return [][]syncRow{{expense}}, []syncRow{expense}
			}, "superseded"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 applied when the change is later than the stored one (BR-OFF-05)",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				expense, edited, _ := expenseVersions()
				return [][]syncRow{{expense}}, []syncRow{edited}
			}, "applied"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 superseded when the change is older than the stored one (BR-OFF-05)",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				expense, edited, _ := expenseVersions()
				return [][]syncRow{{edited}}, []syncRow{expense}
			}, "superseded"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 superseded on a tie, so the stored version stays",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				expense, _, _ := expenseVersions()
				return [][]syncRow{{expense}}, []syncRow{expense.with(syncRow{"amount": 9999})}
			}, "superseded"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 applied when a deletion is older than the stored edit: deleting wins (BR-OFF-05)",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				_, edited, deleted := expenseVersions()
				return [][]syncRow{{edited}}, []syncRow{deleted}
			}, "applied"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 superseded when an edit is later than the stored deletion: deleting wins (BR-OFF-05)",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				_, edited, deleted := expenseVersions()
				return [][]syncRow{{deleted}}, []syncRow{edited, deleted}
			}, "superseded", "superseded"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 later rows in one push see the earlier ones",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				expense, edited, _ := expenseVersions()
				return nil, []syncRow{expense, edited, expense}
			}, "applied", "applied", "superseded"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 applies a fixed expense repeating every 1 to 99 days, weeks, or months (BR-INC-07)",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				noRepeat := fixedExpenseSyncRow(newRowID(), period, syncBaseTime)
				noRepeat["repeat_every"], noRepeat["repeat_unit"], noRepeat["repeat_from"] = nil, nil, nil
				return nil, []syncRow{
					repeating().with(syncRow{"repeat_every": 1, "repeat_unit": "day"}),
					repeating(),
					repeating().with(syncRow{
						"repeat_every": 99, "repeat_unit": "month", "repeat_from": "2026-01-31",
					}),
					// The repeat fields sent as null, as this app version does without a repeat.
					noRepeat,
					// The repeat fields left out, as older app versions do.
					fixedExpenseSyncRow(newRowID(), period, syncBaseTime),
				}
			}, "applied", "applied", "applied", "applied", "applied"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 rejected invalid_row for every field out of range",
			prepare: pushThen(
				func() ([][]syncRow, []syncRow) { return nil, invalid }, invalidOutcomes...,
			),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 rejected invalid_row for invalid settings",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				settings := settingsSyncRow(session.User.Id, syncBaseTime)
				return pushReq(session.AccessToken,
						settings.with(syncRow{"region": ""}),
						settings.with(syncRow{"currency": "jpy"}),
						settings.with(syncRow{"currency": "YEN!"}),
						settings.with(syncRow{"period_start_day": 32}),
						settings.with(syncRow{"period_start_day": 0}),
						settings.with(syncRow{"big_purchase_spread": "sometimes"}),
						settings.with(syncRow{"setup_completed_at": 0}),
						settings.with(syncRow{"next_period_end": "2026-12-32"}),
					), assertOutcomes(
						"rejected:invalid_row", "rejected:invalid_row",
						"rejected:invalid_row", "rejected:invalid_row",
						"rejected:invalid_row", "rejected:invalid_row",
						"rejected:invalid_row", "rejected:invalid_row",
					)
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 rejected future_change more than 5 minutes ahead of the API's clock (BR-OFF-05)",
			prepare: pushThen(func() ([][]syncRow, []syncRow) {
				return nil, []syncRow{
					expense.with(syncRow{"id": newRowID(), "updated_at": tooLate}),
					expense.with(syncRow{"id": newRowID(), "deleted_at": tooLate}),
					expense.with(syncRow{"id": newRowID(), "updated_at": soonEnough}),
				}
			}, "rejected:future_change", "rejected:future_change", "applied"),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 rejected not_owned for another user's record (BR-ACC-02)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				expense, edited, deleted := expenseVersions()
				owner := newGoogleSession(t, ts)
				push(t, ts, owner.AccessToken, expense)
				other := newGoogleSession(t, ts)
				return pushReq(other.AccessToken,
						edited,
						deleted,
						settingsSyncRow(owner.User.Id, syncBaseTime),
					), func(t *testing.T, resp response) {
						t.Helper()

						notOwned := "rejected:not_owned"
						assertOutcomes(notOwned, notOwned, notOwned)(t, resp)
						// The owner's row is unchanged.
						rows := pull(t, ts, owner.AccessToken, 0).Rows
						assert.Equal(t, normalized(t, expense), rows)
					}
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 rejected currency_change, as the account currency can't change (BR-SET-04)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				settings := settingsSyncRow(session.User.Id, syncBaseTime)
				push(t, ts, session.AccessToken, settings)
				return pushReq(session.AccessToken,
					settings.with(syncRow{"currency": "USD", "updated_at": syncBaseTime + 1}),
					settings.with(syncRow{"period_start_day": 1, "updated_at": syncBaseTime + 2}),
				), assertOutcomes("rejected:currency_change", "applied")
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "400 invalid_request for more than 200 rows",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				rows := make([]syncRow, 201)
				for i := range rows {
					rows[i] = expense.with(syncRow{"id": newRowID()})
				}
				session := newGoogleSession(t, ts)
				return pushReq(session.AccessToken, rows...), assertErrorCode("invalid_request")
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name: "400 invalid_request for an unknown table",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				row := expense.with(syncRow{"table": "budgets"})
				return pushReq(newGoogleSession(t, ts).AccessToken, row), assertErrorCode("invalid_request")
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name: "400 invalid_request for a table that isn't a string",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				row := expense.with(syncRow{"table": 7})
				return pushReq(newGoogleSession(t, ts).AccessToken, row), assertErrorCode("invalid_request")
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name: "400 invalid_request for an amount that isn't an integer (BR-NFR-06)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				row := expense.with(syncRow{"amount": 12.5})
				return pushReq(newGoogleSession(t, ts).AccessToken, row), assertErrorCode("invalid_request")
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name: "400 invalid_request for a body that isn't JSON",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				r := pushReq(newGoogleSession(t, ts).AccessToken)
				r.rawBody = "{"
				return r, assertErrorCode("invalid_request")
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name: "401 without an access token",
			req: req{
				method: http.MethodPost, path: "/sync/push", body: map[string]any{"rows": []syncRow{}},
			},
			expectedStatus: http.StatusUnauthorized,
			assertFunc:     assertErrorCode("unauthenticated"),
		},
		{
			name:      "500 when the database goes away",
			setupFunc: useDisposableDatabase,
			prepare: func(t *testing.T, _ *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				expense, _, _ := expenseVersions()
				return pushReq(signedTokenOnly(t), expense), assertErrorCode("internal_error")
			},
			expectedStatus: http.StatusInternalServerError,
		},
	}

	runIntegrationTestCases(t, slices.Concat(tests, sharedPushCases(t, "category-names.json")))
}

func TestPullChanges(t *testing.T) {
	t.Parallel()

	tests := []testIntegrationInput{
		{
			name: "200 with nothing for a new user",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				return pullReq(newGoogleSession(t, ts).AccessToken, 0), assertBody(generated.PullResponse{
					Rows: []generated.SyncRow{}, Cursor: 0, HasMore: false,
				})
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 returns every table's rows as pushed, oldest change first (BR-OFF-03)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				period, category := newRowID(), newRowID()
				expense := expenseSyncRow(newRowID(), category, syncBaseTime)
				rows := []syncRow{
					settingsSyncRow(session.User.Id, syncBaseTime).
						with(syncRow{"next_period_end": "2026-12-31"}),
					categorySyncRow(category, syncBaseTime).with(syncRow{"archived_at": syncBaseTime}),
					periodSyncRow(period, syncBaseTime),
					incomeSyncRow(newRowID(), period, syncBaseTime),
					fixedExpenseSyncRow(newRowID(), period, syncBaseTime),
					savingTargetSyncRow(newRowID(), period, syncBaseTime),
					expense,
					expenseSyncRow(newRowID(), category, syncBaseTime).with(syncRow{
						"description": nil, "latitude": nil, "longitude": nil, "is_big_purchase": true,
					}),
					extraIncomeSyncRow(newRowID(), syncBaseTime),
				}
				push(t, ts, session.AccessToken, rows...)
				return pullReq(session.AccessToken, 0), func(t *testing.T, resp response) {
					t.Helper()

					// Fields sent as null, or left out, come back as null.
					rows[7] = rows[7].with(syncRow{})
					rows[7]["description"], rows[7]["latitude"], rows[7]["longitude"] = nil, nil, nil
					assert.Equal(t, pulled{Rows: normalized(t, rows...), Cursor: 9}, decodePull(t, resp.body))
				}
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 after the cursor returns only later changes: an edited row once, and deletions",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				expense, edited, _ := expenseVersions()
				other, _, _ := expenseVersions()
				push(t, ts, session.AccessToken, expense, other)
				cursor := pull(t, ts, session.AccessToken, 0).Cursor

				deleted := other.with(syncRow{"updated_at": syncBaseTime + 1, "deleted_at": syncBaseTime + 1})
				push(t, ts, session.AccessToken, edited, deleted)
				push(t, ts, session.AccessToken, edited) // superseded, so no new change
				return pullReq(session.AccessToken, cursor), assertBody(pulled{
					Rows: normalized(t, edited, deleted), Cursor: 4,
				})
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 returns a fixed expense's repeat as pushed, until an edit removes it (BR-INC-07)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				period := newRowID()
				repeating := repeatingFixedExpenseSyncRow(newRowID(), period, syncBaseTime)
				once := fixedExpenseSyncRow(newRowID(), period, syncBaseTime)
				stopping := repeatingFixedExpenseSyncRow(newRowID(), period, syncBaseTime)
				push(t, ts, session.AccessToken, repeating, once, stopping)

				edit := stopping.with(syncRow{"updated_at": syncBaseTime + 1})
				edit["repeat_every"], edit["repeat_unit"], edit["repeat_from"] = nil, nil, nil
				push(t, ts, session.AccessToken, edit)
				// A pulled row without a repeat leaves the repeat fields out.
				stopped := edit.with(syncRow{"repeat_every": nil, "repeat_unit": nil, "repeat_from": nil})
				return pullReq(session.AccessToken, 0), assertBody(pulled{
					Rows: normalized(t, repeating, once, stopped), Cursor: 4,
				})
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 returns an income item's note and repeat as pushed, until an edit clears (BR-INC-07)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				period := newRowID()
				salary := repeatingIncomeSyncRow(newRowID(), period, syncBaseTime)
				monthly := repeatingIncomeSyncRow(newRowID(), period, syncBaseTime).with(syncRow{
					"repeat_every": 1, "repeat_unit": "month", "repeat_from": "2026-01-31",
				})
				stopping := repeatingIncomeSyncRow(newRowID(), period, syncBaseTime)
				push(t, ts, session.AccessToken, salary, monthly, stopping)

				edit := stopping.with(syncRow{"updated_at": syncBaseTime + 1})
				edit["note"] = nil
				edit["repeat_every"], edit["repeat_unit"], edit["repeat_from"] = nil, nil, nil
				push(t, ts, session.AccessToken, edit)
				// A pulled row without a note or repeat leaves those fields out.
				stopped := edit.with(syncRow{
					"note": nil, "repeat_every": nil, "repeat_unit": nil, "repeat_from": nil,
				})
				return pullReq(session.AccessToken, 0), assertBody(pulled{
					Rows: normalized(t, salary, monthly, stopped), Cursor: 4,
				})
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 returns an item's icon as pushed, until an edit clears it (BR-INC-01, BR-INC-02)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				period := newRowID()
				rent := fixedExpenseSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"icon": "🏠"})
				family := fixedExpenseSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"icon": "👨‍👩‍👧"})
				salary := incomeSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"icon": "💼"})
				clearing := fixedExpenseSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"icon": "📺"})
				clearingIncome := incomeSyncRow(newRowID(), period, syncBaseTime).with(syncRow{"icon": "🏦"})
				push(t, ts, session.AccessToken, rent, family, salary, clearing, clearingIncome)

				cleared := clearing.with(syncRow{"updated_at": syncBaseTime + 1})
				cleared["icon"] = nil
				clearedIncome := clearingIncome.with(syncRow{"updated_at": syncBaseTime + 1})
				clearedIncome["icon"] = nil
				push(t, ts, session.AccessToken, cleared, clearedIncome)
				// A pulled row without an icon leaves the icon out.
				return pullReq(session.AccessToken, 0), assertBody(pulled{
					Rows: normalized(t, rent, family, salary,
						cleared.with(syncRow{"icon": nil}), clearedIncome.with(syncRow{"icon": nil})),
					Cursor: 7,
				})
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 archives instead of deleting a category an expense has (BR-CAT-05)",
			prepare: pushCategoryBatches(func() ([][]syncRow, string) {
				category, expense, deleted := usedCategory()
				return [][]syncRow{{category, expense}, {deleted}}, category["id"].(string)
			}, syncRow{"deleted_at": nil, "archived_at": syncBaseTime + 500, "name": "Coffee"}),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 keeps the archive date of an archived category an expense has (BR-CAT-05)",
			prepare: pushCategoryBatches(func() ([][]syncRow, string) {
				category, expense, deleted := usedCategory()
				at := syncBaseTime + 100
				archived := category.with(syncRow{"archived_at": at, "updated_at": at})
				gone := deleted.with(syncRow{"archived_at": at})
				return [][]syncRow{{category, expense}, {archived}, {gone}}, category["id"].(string)
			}, syncRow{"deleted_at": nil, "archived_at": syncBaseTime + 100}),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 deletes a category whose last expense is deleted in the same push (BR-CAT-05)",
			prepare: pushCategoryBatches(func() ([][]syncRow, string) {
				category, expense, deleted := usedCategory()
				at := syncBaseTime + 400
				expenseGone := expense.with(syncRow{"updated_at": at, "deleted_at": at})
				// The category's deletion comes first, but is applied after the expense's.
				return [][]syncRow{{category, expense}, {deleted, expenseGone}}, category["id"].(string)
			}, syncRow{"deleted_at": syncBaseTime + 500}),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 archives a category deleted in the push that records an expense in it (BR-CAT-05)",
			prepare: pushCategoryBatches(func() ([][]syncRow, string) {
				category, expense, deleted := usedCategory()
				// The expense comes last, but is applied before the deletion.
				return [][]syncRow{{category}, {deleted, expense}}, category["id"].(string)
			}, syncRow{"deleted_at": nil, "archived_at": syncBaseTime + 500}),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 returns once the last version of a row a push applied twice",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				expense, edited, _ := expenseVersions()
				push(t, ts, session.AccessToken, expense, edited)
				return pullReq(session.AccessToken, 0), assertBody(pulled{
					Rows: normalized(t, edited), Cursor: 2,
				})
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 brings back, archived, the deleted category of an expense pushed later (BR-CAT-05)",
			prepare: pushCategoryBatches(func() ([][]syncRow, string) {
				category, expense, deleted := usedCategory()
				return [][]syncRow{{category}, {deleted}, {expense}}, category["id"].(string)
			}, syncRow{"deleted_at": nil, "archived_at": syncBaseTime + 500, "name": "Coffee"}),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 numbers the name of a category brought back once another took it (BR-CAT-05)",
			prepare: pushCategoryBatches(func() ([][]syncRow, string) {
				category, expense, deleted := usedCategory()
				another := namedCategory("Coffee", syncBaseTime+600)
				return [][]syncRow{{category}, {deleted}, {another}, {expense}}, category["id"].(string)
			}, syncRow{"deleted_at": nil, "name": "Coffee (2)"}),
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 leaves another user's deleted category deleted (BR-ACC-02, BR-CAT-05)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				category, expense, deleted := usedCategory()
				owner := newGoogleSession(t, ts)
				push(t, ts, owner.AccessToken, category)
				push(t, ts, owner.AccessToken, deleted)
				other := newGoogleSession(t, ts)
				push(t, ts, other.AccessToken, expense)
				return pullReq(owner.AccessToken, 0),
					assertPulledRow(category["id"].(string), syncRow{"deleted_at": syncBaseTime + 500})
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 pages through more than 500 changes with has_more",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				expense, _, _ := expenseVersions()
				// The rows come from two tables, so each page holds rows of both.
				category := categorySyncRow(newRowID(), syncBaseTime)
				for batch := range 3 {
					rows := make([]syncRow, 200)
					for i := range rows {
						if batch == 0 {
							name := fmt.Sprintf("Category %d", i)
							rows[i] = category.with(syncRow{"id": newRowID(), "name": name})
						} else {
							rows[i] = expense.with(syncRow{"id": newRowID()})
						}
					}
					push(t, ts, session.AccessToken, rows...)
				}
				first := pull(t, ts, session.AccessToken, 0)
				require.Len(t, first.Rows, 500)
				require.True(t, first.HasMore)
				require.Equal(t, int64(500), first.Cursor)
				return pullReq(session.AccessToken, first.Cursor), func(t *testing.T, resp response) {
					t.Helper()

					second := decodePull(t, resp.body)
					assert.Len(t, second.Rows, 100)
					assert.False(t, second.HasMore)
					assert.Equal(t, int64(600), second.Cursor)
				}
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 gives concurrent pushes of one user distinct changes, so none is skipped",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				session := newGoogleSession(t, ts)
				expense, _, _ := expenseVersions()
				var wg sync.WaitGroup
				for range 5 {
					wg.Go(func() {
						rows := make([]syncRow, 20)
						for i := range rows {
							rows[i] = expense.with(syncRow{"id": newRowID()})
						}
						resp := do(t, ts, pushReq(session.AccessToken, rows...))
						assert.Equal(t, http.StatusOK, resp.status)
					})
				}
				wg.Wait()
				return pullReq(session.AccessToken, 0), func(t *testing.T, resp response) {
					t.Helper()

					got := decodePull(t, resp.body)
					assert.Len(t, got.Rows, 100)
					assert.Equal(t, int64(100), got.Cursor)
				}
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "200 never returns another user's rows (BR-ACC-02)",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				expense, _, _ := expenseVersions()
				push(t, ts, newGoogleSession(t, ts).AccessToken, expense)
				return pullReq(newGoogleSession(t, ts).AccessToken, 0), assertBody(pulled{Rows: []syncRow{}})
			},
			expectedStatus: http.StatusOK,
		},
		{
			name: "400 invalid_request without since",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				r := pullReq(newGoogleSession(t, ts).AccessToken, 0)
				r.path = "/sync/pull"
				return r, assertErrorCode("invalid_request")
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name: "400 invalid_request for a since that isn't a number",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				r := pullReq(newGoogleSession(t, ts).AccessToken, 0)
				r.path = "/sync/pull?since=latest"
				return r, assertErrorCode("invalid_request")
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name: "400 invalid_request for a negative since",
			prepare: func(t *testing.T, ts *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				return pullReq(newGoogleSession(t, ts).AccessToken, -1), assertErrorCode("invalid_request")
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:           "401 without an access token",
			req:            req{method: http.MethodGet, path: "/sync/pull?since=0"},
			expectedStatus: http.StatusUnauthorized,
			assertFunc:     assertErrorCode("unauthenticated"),
		},
		{
			name:      "500 when the database goes away",
			setupFunc: useDisposableDatabase,
			prepare: func(t *testing.T, _ *TestServer) (req, func(*testing.T, response)) {
				t.Helper()

				return pullReq(signedTokenOnly(t), 0), assertErrorCode("internal_error")
			},
			expectedStatus: http.StatusInternalServerError,
		},
	}

	runIntegrationTestCases(t, tests)
}
