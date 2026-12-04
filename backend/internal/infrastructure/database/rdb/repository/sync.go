package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/uptrace/bun"

	"github.com/totokunaga/lumei/backend/internal/application"
)

var (
	_ application.SyncRepository = (*SyncRepository)(nil)
	_ application.SyncWriter     = (*syncWriter)(nil)
)

// syncBase is the sync columns every synced table has.
type syncBase struct {
	ID        string    `bun:"id,pk"`
	UserID    uuid.UUID `bun:"user_id"`
	UpdatedAt int64     `bun:"updated_at"`
	DeletedAt *int64    `bun:"deleted_at"`
	ChangeSeq int64     `bun:"change_seq"`
}

// base returns the sync columns, so every table model gets it by embedding.
func (b *syncBase) base() *syncBase { return b }

// syncModel is a row of the synced table whose records are R.
type syncModel[R application.SyncRecord] interface {
	base() *syncBase
	// record returns the row's fields other than the sync columns.
	record() R
	// setRecord sets those fields from r.
	setRecord(r R) error
}

type settingsModel struct {
	bun.BaseModel `bun:"table:settings"`
	syncBase

	Region            string `bun:"region"`
	Currency          string `bun:"currency"`
	PeriodStartDay    int    `bun:"period_start_day"`
	BigPurchaseSpread string `bun:"big_purchase_spread"`
	SetupCompletedAt  int64  `bun:"setup_completed_at"`
	// NextPeriodEnd is a date column, or null.
	NextPeriodEnd *time.Time `bun:"next_period_end,type:date"`
}

func (m *settingsModel) record() application.SettingsRecord {
	return application.SettingsRecord{
		Region:            m.Region,
		Currency:          m.Currency,
		PeriodStartDay:    m.PeriodStartDay,
		BigPurchaseSpread: m.BigPurchaseSpread,
		SetupCompletedAt:  m.SetupCompletedAt,
		NextPeriodEnd:     formatOptionalDate(m.NextPeriodEnd),
	}
}

func (m *settingsModel) setRecord(r application.SettingsRecord) error {
	nextEnd, err := parseOptionalDate(r.NextPeriodEnd)
	if err != nil {
		return err
	}
	*m = settingsModel{
		syncBase: m.syncBase, Region: r.Region, Currency: r.Currency, PeriodStartDay: r.PeriodStartDay,
		BigPurchaseSpread: r.BigPurchaseSpread, SetupCompletedAt: r.SetupCompletedAt,
		NextPeriodEnd: nextEnd,
	}
	return nil
}

type categoryModel struct {
	bun.BaseModel `bun:"table:categories"`
	syncBase

	Name       string `bun:"name"`
	Emoji      string `bun:"emoji"`
	Position   int    `bun:"position"`
	ArchivedAt *int64 `bun:"archived_at"`
}

func (m *categoryModel) record() application.CategoryRecord {
	return application.CategoryRecord{
		Name: m.Name, Emoji: m.Emoji, Position: m.Position, ArchivedAt: m.ArchivedAt,
	}
}

//nolint:unparam // syncModel's other tables can fail
func (m *categoryModel) setRecord(r application.CategoryRecord) error {
	*m = categoryModel{
		syncBase: m.syncBase, Name: r.Name, Emoji: r.Emoji, Position: r.Position, ArchivedAt: r.ArchivedAt,
	}
	return nil
}

type periodModel struct {
	bun.BaseModel `bun:"table:periods"`
	syncBase

	StartDate time.Time `bun:"start_date,type:date"`
	EndDate   time.Time `bun:"end_date,type:date"`
}

func (m *periodModel) record() application.PeriodRecord {
	return application.PeriodRecord{StartDate: formatDate(m.StartDate), EndDate: formatDate(m.EndDate)}
}

func (m *periodModel) setRecord(r application.PeriodRecord) error {
	start, err := parseDate(r.StartDate)
	if err != nil {
		return err
	}
	end, err := parseDate(r.EndDate)
	if err != nil {
		return err
	}
	*m = periodModel{syncBase: m.syncBase, StartDate: start, EndDate: end}
	return nil
}

