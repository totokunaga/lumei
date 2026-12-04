package application

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

// This file holds the use case that syncs the records the app keeps on the
// device (BR-OFF-01 to BR-OFF-05).
// See docs/architecture/offline-sync.md for the protocol and conflict rules.

const (
	// MaxPushRows is the most rows one push may carry.
	MaxPushRows = 200
	// PullLimit is the most rows one pull returns.
	PullLimit = 500
	// MaxClockSkew is how far ahead of the API's clock a change may be dated
	// (BR-OFF-05), so a device whose clock is wrong can't win every conflict.
	MaxClockSkew = 5 * time.Minute
)

// The values a pushed row's fields can take. Validate enforces them, and
// api/index.yaml lists the same ones for the app; a test keeps the two equal.
var (
	// BigPurchaseSpreads are the ways the settings can spread big purchases
	// (BR-SET-05).
	BigPurchaseSpreads = []string{"daysLeft", "wholePeriod"}
	// RepeatUnits are the units a period's item can repeat in (BR-INC-07).
	RepeatUnits = []string{"day", "week", "month"}
)

// SyncTable names a synced table, as the device and the API both call it.
type SyncTable string

// The synced tables.
const (
	TableSettings      SyncTable = "settings"
	TableCategories    SyncTable = "categories"
	TablePeriods       SyncTable = "periods"
	TableIncomes       SyncTable = "incomes"
	TableFixedExpenses SyncTable = "fixed_expenses"
	TableSavingTargets SyncTable = "saving_targets"
	TableExpenses      SyncTable = "expenses"
	TableExtraIncomes  SyncTable = "extra_incomes"
)

// SyncRecord is the fields of one record, other than its sync columns. Its
// type says which table it belongs to.
type SyncRecord interface {
	// Table returns the record's table.
	Table() SyncTable
	// Validate returns an error if a field is missing or out of range.
	Validate() error
}

// SyncRow is one whole record, with its sync columns and its fields.
type SyncRow struct {
	// ID is a lower-case UUID made on the device.
	ID string
	// UpdatedAt is when the user made the change, in milliseconds since the
	// epoch by the device's clock (BR-OFF-05).
	UpdatedAt int64
	// DeletedAt is when the user deleted the record, or nil while it exists.
	DeletedAt *int64
	Record    SyncRecord
}

// StoredRow is a row as the API stores it.
type StoredRow struct {
	Row SyncRow
	// UserID is the owner.
	UserID uuid.UUID
	// ChangeSeq is the owner's change counter when the row last changed.
	ChangeSeq int64
}

// SettingsRecord is the account's settings. It is one row, and its ID is the
// user ID.
type SettingsRecord struct {
	Region            string
	Currency          string
	PeriodStartDay    int
	BigPurchaseSpread string
	SetupCompletedAt  int64
	// NextPeriodEnd is the end date of the next period a start-day change
	// chose (BR-PER-05), or nil.
	NextPeriodEnd *string
}

// CategoryRecord is a category (BR-CAT-01 to BR-CAT-03).
type CategoryRecord struct {
	Name       string
	Emoji      string
	Position   int
	ArchivedAt *int64
}

// PeriodRecord is a saving period (BR-PER-01). Dates are `YYYY-MM-DD`, both inclusive.
type PeriodRecord struct {
	StartDate string
	EndDate   string
}

// PeriodItem is an income or fixed expense item of a period (BR-INC-01,
// BR-INC-02). The two kinds have the same fields and rules.
type PeriodItem struct {
	PeriodID string
	Name     string
	Amount   int64
	Note     *string
	Position int
	// RepeatEvery, RepeatUnit, and RepeatFrom are all nil for an item counted
	// once in each period. Otherwise it is charged or paid on RepeatFrom, a
	// `YYYY-MM-DD` date, then every RepeatEvery (1 to 99) RepeatUnits after
	// it, a unit being `day`, `week`, or `month` (BR-INC-07).
	RepeatEvery *int
	RepeatUnit  *string
	RepeatFrom  *string
	// Icon is one emoji, never empty, or nil for the default 💰.
	Icon *string
}

