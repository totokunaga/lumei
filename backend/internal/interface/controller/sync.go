package controller

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/totokunaga/lumei/backend/internal/application"
	"github.com/totokunaga/lumei/backend/internal/interface/generated"
)

// PushChanges stores the device's changes that win their conflicts
// (BR-OFF-03, BR-OFF-05).
func (a *APIController) PushChanges(ctx *gin.Context) {
	var body generated.PushChangesJSONRequestBody
	if err := ctx.ShouldBindJSON(&body); err != nil {
		writeError(ctx, http.StatusBadRequest, "invalid_request", "the body must be JSON with a list of rows")
		return
	}
	rows := make([]application.SyncRow, 0, len(body.Rows))
	for i, row := range body.Rows {
		converted, err := fromSyncRow(row)
		if err != nil {
			writeError(ctx, http.StatusBadRequest, "invalid_request", fmt.Sprintf("row %d: %v", i, err))
			return
		}
		rows = append(rows, converted)
	}

	results, err := a.Sync.Push(ctx.Request.Context(), rows)
	switch {
	case errors.Is(err, application.ErrTooManyRows):
		writeError(ctx, http.StatusBadRequest, "invalid_request", err.Error())
	case errors.Is(err, application.ErrAccountGone):
		writeError(ctx, http.StatusUnauthorized, "unauthenticated",
			"the account was deleted; sign in again")
	case err != nil:
		a.internalError(ctx, "failed to push the changes", err)
	default:
		resp := generated.PushResponse{Results: make([]generated.PushResult, 0, len(results))}
		for _, r := range results {
			result := generated.PushResult{
				Table: string(r.Table), Id: r.ID, Outcome: generated.PushOutcome(r.Outcome),
			}
			if r.Code != "" {
				result.Code = &r.Code
			}
			resp.Results = append(resp.Results, result)
		}
		ctx.JSON(http.StatusOK, resp)
	}
}

// PullChanges returns the user's changes after the cursor (BR-OFF-03).
func (a *APIController) PullChanges(ctx *gin.Context, params generated.PullChangesParams) {
	if params.Since < 0 {
		writeError(ctx, http.StatusBadRequest, "invalid_request", "since must be 0 or more")
		return
	}
	result, err := a.Sync.Pull(ctx.Request.Context(), params.Since)
	if err != nil {
		a.internalError(ctx, "failed to pull the changes", err)
		return
	}
	resp := generated.PullResponse{
		Rows:    make([]generated.SyncRow, 0, len(result.Rows)),
		Cursor:  result.Cursor,
		HasMore: result.HasMore,
	}
	for _, row := range result.Rows {
		converted, err := toSyncRow(row)
		if err != nil {
			a.internalError(ctx, "failed to convert a pulled row", err)
			return
		}
		resp.Rows = append(resp.Rows, converted)
	}
	ctx.JSON(http.StatusOK, resp)
}