// periodItemColumns are the columns of a period's income or fixed expense
// item, which have the same fields.
type periodItemColumns struct {
	PeriodID    string  `bun:"period_id"`
	Name        string  `bun:"name"`
	Amount      int64   `bun:"amount"`
	Note        *string `bun:"note"`
	Position    int     `bun:"position"`
	RepeatEvery *int    `bun:"repeat_every"`
	RepeatUnit  *string `bun:"repeat_unit"`
	// RepeatFrom is a date column, or null.
	RepeatFrom *time.Time `bun:"repeat_from,type:date"`
	Icon       *string    `bun:"icon"`
}

func (c *periodItemColumns) item() application.PeriodItem {
	return application.PeriodItem{
		PeriodID: c.PeriodID, Name: c.Name, Amount: c.Amount, Note: c.Note, Position: c.Position,
		RepeatEvery: c.RepeatEvery, RepeatUnit: c.RepeatUnit, RepeatFrom: formatOptionalDate(c.RepeatFrom),
		Icon: c.Icon,
	}
}

func (c *periodItemColumns) setItem(i application.PeriodItem) error {
	repeatFrom, err := parseOptionalDate(i.RepeatFrom)
	if err != nil {
		return err
	}
	*c = periodItemColumns{
		PeriodID: i.PeriodID, Name: i.Name, Amount: i.Amount, Note: i.Note, Position: i.Position,
		RepeatEvery: i.RepeatEvery, RepeatUnit: i.RepeatUnit, RepeatFrom: repeatFrom, Icon: i.Icon,
	}
	return nil
}

type incomeModel struct {
	bun.BaseModel `bun:"table:incomes"`
	syncBase
	periodItemColumns
}

func (m *incomeModel) record() application.IncomeRecord {
	return application.IncomeRecord{PeriodItem: m.item()}
}

func (m *incomeModel) setRecord(r application.IncomeRecord) error { return m.setItem(r.PeriodItem) }

type fixedExpenseModel struct {
	bun.BaseModel `bun:"table:fixed_expenses"`
	syncBase
	periodItemColumns
}

func (m *fixedExpenseModel) record() application.FixedExpenseRecord {
	return application.FixedExpenseRecord{PeriodItem: m.item()}
}

func (m *fixedExpenseModel) setRecord(r application.FixedExpenseRecord) error {
	return m.setItem(r.PeriodItem)
}

type savingTargetModel struct {
	bun.BaseModel `bun:"table:saving_targets"`
	syncBase

	PeriodID string `bun:"period_id"`
	Amount   int64  `bun:"amount"`
}

func (m *savingTargetModel) record() application.SavingTargetRecord {
	return application.SavingTargetRecord{PeriodID: m.PeriodID, Amount: m.Amount}
}

//nolint:unparam // syncModel's other tables can fail
func (m *savingTargetModel) setRecord(r application.SavingTargetRecord) error {
	*m = savingTargetModel{syncBase: m.syncBase, PeriodID: r.PeriodID, Amount: r.Amount}
	return nil
}

type expenseModel struct {
	bun.BaseModel `bun:"table:expenses"`
	syncBase

	Amount        int64     `bun:"amount"`
	CategoryID    string    `bun:"category_id"`
	Date          time.Time `bun:"date,type:date"`
	SpentAt       int64     `bun:"spent_at"`
	IsBigPurchase bool      `bun:"is_big_purchase"`
	Description   *string   `bun:"description"`
	Latitude      *float64  `bun:"latitude"`
	Longitude     *float64  `bun:"longitude"`
}

func (m *expenseModel) record() application.ExpenseRecord {
	return application.ExpenseRecord{
		Amount:        m.Amount,
		CategoryID:    m.CategoryID,
		Date:          formatDate(m.Date),
		SpentAt:       m.SpentAt,
		IsBigPurchase: m.IsBigPurchase,
		Description:   m.Description,
		Latitude:      m.Latitude,
		Longitude:     m.Longitude,
	}
}

func (m *expenseModel) setRecord(r application.ExpenseRecord) error {
	date, err := parseDate(r.Date)
	if err != nil {
		return err
	}
	*m = expenseModel{
		syncBase: m.syncBase, Amount: r.Amount, CategoryID: r.CategoryID, Date: date, SpentAt: r.SpentAt,
		IsBigPurchase: r.IsBigPurchase, Description: r.Description,
		Latitude: r.Latitude, Longitude: r.Longitude,
	}
	return nil
}