// IncomeRecord is an income item of a period (BR-INC-01).
type IncomeRecord struct{ PeriodItem }

// FixedExpenseRecord is a fixed expense item of a period (BR-INC-02).
type FixedExpenseRecord struct{ PeriodItem }

// SavingTargetRecord is the saving target of a period (BR-TGT-01).
type SavingTargetRecord struct {
	PeriodID string
	Amount   int64
}

// ExpenseRecord is an expense (BR-EXP-01 to BR-EXP-05).
type ExpenseRecord struct {
	Amount        int64
	CategoryID    string
	Date          string
	SpentAt       int64
	IsBigPurchase bool
	Description   *string
	Latitude      *float64
	Longitude     *float64
}

// ExtraIncomeRecord is money that arrives unplanned on a day (BR-INC-06).
type ExtraIncomeRecord struct {
	Amount      int64
	Date        string
	ReceivedAt  int64
	Description *string
}

// PushOutcome is what happened to a pushed row.
type PushOutcome string

const (
	// OutcomeApplied means the API now has the change.
	OutcomeApplied PushOutcome = "applied"
	// OutcomeSuperseded means the API already has a newer change, or a
	// deletion. The device's next pull brings it.
	OutcomeSuperseded PushOutcome = "superseded"
	// OutcomeRejected means the row is invalid. Code says why.
	OutcomeRejected PushOutcome = "rejected"
)

// These codes say why the API rejected a pushed row.
const (
	// RejectInvalidRow means a field is missing or out of range.
	RejectInvalidRow = "invalid_row"
	// RejectNotOwned means the ID belongs to another user's record.
	RejectNotOwned = "not_owned"
	// RejectFutureChange means the change is dated more than MaxClockSkew
	// ahead of the API's clock (BR-OFF-05).
	RejectFutureChange = "future_change"
	// RejectCurrencyChange means the row changes the account currency (BR-SET-04).
	RejectCurrencyChange = "currency_change"
)

// PushResult is the outcome of one pushed row.
type PushResult struct {
	Table   SyncTable
	ID      string
	Outcome PushOutcome
	// Code says why the API rejected the row. It is empty for the other
	// outcomes.
	Code string
}

// PullResult is one page of a user's changes.
type PullResult struct {
	// Rows are the changed rows, oldest change first.
	Rows []SyncRow
	// Cursor is the change number to pull after next.
	Cursor int64
	// HasMore is true when more rows are waiting after Cursor.
	HasMore bool
}

// ErrTooManyRows is returned for a push of more than MaxPushRows rows.
var ErrTooManyRows = fmt.Errorf("a push carries at most %d rows", MaxPushRows)

// errInvalidRow is returned by Validate for a row that can't be stored.
var errInvalidRow = errors.New("invalid row")

// SyncWriter writes a user's records inside one push's transaction. Each of
// its reads sees every row it saved before the read.
type SyncWriter interface {
	// FindAll returns the stored rows of a table with the IDs, whoever owns
	// them, by ID. It leaves out the IDs that have no row.
	FindAll(ctx context.Context, table SyncTable, ids []string) (map[string]StoredRow, error)
	// Save stores the row as the user's next change, replacing any stored
	// version. The writer may hold the row back to write it together with
	// other rows of its table, so a failure to write it can come from a later
	// read or from the end of the push.
	Save(ctx context.Context, row SyncRow) error
	// CategoryNamesTaken returns which of the names another of the user's
	// categories has. It skips the category with exceptID and deleted
	// categories, and counts archived ones. The match ignores case and
	// surrounding spaces (BR-CAT-04).
	CategoryNamesTaken(ctx context.Context, names []string, exceptID string) (map[string]bool, error)
	// CategoriesInUse returns which of the categories any of the user's
	// expenses that aren't deleted has (BR-CAT-05).
	CategoriesInUse(ctx context.Context, ids []string) (map[string]bool, error)
}