// fromSyncRow converts a pushed row to the use case's row. A row of a table
// the API doesn't have is an error, which PushChanges answers with 400.
func fromSyncRow(row generated.SyncRow) (application.SyncRow, error) {
	table, err := row.Discriminator()
	if err != nil {
		return application.SyncRow{}, err
	}
	switch application.SyncTable(table) {
	case application.TableSettings:
		return decodeRow(row.AsSettingsRow, func(v generated.SettingsRow) application.SyncRow {
			return syncRow(v.Id, v.UpdatedAt, v.DeletedAt, application.SettingsRecord{
				Region:            v.Region,
				Currency:          v.Currency,
				PeriodStartDay:    int(v.PeriodStartDay),
				BigPurchaseSpread: string(v.BigPurchaseSpread),
				SetupCompletedAt:  v.SetupCompletedAt,
				NextPeriodEnd:     v.NextPeriodEnd,
			})
		})
	case application.TableCategories:
		return decodeRow(row.AsCategoryRow, func(v generated.CategoryRow) application.SyncRow {
			return syncRow(v.Id, v.UpdatedAt, v.DeletedAt, application.CategoryRecord{
				Name: v.Name, Emoji: v.Emoji, Position: int(v.Position), ArchivedAt: v.ArchivedAt,
			})
		})
	case application.TablePeriods:
		return decodeRow(row.AsPeriodRow, func(v generated.PeriodRow) application.SyncRow {
			return syncRow(v.Id, v.UpdatedAt, v.DeletedAt,
				application.PeriodRecord{StartDate: v.StartDate, EndDate: v.EndDate})
		})
	case application.TableIncomes:
		return decodeRow(row.AsIncomeRow, func(v generated.IncomeRow) application.SyncRow {
			every, unit := fromRepeat(v.RepeatEvery, v.RepeatUnit)
			item := application.PeriodItem{
				PeriodID: v.PeriodId, Name: v.Name, Amount: v.Amount, Note: v.Note, Position: int(v.Position),
				RepeatEvery: every, RepeatUnit: unit, RepeatFrom: v.RepeatFrom, Icon: v.Icon,
			}
			return syncRow(v.Id, v.UpdatedAt, v.DeletedAt, application.IncomeRecord{PeriodItem: item})
		})
	case application.TableFixedExpenses:
		return decodeRow(row.AsFixedExpenseRow, func(v generated.FixedExpenseRow) application.SyncRow {
			every, unit := fromRepeat(v.RepeatEvery, v.RepeatUnit)
			item := application.PeriodItem{
				PeriodID: v.PeriodId, Name: v.Name, Amount: v.Amount, Note: v.Note, Position: int(v.Position),
				RepeatEvery: every, RepeatUnit: unit, RepeatFrom: v.RepeatFrom, Icon: v.Icon,
			}
			return syncRow(v.Id, v.UpdatedAt, v.DeletedAt, application.FixedExpenseRecord{PeriodItem: item})
		})
	case application.TableSavingTargets:
		return decodeRow(row.AsSavingTargetRow, func(v generated.SavingTargetRow) application.SyncRow {
			return syncRow(v.Id, v.UpdatedAt, v.DeletedAt,
				application.SavingTargetRecord{PeriodID: v.PeriodId, Amount: v.Amount})
		})
	case application.TableExpenses:
		return decodeRow(row.AsExpenseRow, func(v generated.ExpenseRow) application.SyncRow {
			return syncRow(v.Id, v.UpdatedAt, v.DeletedAt, application.ExpenseRecord{
				Amount:        v.Amount,
				CategoryID:    v.CategoryId,
				Date:          v.Date,
				SpentAt:       v.SpentAt,
				IsBigPurchase: v.IsBigPurchase,
				Description:   v.Description,
				Latitude:      v.Latitude,
				Longitude:     v.Longitude,
			})
		})
	case application.TableExtraIncomes:
		return decodeRow(row.AsExtraIncomeRow, func(v generated.ExtraIncomeRow) application.SyncRow {
			return syncRow(v.Id, v.UpdatedAt, v.DeletedAt, application.ExtraIncomeRecord{
				Amount: v.Amount, Date: v.Date, ReceivedAt: v.ReceivedAt, Description: v.Description,
			})
		})
	default:
		return application.SyncRow{}, fmt.Errorf("unknown table %q", table)
	}
}

// decodeRow decodes a pushed row as its table's API type with as, then
// converts it with convert.
func decodeRow[V any](
	as func() (V, error),
	convert func(V) application.SyncRow,
) (application.SyncRow, error) {

	v, err := as()
	if err != nil {
		return application.SyncRow{}, err
	}
	return convert(v), nil
}

// syncRow builds a use case row from its sync columns and its record.
func syncRow(id string, updatedAt int64, deletedAt *int64, rec application.SyncRecord) application.SyncRow {
	return application.SyncRow{ID: id, UpdatedAt: updatedAt, DeletedAt: deletedAt, Record: rec}
}