type extraIncomeModel struct {
	bun.BaseModel `bun:"table:extra_incomes"`
	syncBase

	Amount      int64     `bun:"amount"`
	Date        time.Time `bun:"date,type:date"`
	ReceivedAt  int64     `bun:"received_at"`
	Description *string   `bun:"description"`
}

func (m *extraIncomeModel) record() application.ExtraIncomeRecord {
	return application.ExtraIncomeRecord{
		Amount: m.Amount, Date: formatDate(m.Date), ReceivedAt: m.ReceivedAt, Description: m.Description,
	}
}

func (m *extraIncomeModel) setRecord(r application.ExtraIncomeRecord) error {
	date, err := parseDate(r.Date)
	if err != nil {
		return err
	}
	*m = extraIncomeModel{
		syncBase: m.syncBase, Amount: r.Amount, Date: date, ReceivedAt: r.ReceivedAt,
		Description: r.Description,
	}
	return nil
}

// syncTable reads and writes one synced table.
type syncTable interface {
	// name returns the table's name.
	name() application.SyncTable
	// find returns the stored row with the ID, or ErrNotFound.
	find(ctx context.Context, db bun.IDB, id string) (application.StoredRow, error)
	// upsert inserts the row with the sync columns of base, or replaces the
	// stored row with the ID if base's user owns it. It returns how many rows
	// it changed.
	upsert(ctx context.Context, db bun.IDB, base syncBase, record application.SyncRecord) (int64, error)
	// changes returns up to limit of the user's rows changed after since,
	// oldest change first.
	changes(
		ctx context.Context,
		db bun.IDB,
		userID uuid.UUID,
		since int64,
		limit int,
	) ([]application.StoredRow, error)
}

// tableOf is the syncTable of the model T, whose records are R.
type tableOf[T any, R application.SyncRecord, P interface {
	*T
	syncModel[R]
}] struct{}

// syncTableOf returns the syncTable of the model T, whose records are R.
func syncTableOf[T any, R application.SyncRecord, P interface {
	*T
	syncModel[R]
}]() syncTable {

	return tableOf[T, R, P]{}
}

// syncTables are the synced tables, in the order a pull reads them.
var syncTables = []syncTable{
	syncTableOf[settingsModel, application.SettingsRecord](),
	syncTableOf[categoryModel, application.CategoryRecord](),
	syncTableOf[periodModel, application.PeriodRecord](),
	syncTableOf[incomeModel, application.IncomeRecord](),
	syncTableOf[fixedExpenseModel, application.FixedExpenseRecord](),
	syncTableOf[savingTargetModel, application.SavingTargetRecord](),
	syncTableOf[expenseModel, application.ExpenseRecord](),
	syncTableOf[extraIncomeModel, application.ExtraIncomeRecord](),
}

// tableNamed returns the synced table with the name.
func tableNamed(name application.SyncTable) (syncTable, error) {
	for _, t := range syncTables {
		if t.name() == name {
			return t, nil
		}
	}
	return nil, fmt.Errorf("unknown table %q", name)
}

// name implements syncTable. A record type names its table.
func (tableOf[T, R, P]) name() application.SyncTable {
	var r R
	return r.Table()
}

// find implements syncTable.
func (t tableOf[T, R, P]) find(ctx context.Context, db bun.IDB, id string) (application.StoredRow, error) {
	m := P(new(T))
	err := db.NewSelect().Model(m).Where("id = ?", id).Scan(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return application.StoredRow{}, fmt.Errorf("no %s %s: %w", t.name(), id, application.ErrNotFound)
	}
	if err != nil {
		return application.StoredRow{}, fmt.Errorf("failed to select %s %s: %w", t.name(), id, err)
	}
	return toStored[R](m), nil
}