// SyncRepository stores the users' synced records.
type SyncRepository interface {
	// Apply runs fn in one transaction that holds the user's change counter,
	// so concurrent pushes of one user are applied one after the other. A
	// non-nil error from fn rolls back every write.
	Apply(ctx context.Context, userID uuid.UUID, fn func(ctx context.Context, w SyncWriter) error) error
	// Changes returns up to limit of the user's rows changed after since,
	// oldest change first.
	Changes(ctx context.Context, userID uuid.UUID, since int64, limit int) ([]StoredRow, error)
}

// Syncer stores the device's changes and returns other devices' changes.
type Syncer interface {
	// Push stores the signed-in user's rows that win their conflicts and
	// returns each row's outcome, in order.
	Push(ctx context.Context, rows []SyncRow) ([]PushResult, error)
	// Pull returns the signed-in user's changes after since.
	Pull(ctx context.Context, since int64) (PullResult, error)
}

var _ Syncer = (*SyncUsecase)(nil)

// SyncUsecase implements Syncer.
type SyncUsecase struct {
	records SyncRepository
	now     func() time.Time
}

// NewSyncer creates a SyncUsecase. now is the API's clock.
func NewSyncer(records SyncRepository, now func() time.Time) *SyncUsecase {
	return &SyncUsecase{records: records, now: now}
}

// Push applies the rows in one transaction, so a failure stores none of them
// and the device pushes them all again (BR-OFF-03). Category deletions are
// applied after the push's other rows, so an expense deleted in the same push
// no longer keeps its category (BR-CAT-05).
func (u *SyncUsecase) Push(ctx context.Context, rows []SyncRow) ([]PushResult, error) {
	principal, ok := PrincipalFrom(ctx)
	if !ok {
		return nil, ErrUnauthenticated
	}
	if len(rows) > MaxPushRows {
		return nil, ErrTooManyRows
	}
	userID := principal.User.ID

	// The checks need no stored row, so they run before the transaction.
	latest := u.now().Add(MaxClockSkew).UnixMilli()
	results := make([]PushResult, len(rows))
	var checked []int
	for i, row := range rows {
		results[i] = PushResult{Table: row.Record.Table(), ID: row.ID}
		if code := check(row, userID, latest); code != "" {
			results[i].Outcome, results[i].Code = OutcomeRejected, code
		} else {
			checked = append(checked, i)
		}
	}

	others, deletions := applyOrder(rows, checked)
	err := u.records.Apply(ctx, userID, func(ctx context.Context, w SyncWriter) error {
		p, err := startPush(ctx, w, userID, rows, checked)
		if err != nil {
			return err
		}
		if err := p.applyAll(ctx, rows, others, results); err != nil {
			return err
		}
		if len(deletions) == 0 {
			return nil
		}
		if err := p.readCategoriesInUse(ctx, rows, deletions); err != nil {
			return err
		}
		return p.applyAll(ctx, rows, deletions, results)
	})
	if err != nil {
		return nil, fmt.Errorf("failed to apply the pushed rows: %w", err)
	}
	return results, nil
}

// applyOrder splits the indexes of the rows in the order to apply them: the
// category deletions, and every other row before them, each in the order
// pushed.
func applyOrder(rows []SyncRow, indexes []int) (others, deletions []int) {
	for _, i := range indexes {
		if _, ok := rows[i].Record.(CategoryRecord); ok && rows[i].DeletedAt != nil {
			deletions = append(deletions, i)
		} else {
			others = append(others, i)
		}
	}
	return others, deletions
}

// rowKey names a row of a synced table.
type rowKey struct {
	table SyncTable
	id    string
}

// pushState is what one push knows of the user's stored rows: the ones its
// rows can need, read before it applies any, and every row it saved since.
type pushState struct {
	w      SyncWriter
	userID uuid.UUID
	// stored is every stored row the push read or saved. The push never
	// reads a row's ChangeSeq, so a saved row's is left at 0.
	stored map[rowKey]StoredRow
	// inUse is which of the deleted categories an expense has (BR-CAT-05).
	inUse map[string]bool
}

