# Today's status

The home screen answers "how much can I spend today?": three swipeable cards (Today, This week, This period) with the daily allowance, spent and remaining amounts, a ring, the period summary sheet the title opens, the progress chart with its spending-by-category card, and the period's expenses with filter chips.

## Sub-features

- `dsh-today` shows Remaining today (most prominent), Daily allowance, Spent today, and the ring with its share (BR-DSH-01, BR-CALC-03, BR-CALC-04).
- `dsh-overspent` shows `Over for this period` with a negative amount once expenses exceed the budget (BR-DSH-02).
- `dsh-cards` swipes between Today, This week, and This period, each titled above the card (`This week (N days left)`, `This period (N days left)`); the hero's own label is only read by screen readers, e.g. `desc="Remaining this week (N days): …"` (BR-DSH-07, BR-CALC-10).
- `dsh-summary` the period's title (e.g. `November 2026`) opens the summary sheet: the days left under the name and dates (`16 days left`), then the bar, and the groups Income (Planned income), Saving target (Saving target, Budget left), and Expenses (Fixed expenses, Spent so far) (BR-DSH-03, BR-CALC-08).
- `dsh-chart` shows the chart with a whole-period / last-5-days switch and the distance from today's spending limit (BR-CHT-01 to BR-CHT-06).
- `dsh-categories` swipes from the chart to spending by category; tapping one filters the list (BR-HIS-04, BR-CALC-09).
- `dsh-filters` filter chips: All, each used category, Big purchases (BR-EXP-10).
- `dsh-live` every number changes right after a save, offline too (BR-DSH-04, BR-NFR-04).

## How to get to it (user POV)

- The Home tab, the first screen after sign-in once setup is finished.
- Swipe the top card left and right; tap the period's title at the top to open its summary.
- Swipe the chart card left for spending by category.

## Driving it with lumei-verify

Preconditions:

- Signed in and setup finished with known numbers so the allowance is predictable: in [Setup](./setup.md), income `Salary` 3000, fixed expense `Rent` 1000, saving target 500 (USD), so the budget is 1,500.00.
- `$V doctor` is all OK.

- **Today.** On Home, run `$V wait --any "Remaining today"` (with a budget the card is one `ViewGroup desc="Remaining today: $250.00"`, so `--text` finds nothing) and `$V ui --save dsh-today`. The allowance is `floor(1500.00 / days left)` to the cent (BR-CALC-03; days left from `Remaining this period (N days)`), and Spent today is $0.00.
- **Live update.** Record an expense of 12.50 ([Record an expense](./record-expense.md)). Within a second `Spent today` reads $12.50 and `Remaining today` drops by 12.50; the allowance is unchanged.
- **Cards.** Swipe the card left twice: `$V swipe 1100 900 200 900 300` each time, then `$V wait --text "This week ("` and `$V wait --text "This period ("`.
- **Summary.** Tap the title (`$V tap --desc "<period name>" --exact`, e.g. `November 2026`); the sheet is headed with the name and date range. Its rows show income $3,000.00, fixed $1,000.00, target $500.00, spent $12.50, budget left $1,487.50. `$V tap --desc "Close" --exact` returns to Home.
- **Chart.** `$V wait --id "chart-plot"`; `$V ui` shows its text summary (`… under today's spending limit`).
- **Tap a day (BR-CHT-04).** In the whole-period view (`Button desc="Show the whole period"` selected, `s`), tapping the plot opens nothing: `adb -s emulator-5584 shell input tap <x> <y>` inside `ViewGroup id="chart-plot"` (bounds about `[125, 1136, 1156, 1586]`) leaves Home showing. Then `$V tap --desc "Show the last 5 days" --exact`; five date labels (`Nov 21` … `Nov 25`) appear under the plot, one per equal column. Tap the centre of the rightmost fifth of `chart-plot`'s bounds (today) and `$V wait --text "Spent this day"`: the day sheet is headed `Today` (`Yesterday` for the fourth column) with `ViewGroup desc="Spent this day: $12.50"`, `desc="Spent so far: $12.50"`, `desc="Limit by this day: $1,250.00"` (the limit matches the chart's `against a limit of … by today`; it grows by budget / period days each day), then the day's expense rows, or `No expenses on this day.`. `$V tap --desc "Close" --exact` returns to Home. The view choice is remembered.
- **Overspent.** Record 2,000.00 as one expense. `Over for this period` shows `-$512.50`, and the allowance shows $0.00 (BR-DSH-02).
- **Proof.** `shot` and `ui --save` after each step; the expected values above are the assertions.

## Gotchas

- Driven on 2026-11-25 for Today, the live update, the chart summary, and BR-CHT-04's day tap (evidence `~/.cache/lumei-verify/evidence/20261125-160906/`, `cht-*`). Cards, summary, categories card, filters, and overspent aren't driven yet; their handles come from `en.json`.
- The chart's day columns aren't in the UI tree; tap by coordinates from `chart-plot`'s bounds. `chart-plot` shows `C` (clickable) in both views, so the flag doesn't prove the whole-period view responds; the screen after the tap does.
- Skia draws the chart, so bars and lines aren't in the UI tree; assert the chart through its accessibility summary text, and use `shot` for the picture.
- Numbers count up to their new value; `wait` for the final text rather than reading the first dump after a save.
- Days left depend on today's date and the start day; compute expected values from the `This period (N days left)` title, not a hard-coded number.
- Card swipe coordinates assume the 1280x2856 Pixel 10 Pro screen; read the card's bounds from `ui` on another AVD.