// upsert implements syncTable. It never replaces another user's row: such
// a save changes no row.
func (tableOf[T, R, P]) upsert(
	ctx context.Context,
	db bun.IDB,
	base syncBase,
	record application.SyncRecord,
) (int64, error) {

	r, ok := record.(R)
	if !ok {
		return 0, fmt.Errorf("unknown record type %T", record)
	}
	m := P(new(T))
	*m.base() = base
	if err := m.setRecord(r); err != nil {
		return 0, err
	}
	res, err := db.NewInsert().
		Model(m).
		On("CONFLICT (id) DO UPDATE").
		Where("?TableAlias.user_id = EXCLUDED.user_id").
		// The row is stored as sent, so there is nothing to read back.
		Returning("NULL").
		Exec(ctx)
	if err != nil {
		return 0, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("failed to count the upserted rows: %w", err)
	}
	return n, nil
}

// changes implements syncTable.
func (tableOf[T, R, P]) changes(
	ctx context.Context,
	db bun.IDB,
	userID uuid.UUID,
	since int64,
	limit int,
) ([]application.StoredRow, error) {

	var models []T
	err := db.NewSelect().
		Model(&models).
		Where("user_id = ?", userID).
		Where("change_seq > ?", since).
		Order("change_seq").
		Limit(limit).
		Scan(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to select the changes: %w", err)
	}
	rows := make([]application.StoredRow, 0, len(models))
	for i := range models {
		rows = append(rows, toStored[R](P(&models[i])))
	}
	return rows, nil
}

// toStored converts a scanned model to the row it stores.
func toStored[R application.SyncRecord](m syncModel[R]) application.StoredRow {
	b := m.base()
	return application.StoredRow{
		Row: application.SyncRow{
			ID: b.ID, UpdatedAt: b.UpdatedAt, DeletedAt: b.DeletedAt, Record: m.record(),
		},
		UserID:    b.UserID,
		ChangeSeq: b.ChangeSeq,
	}
}

// SyncRepository implements application.SyncRepository on PostgreSQL.
type SyncRepository struct {
	db bun.IDB
}

// NewSyncRepository creates a SyncRepository.
func NewSyncRepository(db bun.IDB) *SyncRepository {
	return &SyncRepository{db: db}
}

// Apply locks the user's row in sync_state, creating it on the first push,
// runs fn, and stores the counter fn advanced, all in one transaction.
func (r *SyncRepository) Apply(
	ctx context.Context,
	userID uuid.UUID,
	fn func(ctx context.Context, w application.SyncWriter) error,
) error {

	err := r.db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		_, err := tx.NewRaw(
			"INSERT INTO sync_state (user_id) VALUES (?) ON CONFLICT DO NOTHING", userID,
		).Exec(ctx)
		if sqlState(err) == foreignKeyViolation {
			// The account was deleted after the access token was issued (BR-ACC-05).
			return fmt.Errorf("failed to create the change counter: %w", application.ErrAccountGone)
		}
		if err != nil {
			return fmt.Errorf("failed to create the change counter: %w", err)
		}
		var seq int64
		err = tx.NewRaw(
			"SELECT change_seq FROM sync_state WHERE user_id = ? FOR UPDATE", userID,
		).Scan(ctx, &seq)
		if err != nil {
			return fmt.Errorf("failed to lock the change counter: %w", err)
		}

		w := &syncWriter{tx: tx, userID: userID, seq: seq}
		if err := fn(ctx, w); err != nil {
			return err
		}
		if w.seq == seq {
			return nil
		}
		_, err = tx.NewRaw("UPDATE sync_state SET change_seq = ? WHERE user_id = ?", w.seq, userID).Exec(ctx)
		if err != nil {
			return fmt.Errorf("failed to advance the change counter: %w", err)
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("failed to apply the changes: %w", err)
	}
	return nil
}

// pullSnapshot makes every statement of a pull's transaction see the database
// at one moment. A read-only transaction never fails to serialize at this
// level, so a pull needs no retry.
var pullSnapshot = &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true}