// startPush reads, with one query per table, every stored row the rows at the
// indexes can need: the rows themselves, and the categories of their expenses,
// which an expense can bring back (BR-CAT-05).
func startPush(
	ctx context.Context,
	w SyncWriter,
	userID uuid.UUID,
	rows []SyncRow,
	indexes []int,
) (*pushState, error) {

	ids := map[SyncTable][]string{}
	// tables keeps the order the rows name them in, so the reads always run in
	// the same order.
	var tables []SyncTable
	need := func(table SyncTable, id string) {
		if _, ok := ids[table]; !ok {
			tables = append(tables, table)
		}
		ids[table] = append(ids[table], id)
	}
	for _, i := range indexes {
		row := rows[i]
		need(row.Record.Table(), row.ID)
		if expense, ok := row.Record.(ExpenseRecord); ok && row.DeletedAt == nil {
			need(TableCategories, expense.CategoryID)
		}
	}

	p := &pushState{w: w, userID: userID, stored: map[rowKey]StoredRow{}}
	for _, table := range tables {
		slices.Sort(ids[table])
		found, err := w.FindAll(ctx, table, slices.Compact(ids[table]))
		if err != nil {
			return nil, fmt.Errorf("failed to find the stored %s: %w", table, err)
		}
		for id, row := range found {
			p.stored[rowKey{table, id}] = row
		}
	}
	return p, nil
}

// readCategoriesInUse reads which of the categories the deletions at the
// indexes delete an expense still has. Every other row is applied by then, so
// the answer holds for all the deletions.
func (p *pushState) readCategoriesInUse(ctx context.Context, rows []SyncRow, deletions []int) error {
	ids := make([]string, 0, len(deletions))
	for _, i := range deletions {
		ids = append(ids, rows[i].ID)
	}
	inUse, err := p.w.CategoriesInUse(ctx, ids)
	if err != nil {
		return fmt.Errorf("failed to check whether the deleted categories are used: %w", err)
	}
	p.inUse = inUse
	return nil
}

// applyAll applies the checked rows at the indexes, in order, and records
// each one's outcome in results.
func (p *pushState) applyAll(ctx context.Context, rows []SyncRow, indexes []int, results []PushResult) error {
	for _, i := range indexes {
		outcome, code, err := p.apply(ctx, rows[i])
		if err != nil {
			return err
		}
		results[i].Outcome, results[i].Code = outcome, code
	}
	return nil
}

// apply stores one checked row if it wins its conflict.
func (p *pushState) apply(ctx context.Context, row SyncRow) (PushOutcome, string, error) {
	stored, found := p.stored[rowKey{row.Record.Table(), row.ID}]
	switch {
	case !found:
		// A new record.
	case stored.UserID != p.userID:
		return OutcomeRejected, RejectNotOwned, nil
	case changesCurrency(stored.Row, row):
		return OutcomeRejected, RejectCurrencyChange, nil
	case !Wins(row, stored.Row):
		return OutcomeSuperseded, "", nil
	}

	row = p.keepUsedCategory(row)
	if err := p.save(ctx, row); err != nil {
		return "", "", err
	}
	if err := p.reviveCategory(ctx, row); err != nil {
		return "", "", err
	}
	return OutcomeApplied, "", nil
}

// save stores the row, numbering a category's name first when another category
// has it (BR-CAT-04).
func (p *pushState) save(ctx context.Context, row SyncRow) error {
	row, err := uniqueCategoryName(ctx, p.w, row)
	if err != nil {
		return err
	}
	if err := p.w.Save(ctx, row); err != nil {
		return fmt.Errorf("failed to save %s %s: %w", row.Record.Table(), row.ID, err)
	}
	p.stored[rowKey{row.Record.Table(), row.ID}] = StoredRow{Row: row, UserID: p.userID}
	return nil
}

