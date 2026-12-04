package repository

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"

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
	// findAll returns the stored rows with the IDs, by ID.
	findAll(ctx context.Context, db bun.IDB, ids []string) (map[string]application.StoredRow, error)
	// newBatch returns an empty batch of the table's rows to upsert.
	newBatch() rowBatch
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

// findAll implements syncTable.
func (t tableOf[T, R, P]) findAll(
	ctx context.Context,
	db bun.IDB,
	ids []string,
) (map[string]application.StoredRow, error) {

	var models []T
	if err := db.NewSelect().Model(&models).Where("id IN (?)", bun.List(ids)).Scan(ctx); err != nil {
		return nil, fmt.Errorf("failed to select %s: %w", t.name(), err)
	}
	found := make(map[string]application.StoredRow, len(models))
	for i := range models {
		row := toStored[R](P(&models[i]))
		found[row.Row.ID] = row
	}
	return found, nil
}

// newBatch implements syncTable.
func (tableOf[T, R, P]) newBatch() rowBatch {
	return &batchOf[T, R, P]{at: map[string]int{}}
}

// rowBatch collects rows of one table to upsert in one statement.
type rowBatch interface {
	// add adds the row with the sync columns of base, in place of any row
	// with its ID that the batch has.
	add(base syncBase, record application.SyncRecord) error
	// flush upserts the batch's rows and empties it. It never replaces
	// another user's row: such a row fails the flush with ErrConflict.
	flush(ctx context.Context, db bun.IDB) error
}

// batchOf is the rowBatch of the model T, whose records are R.
type batchOf[T any, R application.SyncRecord, P interface {
	*T
	syncModel[R]
}] struct {
	models []T
	// at is the index in models of each row's ID. One statement can't upsert
	// a row twice, and the later version replaces the earlier one anyway.
	at map[string]int
}

// add implements rowBatch.
func (b *batchOf[T, R, P]) add(base syncBase, record application.SyncRecord) error {
	r, ok := record.(R)
	if !ok {
		return fmt.Errorf("unknown record type %T", record)
	}
	var m T
	*P(&m).base() = base
	if err := P(&m).setRecord(r); err != nil {
		return err
	}
	if i, ok := b.at[base.ID]; ok {
		b.models[i] = m
		return nil
	}
	b.at[base.ID] = len(b.models)
	b.models = append(b.models, m)
	return nil
}

