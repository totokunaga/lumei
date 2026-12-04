package application_test

import (
	"context"
	"fmt"
	"os"
	"testing"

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