// keepUsedCategory turns the deletion of a category that an expense still has
// into an archive (BR-CAT-05, BR-CAT-03). This happens when another device
// recorded the expense before the deletion reached the API. The archive is
// dated when the user deleted the category, unless the category was archived
// already. Other rows are returned unchanged.
func (p *pushState) keepUsedCategory(row SyncRow) SyncRow {
	category, ok := row.Record.(CategoryRecord)
	if !ok || row.DeletedAt == nil || !p.inUse[row.ID] {
		return row
	}
	if category.ArchivedAt == nil {
		category.ArchivedAt = row.DeletedAt
	}
	row.Record, row.DeletedAt = category, nil
	return row
}

// reviveCategory restores, as archived, the deleted category of an expense that
// reaches the API after the deletion (BR-CAT-05). The expense's device recorded
// it before the device learned of the deletion. This is the one change that
// undoes a deletion, so the expense keeps its category. The category is stored
// as a new change, so every device pulls it back. Its name is numbered if
// another category has taken the name since (BR-CAT-04).
func (p *pushState) reviveCategory(ctx context.Context, row SyncRow) error {
	expense, ok := row.Record.(ExpenseRecord)
	if !ok || row.DeletedAt != nil {
		return nil
	}
	stored, found := p.stored[rowKey{TableCategories, expense.CategoryID}]
	if !found || stored.UserID != p.userID || stored.Row.DeletedAt == nil {
		return nil
	}
	revived := stored.Row
	// A row of the categories table always has a CategoryRecord.
	category, _ := revived.Record.(CategoryRecord)
	if category.ArchivedAt == nil {
		category.ArchivedAt = revived.DeletedAt
	}
	revived.Record, revived.DeletedAt = category, nil
	return p.save(ctx, revived)
}

// numberedName matches a name that already ends in a number, e.g. "Coffee (2)".
var numberedName = regexp.MustCompile(`^(.*\S) \((\d+)\)$`)

// maxNameNumber is one more than the highest number uniqueCategoryName tries.
const maxNameNumber = 1000

// uniqueCategoryName gives a category the next free number in its name when
// another of the user's categories already has the name, e.g. "Coffee (2)",
// so the one that syncs later is renamed (BR-CAT-04). Other rows, and
// deletions, are returned unchanged.
func uniqueCategoryName(ctx context.Context, w SyncWriter, row SyncRow) (SyncRow, error) {
	category, ok := row.Record.(CategoryRecord)
	if !ok || row.DeletedAt != nil {
		return row, nil
	}
	name := strings.TrimSpace(category.Name)
	free, err := freeCategoryName(ctx, w, row.ID, []string{name})
	if err == nil && free == "" {
		// Most names are free, so the numbered ones are looked up, all in one
		// go, only when the name is taken.
		free, err = freeCategoryName(ctx, w, row.ID, numberedNames(name))
	}
	if err != nil {
		return SyncRow{}, err
	}
	if free == "" {
		return SyncRow{}, fmt.Errorf("no free number for the name of category %s", row.ID)
	}
	category.Name = free
	row.Record = category
	return row, nil
}

// freeCategoryName returns the first of the names that no other category of
// the user has but the one with the ID, or "" when they are all taken.
func freeCategoryName(ctx context.Context, w SyncWriter, id string, names []string) (string, error) {
	taken, err := w.CategoryNamesTaken(ctx, names, id)
	if err != nil {
		// The names stay out of the error, which is logged (BR-NFR-02).
		return "", fmt.Errorf("failed to check a category name: %w", err)
	}
	for _, name := range names {
		if !taken[name] {
			return name, nil
		}
	}
	return "", nil
}