// toSyncRow converts a stored row to its API representation.
func toSyncRow(row application.SyncRow) (generated.SyncRow, error) {
	var out generated.SyncRow
	var err error
	switch r := row.Record.(type) {
	case application.SettingsRecord:
		err = out.FromSettingsRow(generated.SettingsRow{
			Id: row.ID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
			Region:            r.Region,
			Currency:          r.Currency,
			PeriodStartDay:    int32(r.PeriodStartDay), //nolint:gosec // 1 to 31
			BigPurchaseSpread: generated.SettingsRowBigPurchaseSpread(r.BigPurchaseSpread),
			SetupCompletedAt:  r.SetupCompletedAt,
			NextPeriodEnd:     r.NextPeriodEnd,
		})
	case application.CategoryRecord:
		err = out.FromCategoryRow(generated.CategoryRow{
			Id: row.ID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
			Name: r.Name, Emoji: r.Emoji, ArchivedAt: r.ArchivedAt,
			Position: int32(r.Position), //nolint:gosec // a list index
		})
	case application.PeriodRecord:
		err = out.FromPeriodRow(generated.PeriodRow{
			Id: row.ID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
			StartDate: r.StartDate, EndDate: r.EndDate,
		})
	case application.IncomeRecord:
		every, unit := toRepeat[generated.IncomeRowRepeatUnit](r.RepeatEvery, r.RepeatUnit)
		err = out.FromIncomeRow(generated.IncomeRow{
			Id: row.ID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
			PeriodId: r.PeriodID, Name: r.Name, Amount: r.Amount, Note: r.Note,
			Position:    int32(r.Position), //nolint:gosec // a list index
			RepeatEvery: every, RepeatUnit: unit, RepeatFrom: r.RepeatFrom, Icon: r.Icon,
		})
	case application.FixedExpenseRecord:
		every, unit := toRepeat[generated.FixedExpenseRowRepeatUnit](r.RepeatEvery, r.RepeatUnit)
		err = out.FromFixedExpenseRow(generated.FixedExpenseRow{
			Id: row.ID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
			PeriodId: r.PeriodID, Name: r.Name, Amount: r.Amount, Note: r.Note,
			Position:    int32(r.Position), //nolint:gosec // a list index
			RepeatEvery: every, RepeatUnit: unit, RepeatFrom: r.RepeatFrom, Icon: r.Icon,
		})
	case application.SavingTargetRecord:
		err = out.FromSavingTargetRow(generated.SavingTargetRow{
			Id: row.ID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
			PeriodId: r.PeriodID, Amount: r.Amount,
		})
	case application.ExpenseRecord:
		err = out.FromExpenseRow(generated.ExpenseRow{
			Id: row.ID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
			Amount:        r.Amount,
			CategoryId:    r.CategoryID,
			Date:          r.Date,
			SpentAt:       r.SpentAt,
			IsBigPurchase: r.IsBigPurchase,
			Description:   r.Description,
			Latitude:      r.Latitude,
			Longitude:     r.Longitude,
		})
	case application.ExtraIncomeRecord:
		err = out.FromExtraIncomeRow(generated.ExtraIncomeRow{
			Id: row.ID, UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt,
			Amount: r.Amount, Date: r.Date, ReceivedAt: r.ReceivedAt, Description: r.Description,
		})
	default:
		err = fmt.Errorf("unknown record type %T", row.Record)
	}
	return out, err
}

// fromRepeat converts a period item's repeat interval and unit from their API
// types (BR-INC-07). Either is nil when the row has no repeat.
func fromRepeat[U ~string](every *int32, unit *U) (*int, *string) {
	var e *int
	if every != nil {
		e = new(int(*every))
	}
	var u *string
	if unit != nil {
		u = new(string(*unit))
	}
	return e, u
}

// toRepeat converts a period item's repeat interval and unit to their API
// types (BR-INC-07). Either is nil when the item has no repeat.
func toRepeat[U ~string](every *int, unit *string) (*int32, *U) {
	var e *int32
	if every != nil {
		e = new(int32(*every)) //nolint:gosec // 1 to 99
	}
	var u *U
	if unit != nil {
		u = new(U(*unit))
	}
	return e, u
}
