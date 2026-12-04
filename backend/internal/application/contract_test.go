package application_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"github.com/stretchr/testify/require"
	"go.uber.org/mock/gomock"
	"go.yaml.in/yaml/v3"

	"github.com/totokunaga/lumei/backend/internal/application"
)

// The use case enforces the values a pushed row may hold, and api/index.yaml
// lists them for the app. These cases fail when the two disagree, so changing
// one without the other fails the build.

// specPath is the OpenAPI document, from this package's folder.
const specPath = "../../api/index.yaml"

// specProperty names a property of a schema in the OpenAPI document.
type specProperty struct {
	schema, property string
}

// specRule is what the document allows in a property: its enum, or an
// array's most items.
type specRule struct {
	enum     []string
	maxItems int
}

// openAPIDocument is the part of the OpenAPI document the cases read.
type openAPIDocument struct {
	Components struct {
		Schemas map[string]struct {
			Properties map[string]struct {
				Enum     []string `yaml:"enum"`
				MaxItems int      `yaml:"maxItems"`
			} `yaml:"properties"`
		} `yaml:"schemas"`
	} `yaml:"components"`
}

// readSpecRule reads the rule of a property from the OpenAPI document.
func readSpecRule(p specProperty) (specRule, error) {
	raw, err := os.ReadFile(specPath)
	if err != nil {
		return specRule{}, err
	}
	var doc openAPIDocument
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return specRule{}, err
	}
	prop, ok := doc.Components.Schemas[p.schema].Properties[p.property]
	if !ok {
		return specRule{}, fmt.Errorf("%s has no property %s", p.schema, p.property)
	}
	return specRule{enum: prop.Enum, maxItems: prop.MaxItems}, nil
}

func TestSyncContract(t *testing.T) {
	t.Parallel()

	tests := []testUseCaseInput[specProperty, specRule, struct{}]{
		{
			name:           "settings spread big purchases the ways Validate accepts (BR-SET-05)",
			input:          specProperty{"SettingsRow", "big_purchase_spread"},
			expectedOutput: specRule{enum: application.BigPurchaseSpreads},
			assertFunc:     assertOutput[specRule],
		},
		{
			name:           "incomes repeat in the units Validate accepts (BR-INC-07)",
			input:          specProperty{"IncomeRow", "repeat_unit"},
			expectedOutput: specRule{enum: application.RepeatUnits},
			assertFunc:     assertOutput[specRule],
		},
		{
			name:           "fixed expenses repeat in the units Validate accepts (BR-INC-07)",
			input:          specProperty{"FixedExpenseRow", "repeat_unit"},
			expectedOutput: specRule{enum: application.RepeatUnits},
			assertFunc:     assertOutput[specRule],
		},
		{
			name:           "the shared repeat columns use the units Validate accepts (BR-INC-07)",
			input:          specProperty{"RepeatColumns", "repeat_unit"},
			expectedOutput: specRule{enum: application.RepeatUnits},
			assertFunc:     assertOutput[specRule],
		},
		{
			name:           "a push carries at most the rows Push accepts",
			input:          specProperty{"PushRequest", "rows"},
			expectedOutput: specRule{maxItems: application.MaxPushRows},
			assertFunc:     assertOutput[specRule],
		},
	}

	runUseCaseTestCases(t, tests, func(*gomock.Controller) struct{} { return struct{}{} },
		func(_ context.Context, _ struct{}, in specProperty) (specRule, error) {
			return readSpecRule(in)
		})
}

// winsCasesPath holds the cases of the conflict rules, from this package's
// folder. The app's wins runs them too (frontend/test/domain/sync.test.ts), so
// the device and the API can't come to disagree on which change wins.
const winsCasesPath = "../../testdata/sync/wins.json"

// syncVersion is the sync columns of a row in the shared cases.
type syncVersion struct {
	UpdatedAt int64  `json:"updated_at"`
	DeletedAt *int64 `json:"deleted_at"`
}

// row returns a row with these sync columns.
func (v syncVersion) row() application.SyncRow {
	return application.SyncRow{UpdatedAt: v.UpdatedAt, DeletedAt: v.DeletedAt}
}

// winsInput is a change and the stored version it meets.
type winsInput struct{ incoming, stored syncVersion }

// readWinsCases reads the shared cases of the conflict rules. A field the
// cases don't define fails the read, so a misspelled one can't go unnoticed.
func readWinsCases(t *testing.T) []testUseCaseInput[winsInput, bool, struct{}] {
	t.Helper()

	raw, err := os.ReadFile(winsCasesPath)
	require.NoError(t, err)
	var file struct {
		Description string `json:"description"`
		Cases       []struct {
			Name     string      `json:"name"`
			Incoming syncVersion `json:"incoming"`
			Stored   syncVersion `json:"stored"`
			Wins     bool        `json:"wins"`
		} `json:"cases"`
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	require.NoError(t, decoder.Decode(&file))
	require.NotEmpty(t, file.Cases)

	tests := make([]testUseCaseInput[winsInput, bool, struct{}], 0, len(file.Cases))
	for _, c := range file.Cases {
		tests = append(tests, testUseCaseInput[winsInput, bool, struct{}]{
			name:           c.Name,
			input:          winsInput{incoming: c.Incoming, stored: c.Stored},
			expectedOutput: c.Wins,
			assertFunc:     assertOutput[bool],
		})
	}
	return tests
}

func TestWins(t *testing.T) {
	t.Parallel()

	runUseCaseTestCases(t, readWinsCases(t), func(*gomock.Controller) struct{} { return struct{}{} },
		func(_ context.Context, _ struct{}, in winsInput) (bool, error) {
			return application.Wins(in.incoming.row(), in.stored.row()), nil
		})
}