// numberedNames returns the names to try, in order, for a category whose name
// is taken: the name with each number from 2. A name that already ends in a
// number counts on from it: a taken "Coffee (2)" tries "Coffee (3)" first.
func numberedNames(name string) []string {
	base, next := name, 2
	if m := numberedName.FindStringSubmatch(name); m != nil {
		if n, err := strconv.Atoi(m[2]); err == nil && n < maxNameNumber {
			base, next = m[1], n+1
		}
	}
	names := make([]string, 0, maxNameNumber-next)
	for n := next; n < maxNameNumber; n++ {
		names = append(names, fmt.Sprintf("%s (%d)", base, n))
	}
	return names
}

// Pull returns up to PullLimit of the user's changes after since.
func (u *SyncUsecase) Pull(ctx context.Context, since int64) (PullResult, error) {
	principal, ok := PrincipalFrom(ctx)
	if !ok {
		return PullResult{}, ErrUnauthenticated
	}

	// Fetching one row more than the limit shows whether more rows are waiting.
	stored, err := u.records.Changes(ctx, principal.User.ID, since, PullLimit+1)
	if err != nil {
		return PullResult{}, fmt.Errorf("failed to read the changes: %w", err)
	}
	result := PullResult{Rows: make([]SyncRow, 0, min(len(stored), PullLimit)), Cursor: since}
	if len(stored) > PullLimit {
		stored, result.HasMore = stored[:PullLimit], true
	}
	for _, s := range stored {
		result.Rows = append(result.Rows, s.Row)
		result.Cursor = s.ChangeSeq
	}
	return result, nil
}

// Wins reports whether an incoming change replaces the stored version of a
// row, by the conflict rules every device applies too (BR-OFF-05):
//  1. A deletion wins over any edit, and a deleted row never changes back.
//  2. Otherwise the change with the later UpdatedAt wins.
//  3. On a tie, the stored version stays, so pushing again changes nothing.
func Wins(incoming, stored SyncRow) bool {
	if stored.DeletedAt != nil {
		return false
	}
	if incoming.DeletedAt != nil {
		return true
	}
	return incoming.UpdatedAt > stored.UpdatedAt
}

// check returns why a row must be rejected before it reaches the conflict
// rules, or "" if it may be stored.
func check(row SyncRow, userID uuid.UUID, latest int64) string {
	if !isID(row.ID) || row.UpdatedAt <= 0 || (row.DeletedAt != nil && *row.DeletedAt <= 0) {
		return RejectInvalidRow
	}
	if row.Record.Validate() != nil {
		return RejectInvalidRow
	}
	// The settings row's ID is its owner's ID.
	if row.Record.Table() == TableSettings && row.ID != userID.String() {
		return RejectNotOwned
	}
	if row.UpdatedAt > latest || (row.DeletedAt != nil && *row.DeletedAt > latest) {
		return RejectFutureChange
	}
	return ""
}

// changesCurrency reports whether a settings row changes the stored account
// currency, which can't change (BR-SET-04).
func changesCurrency(stored, incoming SyncRow) bool {
	before, ok := stored.Record.(SettingsRecord)
	if !ok {
		return false
	}
	after, ok := incoming.Record.(SettingsRecord)
	return ok && after.Currency != before.Currency
}

// Table implements SyncRecord.
func (SettingsRecord) Table() SyncTable { return TableSettings }

// Validate implements SyncRecord.
func (r SettingsRecord) Validate() error {
	return valid(r.Region != "" &&
		isCurrencyCode(r.Currency) &&
		r.PeriodStartDay >= 1 && r.PeriodStartDay <= 31 &&
		slices.Contains(BigPurchaseSpreads, r.BigPurchaseSpread) &&
		r.SetupCompletedAt > 0 &&
		(r.NextPeriodEnd == nil || isDate(*r.NextPeriodEnd)))
}

// Table implements SyncRecord.
func (CategoryRecord) Table() SyncTable { return TableCategories }

// Validate implements SyncRecord.
func (r CategoryRecord) Validate() error {
	return valid(strings.TrimSpace(r.Name) != "" &&
		r.Emoji != "" &&
		r.Position >= 0 &&
		(r.ArchivedAt == nil || *r.ArchivedAt > 0))
}