// flush implements rowBatch.
func (b *batchOf[T, R, P]) flush(ctx context.Context, db bun.IDB) error {
	if len(b.models) == 0 {
		return nil
	}
	table := tableOf[T, R, P]{}.name()
	res, err := db.NewInsert().
		Model(&b.models).
		On("CONFLICT (id) DO UPDATE").
		Where("?TableAlias.user_id = EXCLUDED.user_id").
		// The rows are stored as sent, so there is nothing to read back.
		Returning("NULL").
		Exec(ctx)
	if err != nil {
		return fmt.Errorf("failed to upsert %s: %w", table, err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to count the upserted %s: %w", table, err)
	}
	if want := int64(len(b.models)); n < want {
		return fmt.Errorf("%d of the %d %s rows belong to another user: %w",
			want-n, want, table, application.ErrConflict)
	}
	b.models, b.at = b.models[:0], map[string]int{}
	return nil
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

// lockChangeCounter creates the user's row in sync_state on the first push,
// and locks it until the transaction ends, in one statement. The update
// changes nothing but takes the row's lock, so it returns the counter that
// the user's last push committed.
const lockChangeCounter = "INSERT INTO sync_state (user_id) VALUES (?) " +
	"ON CONFLICT (user_id) DO UPDATE SET change_seq = sync_state.change_seq RETURNING change_seq"

// Apply locks the user's row in sync_state, creating it on the first push,
// runs fn, and stores the counter fn advanced, all in one transaction.
func (r *SyncRepository) Apply(
	ctx context.Context,
	userID uuid.UUID,
	fn func(ctx context.Context, w application.SyncWriter) error,
) error {

	err := r.db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		var seq int64
		err := tx.NewRaw(lockChangeCounter, userID).Scan(ctx, &seq)
		if sqlState(err) == foreignKeyViolation {
			// The account was deleted after the access token was issued (BR-ACC-05).
			return fmt.Errorf("failed to lock the change counter: %w", application.ErrAccountGone)
		}
		if err != nil {
			return fmt.Errorf("failed to lock the change counter: %w", err)
		}

		w := newSyncWriter(tx, userID, seq)
		if err := fn(ctx, w); err != nil {
			return err
		}
		if w.seq == seq {
			return nil
		}
		if err := w.flushAll(ctx); err != nil {
			return err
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
// with the user's next change. It holds saved rows back, by table, and
// upserts each table's rows in one statement before it next reads the table
// and when the push ends. The change numbers are given when a row is saved,
// so they follow the order of the saves however the rows are written.
type syncWriter struct {
	tx     bun.Tx
	userID uuid.UUID
	// seq is the user's last change number, advanced by every Save.
	seq int64
	// pending is the rows saved and not yet written, by table.
	pending map[application.SyncTable]rowBatch
}

// newSyncWriter creates a syncWriter for the user whose last change number
// is seq.
func newSyncWriter(tx bun.Tx, userID uuid.UUID, seq int64) *syncWriter {
	w := &syncWriter{
		tx: tx, userID: userID, seq: seq,
		pending: make(map[application.SyncTable]rowBatch, len(syncTables)),
	}
	for _, t := range syncTables {
		w.pending[t.name()] = t.newBatch()
	}
	return w
}

// FindAll returns the stored rows of the table with the IDs, by ID.
func (w *syncWriter) FindAll(
	ctx context.Context,
	table application.SyncTable,
	ids []string,
) (map[string]application.StoredRow, error) {

	t, err := tableNamed(table)
	if err != nil {
		return nil, err
	}
	if err := w.pending[table].flush(ctx, w.tx); err != nil {
		return nil, err
	}
	return t.findAll(ctx, w.tx, ids)
}

// Save inserts the row, or replaces the user's stored version, when its
// table's rows are next written. It never replaces another user's row: such a
// row fails that write with ErrConflict.
func (w *syncWriter) Save(_ context.Context, row application.SyncRow) error {
	table := row.Record.Table()
	batch, ok := w.pending[table]
	if !ok {
		return fmt.Errorf("unknown table %q", table)
	}
	base := syncBase{
		ID: row.ID, UserID: w.userID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
		ChangeSeq: w.seq + 1,
	}
	if err := batch.add(base, row.Record); err != nil {
		return fmt.Errorf("failed to save %s %s: %w", table, row.ID, err)
	}
	w.seq++
	return nil
}

// flushAll writes every table's rows that aren't written yet.
func (w *syncWriter) flushAll(ctx context.Context) error {
	for _, t := range syncTables {
		if err := w.pending[t.name()].flush(ctx, w.tx); err != nil {
			return err
		}
	}
	return nil
}

// CategoryNamesTaken returns which of the names one of the user's other
// categories, not exceptID, has (BR-CAT-04). It counts archived categories
// and skips deleted ones. It compares names the way the unique index on
// category names does.
func (w *syncWriter) CategoryNamesTaken(
	ctx context.Context,
	names []string,
	exceptID string,
) (map[string]bool, error) {

	if err := w.pending[application.TableCategories].flush(ctx, w.tx); err != nil {
		return nil, err
	}
	others := w.tx.NewSelect().
		Model((*categoryModel)(nil)).
		ColumnExpr("1").
		Where("?TableAlias.user_id = ?", w.userID).
		Where("?TableAlias.id <> ?", exceptID).
		Where("?TableAlias.deleted_at IS NULL").
		Where("lower(btrim(?TableAlias.name)) = lower(btrim(candidate.name))")
	var taken []string
	err := w.tx.NewSelect().
		TableExpr("unnest(?::text[]) AS candidate (name)", pgdialect.Array(names)).
		ColumnExpr("candidate.name").
		Where("EXISTS (?)", others).
		Scan(ctx, &taken)
	if err != nil {
		// The names stay out of the error, which is logged (BR-NFR-02).
		return nil, fmt.Errorf("failed to look up category names: %w", err)
	}
	return setOf(taken), nil
}

// CategoriesInUse returns which of the categories any of the user's expenses
// that aren't deleted has (BR-CAT-05).
func (w *syncWriter) CategoriesInUse(ctx context.Context, ids []string) (map[string]bool, error) {
	if err := w.pending[application.TableExpenses].flush(ctx, w.tx); err != nil {
		return nil, err
	}
	var used []string
	err := w.tx.NewSelect().
		Model((*expenseModel)(nil)).
		ColumnExpr("DISTINCT category_id").
		Where("user_id = ?", w.userID).
		Where("category_id IN (?)", bun.List(ids)).
		Where("deleted_at IS NULL").
		Scan(ctx, &used)
	if err != nil {
		return nil, fmt.Errorf("failed to look up the expenses of the categories: %w", err)
	}
	return setOf(used), nil
}

// setOf returns the set of the values.
func setOf(values []string) map[string]bool {
	set := make(map[string]bool, len(values))
	for _, v := range values {
		set[v] = true
	}
	return set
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