// Changes reads up to limit changed rows from each table and merges them.
// The change numbers are unique per user across tables, so the first limit
// rows of the merge are exactly the user's next limit changes. The tables are
// read in one snapshot: a push that commits between two of the reads would
// otherwise number rows below the returned cursor that the pull missed.
func (r *SyncRepository) Changes(
	ctx context.Context,
	userID uuid.UUID,
	since int64,
	limit int,
) ([]application.StoredRow, error) {

	var rows []application.StoredRow
	err := r.db.RunInTx(ctx, pullSnapshot, func(ctx context.Context, tx bun.Tx) error {
		for _, t := range syncTables {
			got, err := t.changes(ctx, tx, userID, since, limit)
			if err != nil {
				return err
			}
			rows = append(rows, got...)
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("failed to read the changes: %w", err)
	}
	slices.SortFunc(rows, func(a, b application.StoredRow) int { return int(a.ChangeSeq - b.ChangeSeq) })
	if len(rows) > limit {
		rows = rows[:limit]
	}
	return rows, nil
}

// syncWriter writes inside Apply's transaction, numbering each saved row
// with the user's next change.
type syncWriter struct {
	tx     bun.Tx
	userID uuid.UUID
	// seq is the user's last change number, advanced by every Save.
	seq int64
}

// Find returns the stored row of the table with the ID, or ErrNotFound.
func (w *syncWriter) Find(
	ctx context.Context,
	table application.SyncTable,
	id string,
) (application.StoredRow, error) {

	t, err := tableNamed(table)
	if err != nil {
		return application.StoredRow{}, err
	}
	return t.find(ctx, w.tx, id)
}

// Save inserts the row, or replaces the user's stored version. It never
// replaces another user's row. Such a save affects no row and fails with
// ErrConflict.
func (w *syncWriter) Save(ctx context.Context, row application.SyncRow) error {
	table := row.Record.Table()
	t, err := tableNamed(table)
	if err != nil {
		return err
	}
	base := syncBase{
		ID: row.ID, UserID: w.userID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
		ChangeSeq: w.seq + 1,
	}
	n, err := t.upsert(ctx, w.tx, base, row.Record)
	if err != nil {
		return fmt.Errorf("failed to upsert %s %s: %w", table, row.ID, err)
	}
	if n == 0 {
		return fmt.Errorf("%s %s belongs to another user: %w", table, row.ID, application.ErrConflict)
	}
	w.seq++
	return nil
}

// CategoryNameTaken reports whether one of the user's other categories, not
// exceptID, has the name (BR-CAT-04). It counts archived categories and skips
// deleted ones. It compares names the way the unique index on category names
// does.
func (w *syncWriter) CategoryNameTaken(ctx context.Context, name string, exceptID string) (bool, error) {
	taken, err := w.tx.NewSelect().
		Model((*categoryModel)(nil)).
		Where("user_id = ?", w.userID).
		Where("id <> ?", exceptID).
		Where("deleted_at IS NULL").
		Where("lower(btrim(name)) = lower(btrim(?))", name).
		Exists(ctx)
	if err != nil {
		// The name stays out of the error, which is logged (BR-NFR-02).
		return false, fmt.Errorf("failed to look up a category name: %w", err)
	}
	return taken, nil
}

// CategoryInUse reports whether any of the user's expenses that aren't
// deleted has the category (BR-CAT-05).
func (w *syncWriter) CategoryInUse(ctx context.Context, categoryID string) (bool, error) {
	used, err := w.tx.NewSelect().
		Model((*expenseModel)(nil)).
		Where("user_id = ?", w.userID).
		Where("category_id = ?", categoryID).
		Where("deleted_at IS NULL").
		Exists(ctx)
	if err != nil {
		return false, fmt.Errorf("failed to look up the expenses of category %s: %w", categoryID, err)
	}
	return used, nil
}

// parseDate parses a `YYYY-MM-DD` date.
func parseDate(s string) (time.Time, error) {
	d, err := time.Parse(time.DateOnly, s)
	if err != nil {
		return time.Time{}, fmt.Errorf("invalid date %q: %w", s, err)
	}
	return d, nil
}

// formatDate formats a date as `YYYY-MM-DD`.
func formatDate(d time.Time) string {
	return d.Format(time.DateOnly)
}

// parseOptionalDate parses a `YYYY-MM-DD` date, or returns nil for nil.
func parseOptionalDate(s *string) (*time.Time, error) {
	if s == nil {
		return nil, nil //nolint:nilnil // no date is not an error
	}
	d, err := parseDate(*s)
	if err != nil {
		return nil, err
	}
	return &d, nil
}

// formatOptionalDate formats a date as `YYYY-MM-DD`, or returns nil for nil.
func formatOptionalDate(d *time.Time) *string {
	if d == nil {
		return nil
	}
	s := formatDate(*d)
	return &s
}