// Table implements SyncRecord.
func (PeriodRecord) Table() SyncTable { return TablePeriods }

// Validate implements SyncRecord.
func (r PeriodRecord) Validate() error {
	return valid(isDate(r.StartDate) && isDate(r.EndDate) && r.EndDate >= r.StartDate)
}

// Table implements SyncRecord.
func (IncomeRecord) Table() SyncTable { return TableIncomes }

// Table implements SyncRecord.
func (FixedExpenseRecord) Table() SyncTable { return TableFixedExpenses }

// Validate implements SyncRecord for IncomeRecord and FixedExpenseRecord.
func (r PeriodItem) Validate() error {
	return valid(isID(r.PeriodID) && strings.TrimSpace(r.Name) != "" && r.Amount >= 0 && r.Position >= 0 &&
		isRepeat(r.RepeatEvery, r.RepeatUnit, r.RepeatFrom) && isIcon(r.Icon))
}

// isIcon reports whether a period item's icon is nil, for the default 💰, or
// set and not empty, as a category's emoji is (BR-INC-01, BR-INC-02).
func isIcon(icon *string) bool {
	return icon == nil || *icon != ""
}

// isRepeat reports whether a period item's repeat fields are all nil, for
// once in each period, or all set to every 1 to 99 days, weeks, or months
// from a date (BR-INC-07).
func isRepeat(every *int, unit, from *string) bool {
	if every == nil && unit == nil && from == nil {
		return true
	}
	return every != nil && unit != nil && from != nil &&
		*every >= 1 && *every <= 99 &&
		slices.Contains(RepeatUnits, *unit) &&
		isDate(*from)
}

// Table implements SyncRecord.
func (SavingTargetRecord) Table() SyncTable { return TableSavingTargets }

// Validate implements SyncRecord.
func (r SavingTargetRecord) Validate() error {
	return valid(isID(r.PeriodID) && r.Amount >= 0)
}

// Table implements SyncRecord.
func (ExpenseRecord) Table() SyncTable { return TableExpenses }

// Validate implements SyncRecord.
func (r ExpenseRecord) Validate() error {
	// A location has both coordinates or neither (BR-EXP-04).
	located := r.Latitude != nil && r.Longitude != nil &&
		*r.Latitude >= -90 && *r.Latitude <= 90 &&
		*r.Longitude >= -180 && *r.Longitude <= 180
	unlocated := r.Latitude == nil && r.Longitude == nil
	return valid(r.Amount > 0 && // BR-EXP-08
		isID(r.CategoryID) &&
		isDate(r.Date) &&
		r.SpentAt > 0 &&
		(located || unlocated))
}

// Table implements SyncRecord.
func (ExtraIncomeRecord) Table() SyncTable { return TableExtraIncomes }

// Validate implements SyncRecord.
func (r ExtraIncomeRecord) Validate() error {
	return valid(r.Amount > 0 && isDate(r.Date) && r.ReceivedAt > 0) // BR-EXP-08
}

// valid returns errInvalidRow unless ok.
func valid(ok bool) error {
	if !ok {
		return errInvalidRow
	}
	return nil
}

// isID reports whether s is a UUID in lower-case canonical form, the form
// PostgreSQL returns it in, so a pulled ID always matches the pushed one.
func isID(s string) bool {
	id, err := uuid.Parse(s)
	return err == nil && id.String() == s
}

// isDate reports whether s is a real calendar date as `YYYY-MM-DD`.
func isDate(s string) bool {
	d, err := time.Parse(time.DateOnly, s)
	return err == nil && d.Format(time.DateOnly) == s
}

// isCurrencyCode reports whether s looks like an ISO 4217 code, e.g. `JPY`.
func isCurrencyCode(s string) bool {
	if len(s) != 3 {
		return false
	}
	for _, c := range s {
		if c < 'A' || c > 'Z' {
			return false
		}
	}
	return true
}
