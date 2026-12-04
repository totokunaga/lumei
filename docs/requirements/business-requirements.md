# Business requirements

This document describes what Lumei must do for its users. Lumei is a mobile app that automates a personal budgeting spreadsheet (`Income - Expense (2026).xlsx`). Its core purpose is to answer one question every day: **"How much can I spend today and still hit my saving target?"**

- **Users:** individuals who sign up for their own account and manage only their own money.
- **Platforms:** iOS and Android (React Native), backed by the Go API (see `docs/architecture/aws-infrastructure.md`).
- **Languages:** English, Japanese, and French.
- **Currencies:** the 20 major currencies listed in [Currencies](#currencies).
- **Scope:** the first release, defined in [Scope](#scope). Requirements that come later are listed in [Future](#future).

## Background: the spreadsheet today

The workbook has one tab per saving period (e.g. `26Nov`). Each tab holds:

| Spreadsheet area | What it holds | Lumei concept |
|------------------|---------------|---------------|
| `B1` | The month the period is named after | [Saving period](#glossary) |
| `B3:C14` | Income of the period (e.g. salary) | Income |
| `B16:C39` | Fixed expenses (rent, tuition, subscriptions, utilities) and side notes | Fixed expense |
| `E3:G128` | Daily expenses: date, category, amount | Expense |
| `I3:J6` | Total income, total expense, net income | Period summary |
| `I8:J15` | Period dates, days left, saving target, available amount, average per day | Period summary, daily allowance |
| `I17:J19` | Spent today, amount left today | Today's status |
| `L3:M19` | Big purchases, kept out of the daily numbers | Big purchase |
| Chart + `I43:N75` | Daily spending (bars), cumulative spending (line), spending limit (line), today's point | Progress chart |

Habits seen across the 2026 tabs that the app must support:

- A period runs from the 25th of the previous month to the 24th of the named month (e.g. `26Nov` is Oct 25 – Nov 24), matching payday.
- Each new tab starts as a copy of the previous one: the same income and fixed expenses, with small edits (a price change, a cancelled subscription).
- The saving target changes over time: ¥300,000, then ¥350,000, then ¥400,000.
- Expenses use a small set of emoji categories. By frequency: 🍔 Eat Out, 🏪 Konbini, 🚇 Suica, 🛒 Grocery, 🤩 Friends, 🏔️ Leisure, 💊 Medical, 🧴 Beauty, 👘 Fashion.
- Fixed expenses sometimes carry a note (e.g. "Tuition was originally ¥50,000").

### Known issues in the spreadsheet that the app fixes

| Issue | Spreadsheet | Lumei |
|-------|-------------|-------|
| Today's spending is subtracted twice | `J19 = (net income after all expenses incl. today − target) / days left − today's spending` | Today's spending counts once (see [BR-CALC-03](#calculations)) |
| Big purchases are spread over one day too few | `M19 = big purchases / (end − start)`, i.e. 30 days for a 31-day period | By default, spread over the days left from the purchase date. The spreadsheet's whole-period spread is an option, and it counts the period's days inclusively (see [BR-CALC-05](#calculations)). |
| Formula ranges drift between rows | `SUMIF(E6:E128, …)`, `SUMIF(E7:E129, …)`, … in the chart data | Not applicable: totals are computed from records |

## Glossary

| Term | Meaning |
|------|---------|
| **Saving period** (period) | A date range, inclusive at both ends, over which the user tries to save their saving target. Periods are consecutive, with no gaps or overlaps. |
| **Income** | Money received in a period, of two kinds: **planned income** and **extra income**. |
| **Planned income** | Income known in advance for a whole period, as named line items with no date (e.g. "Salary"). It is received once in each period, or repeats every so many days, weeks, or months from its first payment (BR-INC-07). The next period copies it. |
| **Extra income** | Unplanned income that arrives on a day, recorded with an amount, a date and time, and an optional description (e.g. a friend paying back their share of dinner, or a bonus). It adds to the spending budget from the day it arrives. |
| **Fixed expense** | A known cost of the period that isn't a day-to-day purchase, as named line items (e.g. "House Rent", "Netflix"). It is charged once in each period, or repeats every so many days, weeks, or months (BR-INC-07). |
| **Expense** | A day-to-day purchase recorded by the user: amount, category, date and time, and optionally a description and a location. |
| **Big purchase** | An expense the user flags so it doesn't swamp the day it happened on. Its amount still counts against the period, but it is spread evenly over several days instead of hitting one day (see **Big purchase spread**). There is no rule for what counts as big. The user decides. |
| **Big purchase spread** | A user setting for which days carry a big purchase. **Days left** (the default): days from the purchase date to the end of the period. **Whole period**: every day of the period, as in the spreadsheet. |
| **Account currency** | The one currency all of a user's amounts are in. It is chosen during setup. |
| **Minor unit** | The smallest unit of a currency: 1 yen for JPY, 0.01 for the other supported currencies. |
| **Category** | A user-defined label with an emoji used to classify expenses (e.g. 🍔 Eat Out). |
| **Region** | Where the user lives, chosen during setup (Japan, the EU, or the US at launch, or "Other" for anywhere else, which uses the Global set). It decides the default categories. |
| **Default category set** | The categories a new account starts with, defined per region in seed data (see [Default category sets](#default-category-sets)). |
| **Saving target** | The amount the user wants left over at the end of a period. |
| **Spending budget** | What the user may spend on expenses in the period: planned income + extra income received so far − fixed expenses − saving target. |
| **Daily allowance** | How much the user can spend today and stay on track (see [BR-CALC-03](#calculations)). |
| **Remaining today** | Daily allowance − what the user has spent today. |
| **Overspent period** | A period whose expenses so far, today's included, are more than its spending budget (see [BR-CALC-03](#calculations)). |

## Scope

**In the first release:**

- Accounts: sign-in with Apple or Google, sign-out, account deletion
- Settings: language, region, account currency, period start day, big purchase spread
- Saving periods, planned and extra income, fixed expenses, and the saving target
- Expense recording, including big purchases and optional location
- Recording an expense from an iOS shortcut
- Today's status and the progress chart
- Expense history, past periods, and trends
- Custom categories
- Offline expense recording with later sync

**Out of the first release:** see [Future](#future).

## Functional requirements

Requirement IDs are stable. Refer to them from designs, tickets, and tests, and never reuse an ID. **Must** requirements are needed for the first release. **Should** requirements are wanted in it, but can slip to a later release.

### Accounts

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-ACC-01 | Must | A person signs in with **Sign in with Apple** or **Sign in with Google**, on both iOS and Android. The first sign-in creates the account. There is no email and password sign-in. |
| BR-ACC-02 | Must | A signed-in user sees and changes only their own data. No user can read or change another user's data. |
| BR-ACC-03 | Must | A user stays signed in across app restarts until they sign out or the session expires. A session expires after **90 days without use**: every use of the app extends it, so only someone who hasn't opened the app for 90 days has to sign in again. Signing out ends the session on that device only. |
| BR-ACC-04 | Must | A user can sign out. If some changes haven't synced yet (BR-OFF-04), the app first tries to sync them. If that fails, it warns that those changes will be lost and lets the user cancel. Signing out removes the account's data from the device; the synced data stays on the server. |
| BR-ACC-05 | Must | A user can delete their account, from Settings. The screen lists what is deleted and says it can't be undone, and the user confirms by typing a word (DELETE, 削除, or SUPPRIMER, in the app's language). Deletion needs a connection. It permanently removes all of their data, including location history, on every device: this device's copy goes at once, unsynced changes included, and every other device is signed out at its next contact with the server and its copy removed. It also revokes the app's access to every Apple and Google sign-in used for the account. If a sign-in can't be revoked at that moment, nothing is deleted and the user is told to try again. A sign-in counts as revoked when the user already removed the app's access. To revoke, the server keeps a token from each sign-in, stored encrypted; a sign-in whose token couldn't be obtained (e.g. Apple was down when the user signed in) can't be revoked until a later sign-in gets one, and deleting the account still removes all data. Another device's changes that never synced stay on that device, as after any session that ends elsewhere (BR-OFF-04), but can't reach the deleted account. |
| BR-ACC-06 | Must | A new user goes through a short setup before reaching the home screen. They choose the region (BR-SET-06) and the account currency, then set the period start day, enter income and fixed expenses, and set a saving target. The region and currency steps can't be skipped. Every other step can be skipped and finished later. The last step summarizes every choice; tapping one opens its step to change it, and finishing that step returns to the summary. Signing in on a device without the account's data first downloads it, so a user who finished setup on another device goes straight to the home screen. If the download fails, the app says so and offers to try again, rather than starting setup. |
| BR-ACC-07 | Must | Lumei identifies a user by their email address. If an Apple or Google sign-in has the same email address as an existing account, it opens that account instead of creating a new one. The user can then sign in to the account with either provider. Only email addresses the provider reports as verified are matched. A sign-in whose email the provider doesn't report as verified is rejected, and the app asks the user to verify the address with the provider first. So every account has a verified email. |
| BR-ACC-08 | Must | A sign-in with a different email address creates a separate account. This includes an Apple sign-in that uses "Hide My Email". |

### Saving periods

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-PER-01 | Must | A user can set the **period start day**: the day of the month a period starts. It is picked from a calendar of the current month, with today marked. Weeks start on Sunday in English and Japanese, and on Monday in French. Every day 1–31 can be picked (BR-PER-02), so in a month shorter than 31 days, the days after its last follow it in a lighter color. Setup and settings use the same calendar (BR-PER-05). Each period ends on the day before the next start day. The default is **1**, which gives calendar months. Start day 25 gives Oct 25 – Nov 24, as in the spreadsheet. |
| BR-PER-02 | Must | If the start day doesn't exist in a month (e.g. 31 in February), the period starts on the last day of that month. |
| BR-PER-03 | Must | A new period is created automatically when the previous one ends. It copies the income, fixed expenses, and saving target of the previous period. The user can then edit any of them for the new period. If the app wasn't opened for a whole period or more, each missed period is created too, one after another, so no dates fall outside a period. |
| BR-PER-04 | Should | A user can change the start or end date of a single period (e.g. payday moved earlier because the 25th is a holiday). The neighbouring period's dates move with it, so periods never overlap or leave gaps. A change that would leave a period with no days, or that would leave an expense outside every period, is rejected. |
| BR-PER-05 | Must | Changing the period start day moves the start of the periods after the current one. Past periods keep their dates, and so does the current period's start. If the change leaves days between the current period's end and the next new start, the user chooses what they belong to: the current period (which then ends the day before the next new start), the next period (which then starts the day after the current period ends), or a period of their own. Every date stays in exactly one period. |
| BR-PER-06 | Must | A period is named after the month that has the most of its days, the later month on a tie, with its year, formatted for the app language: e.g. "November 2026" for Nov 1 – Nov 30 and for Oct 25 – Nov 24, and "October 2026" for Oct 10 – Nov 9. The home screen's title shows the name alone. Where the dates help, e.g. in setup, a period also shows its date range, a calendar month included: "November 2026 (Nov 1 – Nov 30)" and "November 2026 (Oct 25 – Nov 24)". |
| BR-PER-07 | Must | Periods are independent: money saved or overspent in one period does not carry over to the next. |

### Saving target

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-TGT-01 | Must | A user can set the saving target of the current period and of future periods. A future period starts with the target of the period before it (BR-PER-03), so changing the current period's target also sets it for the periods after it, until it is changed again. Past periods' targets can be changed too (BR-HIS-03). Clearing a target sets it to 0. |
| BR-TGT-02 | Must | Changing the target updates the daily allowance and the chart immediately. |
| BR-TGT-03 | Should | The app warns the user when the target is greater than income − fixed expenses, since no spending could meet it. The app still accepts the target. |

### Income and fixed expenses

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-INC-01 | Must | A user can add, edit, and delete income items of a period. Each item has an icon, a name, an amount, and an optional note (e.g. 💼 "Salary", ¥640,808, "after tax"); the icon is one emoji, 💰 until one is chosen, as for a fixed expense (BR-INC-02), and can repeat as a fixed expense can (BR-INC-07), e.g. every 2 weeks for a salary paid fortnightly. A period can have any number of items. They are edited as fixed expenses are (BR-INC-02): a compact list of each item's icon and name, its amount for the period (BR-CALC-11), and how it repeats, then the period's total, with "Add", centered under the list; tapping an item, or "Add", opens the same sheet as a fixed expense's, with its amount at the top, then its icon beside its name, its note, and its repeat, and Save and Delete. Each item saves on its own, and deleting one offers to undo for a few seconds. |
| BR-INC-02 | Must | A user can add, edit, and delete fixed expense items of a period. Each item has an icon, a name, an amount, and an optional note (e.g. "Originally ¥50,000"). The icon is one emoji the user chooses, as for a category (BR-CAT-02); it is 💰 until one is chosen, and clearing it brings 💰 back. The period's fixed expenses open with a ring filled to their total's share of the period's planned income (BR-INC-01), with the total, large and bold, over the share, e.g. "33% of total income" with only "33%" in bold; without planned income the ring is empty and says so. The ring is green while the share shown is 50% or less, amber up to 75%, and red from 76%; as it fills, it fades to the next color as it passes each, e.g. a ring filling to 70% turns from green to amber at 50%. It fills from empty as the list opens and moves as items change, as the home screen's rings do, while the total and the share count up with it, e.g. from 0% to 33%. Under it, the fixed expenses are a compact list: each item's icon and name, its amount for the period (BR-CALC-11), and how it repeats (BR-INC-07), then the period's total. Tapping an item opens it in a sheet: from the top, its amount in large bold text with no text box, centered, with a gray underline that grows from the left to its full width when editing starts and shrinks back to the left when it ends, then its icon beside its name, its note in a field several lines tall, labelled "Note", and its repeat, with Save and Delete. "Add", centered under the list, opens the same sheet empty. Each item saves on its own, and deleting one offers to undo for a few seconds. |
| BR-INC-03 | Must | Edits apply to the selected period only. Earlier and later periods keep their own items. A period created after the edit copies the edited items (BR-PER-03). |
| BR-INC-04 | Must | An amount of 0 is allowed. It keeps an item visible for a month in which it isn't charged (e.g. "House Rent", ¥0). |
| BR-INC-05 | Should | A user can reorder income and fixed expense items. |
| BR-INC-06 | Must | A user can record, edit, and delete **extra income**: an amount greater than 0 (BR-EXP-08), an optional description, and a date and time, which default to now and follow the same limits as an expense's (BR-EXP-02). It belongs to the period containing its date, and adds to that period's spending budget from that date on (BR-CALC-02). It doesn't repeat: the next period doesn't copy it. Its sheet shows the amount at the top as a fixed expense's does (BR-INC-02). |
| BR-INC-07 | Should | A fixed expense or a planned income item (BR-INC-01) can **repeat** every N days, weeks, or months (N from 1 to 99) from its first charge date, e.g. ¥500 every week from Nov 3, or ¥1,200 every 2 months from Oct 15. Its repeat is chosen from None, Daily, Weekly, and Monthly; with None it doesn't repeat and is charged once in each period, as before. A period counts each charge that falls in it (BR-CALC-11), so a weekly ¥500 is ¥2,000 in a period with 4 of its charges and ¥2,500 in one with 5, and a charge every 2 months is ¥0 in a period it skips. The editor shows, under a repeating item, how many times it is charged in the period and what that comes to, e.g. "4 times this period: ¥2,000". The home screen and the period's summary show each fixed expense at its amount for the period. A new period copies the repeat with the item (BR-PER-03). The amount is the amount of one charge. |

### Expenses

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-EXP-01 | Must | A user can record an expense by entering only an **amount** and a **category**. Every other field is optional. Its sheet shows the amount at the top as a fixed expense's does (BR-INC-02). |
| BR-EXP-02 | Must | The date and time default to the moment of entry. The user can change them to an earlier date and time, but not to a later one, and not to a date before the account's first period, which no period would contain. The date is the calendar date in the device's time zone when the expense happened, and it stays that date if the user later changes time zone. |
| BR-EXP-03 | Must | A user can add an optional description. |
| BR-EXP-04 | Must | When the user allows location access, a new expense captures the device's GPS location automatically. The user can move it on a map or remove it before or after saving. Without permission, expenses are recorded without a location and the app keeps working. |
| BR-EXP-05 | Must | A user can mark an expense as a **big purchase** when recording it or later, and can remove the mark later. |
| BR-EXP-06 | Must | A user can edit every field of an expense, and can delete an expense. Deleting asks for confirmation or offers undo. |
| BR-EXP-07 | Must | An expense belongs to the period that contains its date. Changing the date can move it to another period. |
| BR-EXP-08 | Must | The amount is in the account currency and greater than 0. It has at most as many decimals as the currency's minor unit allows (none for JPY, two for the others). Income, fixed expenses, and the saving target follow the same decimal rule, but they can also be 0 (BR-INC-04). Refunds and negative amounts aren't supported in the first release (see [Future](#future)). |
| BR-EXP-09 | Must | Recording an expense takes no more than 3 taps after opening the app: amount, category, save. The home screen offers expense entry directly. |
| BR-EXP-10 | Must | A user can list the expenses of a period, grouped by day with a total for each day. The user can filter the list to one or more categories, chosen together, and see big purchases separately. A filtered list's day totals count only the expenses it shows. The filters are chips above the home screen's expense list (BR-DSH-06): All, then each category with expenses in the period, then, always last, Big purchases when the period has any. Category chips toggle on and off, and the list shows the expenses of every chosen category. All clears them, and so does turning off the last one. Big purchases replaces any chosen categories, and a category chip replaces Big purchases. Choosing another period shows all expenses again. |
| BR-EXP-11 | Should | A user can search expenses by description. |
| BR-EXP-12 | Should | On iOS, a user can record an expense with an **Add Expense** action in the Shortcuts app, without opening Lumei. The action needs iOS 17 or later. It asks for the amount (BR-EXP-08) and the category, offering the active categories in the user's order, each as its emoji and name (BR-CAT-02, BR-CAT-03). It also takes an optional location, which the shortcut gets from Shortcuts' own "Get Current Location" action under Shortcuts' location permission (BR-EXP-04, BR-NFR-01). The expense is dated the moment it is recorded (BR-EXP-02) and isn't a big purchase; the user can change both later in the app (BR-EXP-06). It is saved on the device, offline too (BR-OFF-01), appears in the app straight away (BR-DSH-04), and syncs the next time the app syncs. The action works once the account's setup has finished on the device, and stops on sign-out (BR-ACC-04). The action, its questions, and its messages follow the device language (English, Japanese, or French), not the language chosen in the app's settings (BR-SET-01), since iOS reads them from the app's bundle. The amount is entered as a number with a decimal point, the way Shortcuts asks for one, and its decimals follow BR-EXP-08. The user builds the ready-made shortcut ("Get Current Location", then Add Expense); the app offers no Siri phrase of its own, which couldn't pass a location. Android has no equivalent in the first release. |

### Categories

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-CAT-01 | Must | A new account starts with the [default category set](#default-category-sets) of its region (BR-SET-06). A user whose region has no set of its own gets the Global set. |
| BR-CAT-02 | Must | A user can add a category with a name and an emoji, rename it, change its emoji, and reorder categories. The order is the order shown when recording an expense. A name has at most 30 characters. The emoji is one emoji typed from the keyboard; typing another replaces it. |
| BR-CAT-03 | Must | A user can archive a category. An archived category isn't offered for new expenses, but past expenses keep it and still appear under it in history and trends. A user can unarchive a category, which then goes last in the user's order. Archived categories are listed by name, under the active ones. The last active category can't be archived, so an expense can always be recorded. |
| BR-CAT-04 | Must | Category names are unique per user, among active and archived categories alike. Names are compared without case or the spaces around them, so "coffee" clashes with "Coffee", and the app won't save a clashing name. If two devices create categories with the same name while offline, the one that syncs later gets a number added to its name, e.g. "Coffee (2)". The number counts on from one already in the name: a clashing "Coffee (2)" becomes "Coffee (3)". The user can rename it. |
| BR-CAT-05 | Should | A category can be deleted only if no expense uses it. Otherwise, the app offers to archive it instead. If another device recorded an expense in the category before the deletion synced, the category is archived instead of deleted (BR-CAT-03), so the expense keeps it. |
| BR-CAT-06 | Must | The default categories are named in the app language chosen at setup. Changing the language later (BR-SET-01) renames the default categories the user hasn't renamed into the new language, e.g. "Eat Out" becomes "外食" in Japanese, archived ones included. A category the user renamed or added keeps its name, and so does a default whose new name another category already has (BR-CAT-02). |
| BR-CAT-07 | Must | Default category sets are defined in seed data, not in the app's code. The seed data gives each category its emoji and its name in every supported language. Adding a region or editing a set needs no app update. A change applies only to accounts set up after it. Existing users' categories never change. |

### Default category sets

Initial seed data for the launch regions: Japan, the EU, and the United States. The Global set is for users in any other region. A region's set is complete on its own: it isn't added on top of the Global set. The table shows each category in English; every name in English, Japanese, and French is in the tables after it, which the seed data (`backend/migration/20261104214647_seed_category_sets.up.sql`) matches. Setup names a new account's categories in the app language (BR-CAT-06).

| Region | Categories, in display order |
|--------|------------------------------|
| Global | 🍔 Eat Out, 🛒 Grocery, 🚌 Transport, 🤩 Friends, 🏔️ Leisure, 💊 Medical, 🧴 Beauty, 👕 Fashion |
| Japan | 🍔 Eat Out, 🏪 Konbini, 🚇 Suica, 🛒 Grocery, 🤩 Friends, 🏔️ Leisure, 💊 Medical, 🧴 Beauty, 👘 Fashion (the spreadsheet's categories) |
| EU | 🍔 Eat Out, 🥖 Bakery, 🛒 Grocery, 🚌 Transport, 🤩 Friends, 🏔️ Leisure, 💊 Pharmacy, 🧴 Beauty, 👕 Fashion |
| United States | 🍔 Eat Out, ☕ Coffee, 🛒 Grocery, ⛽ Gas, 🚌 Transit, 🤩 Friends, 🏔️ Leisure, 💊 Medical, 🧴 Beauty, 👕 Fashion |

**Region names**, as setup's region choice shows them (BR-SET-06):

| Region | English | Japanese | French |
|--------|---------|----------|--------|
| `jp` | Japan | 日本 | Japon |
| `eu` | European Union | 欧州連合（EU） | Union européenne |
| `us` | United States | アメリカ合衆国 | États-Unis |
| `global` | Other | その他 | Autre |

**Category names**, the same in every region that has the category:

| Key | English | Japanese | French |
|-----|---------|----------|--------|
| `eat_out` | Eat Out | 外食 | Restaurant |
| `grocery` | Grocery | 食料品 | Courses |
| `transport` | Transport | 交通 | Transports |
| `friends` | Friends | 交際 | Amis |
| `leisure` | Leisure | レジャー | Loisirs |
| `medical` | Medical | 医療 | Santé |
| `beauty` | Beauty | 美容 | Beauté |
| `fashion` | Fashion | ファッション | Mode |
| `konbini` | Konbini | コンビニ | Konbini |
| `suica` | Suica | Suica | Suica |
| `bakery` | Bakery | パン屋 | Boulangerie |
| `pharmacy` | Pharmacy | 薬局 | Pharmacie |
| `coffee` | Coffee | コーヒー | Café |
| `gas` | Gas | ガソリン | Essence |
| `transit` | Transit | 公共交通 | Transports en commun |

### Settings

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-SET-01 | Must | The app is available in **English, Japanese, and French**. On first launch it uses the device language if it is one of these, and English otherwise. A user can change the language at any time in the app's settings. |
| BR-SET-02 | Must | Dates, numbers, and currency amounts are formatted for the app language, e.g. "¥4,865" in English, "￥4,865" in Japanese, and "4 865 ¥" in French. Amount fields group the digits the same way as the user types, e.g. "1,234.5" in English and "1 234,5" in French. |
| BR-SET-03 | Must | During setup, a user chooses the **account currency** from the [supported currencies](#currencies). The currency of the region chosen in the step before (BR-SET-06) is suggested: JPY for Japan, USD for the United States, and EUR for the EU. For "Other", the device region's currency is suggested when it is supported, and USD otherwise. The suggestion follows the region until the user picks a currency or continues past the currency step. After that, changing the region keeps the chosen currency, so amounts already entered in it aren't cleared. Each region's currency is in the app, not the seed data, so a region added later is suggested the device region's currency until the app learns it. |
| BR-SET-04 | Must | The account currency can't be changed after setup in the first release, and amounts are never converted between currencies. The app shows this before setup is confirmed. |
| BR-SET-05 | Must | A user can choose the **big purchase spread**: **Days left** (the default) or **Whole period**. The one setting applies to all of the user's big purchases. Changing it updates the current and past periods' charts. Daily allowances and period results don't change (see [Calculations](#calculations)). |
| BR-SET-06 | Must | During setup, the app asks which **region** the user lives in. It preselects the region detected from the device's region setting (any EU member state maps to EU), not from GPS, since location permission may not be granted yet. The choices are every region with its own [default category set](#default-category-sets), plus "Other", which uses the Global set. The language (BR-SET-01) and the region are each chosen from a dropdown, under a world map with shaded terrain that zooms to the chosen region's countries: on their mainlands, e.g. mainland France without its overseas regions, and the US without Alaska and Hawaii. "Other" shows the whole world. Disputed areas that any region's country (Japan, the EU's, the US) is party to, as administrator or claimant, are light green, with a dot for islands too small to see (e.g. the Northern Territories, Takeshima, Northern Cyprus, Gibraltar). "Other" shows no disputed areas. The Senkaku Islands are shown as Japan's, following the Japanese government's position that there is no dispute. Under the region, the categories it starts with are shown, each with its emoji and its name in the app language. |
| BR-SET-07 | Should | A user can change the region later in settings. The app then offers to add the new region's default categories that the user doesn't already have. Existing categories and expenses aren't changed. |

### Currencies

The supported currencies are the major currencies listed by [OANDA](https://www.oanda.com/currency-converter/en/currencies/majors/):

| Code | Currency | Minor unit |
|------|----------|------------|
| AED | UAE dirham | 0.01 |
| AUD | Australian dollar | 0.01 |
| BRL | Brazilian real | 0.01 |
| CAD | Canadian dollar | 0.01 |
| CHF | Swiss franc | 0.01 |
| CNY | Chinese yuan renminbi | 0.01 |
| EUR | Euro | 0.01 |
| GBP | British pound | 0.01 |
| HKD | Hong Kong dollar | 0.01 |
| INR | Indian rupee | 0.01 |
| JPY | Japanese yen | 1 |
| MXN | Mexican peso | 0.01 |
| MYR | Malaysian ringgit | 0.01 |
| PHP | Philippine peso | 0.01 |
| SAR | Saudi riyal | 0.01 |
| SEK | Swedish krona | 0.01 |
| SGD | Singapore dollar | 0.01 |
| THB | Thai baht | 0.01 |
| USD | US dollar | 0.01 |
| ZAR | South African rand | 0.01 |

### Today's status (home screen)

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-DSH-01 | Must | The home screen shows, for today: the **daily allowance**, **spent today**, and **remaining today** (BR-CALC-03, BR-CALC-04). Remaining today is the most prominent number, except while the period is overspent (BR-DSH-02). Spent today also shows as a ring filling toward the daily allowance, with the share used in its center. Today's numbers are colored by that share: green below 65%, amber from 65%, and red from 80%, over the allowance and while the period is overspent included. |
| BR-DSH-02 | Must | When remaining today is negative, the app shows it as a negative amount in the overspend color, written the app language's way (e.g. "-¥1,200" in English, "-1 200 ¥" in French). When the period is **overspent** (BR-CALC-03), the daily allowance shows 0, and by how much the period is over replaces remaining today as the most prominent number, as a negative amount under "Over for this period" (e.g. "-¥2,000"). The budget left (BR-CALC-08) shows as a negative amount the same way. This happens as soon as the expense that takes the period over is saved. |
| BR-DSH-03 | Must | The home screen shows a period summary: planned income, total fixed expenses, total spending to date, saving target, spending budget left (BR-CALC-08), and days left (BR-CALC-01). Extra income and big purchases aren't listed on their own: extra income counts in the budget left (BR-CALC-02), and big purchases in the spending to date. The home screen's title, the period's name (BR-PER-06), opens it as a sheet, for the current period and for a past one (BR-HIS-01), so it is one tap away whichever card is in view. The sheet shows the period's name and date range at the top, with the days left under them. Under those, one bar shows where the period's income goes, from the left: the fixed expenses in red, the spending to date in orange, the budget left in green, and the saving target in blue, each as wide as its amount, with the spending in a deeper orange once the period is overspent (BR-DSH-02). The rest of the summary follows in three groups: **Income** (planned income), **Saving target** (the saving target, then the budget left), and **Expenses** (fixed expenses and spending to date). A row that has a part of the bar starts with a dot of its color. A past period's summary shows its totals as they stood at its end, without the budget left and days left. Income, fixed expenses, and the saving target open their editors (BR-INC-01, BR-TGT-01, BR-HIS-03). The cards (BR-DSH-07) show only their own numbers. |
| BR-DSH-04 | Must | All numbers update as soon as an expense, income, fixed expense, or target changes. This includes changes made offline. After a new expense is recorded, the home screen scrolls up to today's card, whose numbers then count to their new values and whose ring moves to its new share, so the change is seen. |
| BR-DSH-05 | Must | "Today" is the current date in the device's time zone. A day rolls over at local midnight. |
| BR-DSH-06 | Must | Under today's card, the home screen shows the period's expenses or its income, switched with a control that starts on expenses. **Expenses:** first the period's fixed expenses, under a heading with their total, in one compact card that names the items on one line with how many there are, whatever their number, and opens their editor (BR-INC-02), or offers to add some; a filter (BR-EXP-10) leaves them out, since they have no category and aren't big purchases. Then the period's expenses, newest first by the date and time each happened (BR-EXP-02), grouped by day. Each day has a heading with its date ("Today" and "Yesterday" for those days) and the total of its expenses, big purchases at their full amount. Each expense shows its category, amount, time, and whether it is a big purchase. A saved expense appears in the list straight away (BR-DSH-04). **Income:** the period's planned income items with their total, in the same compact card, then its extra income (BR-INC-06) grouped by day the same way, each shown as a positive amount. The add button records an expense or extra income, matching what is shown. Chips above the expenses filter them (BR-EXP-10), and the period's spending by category sits beside the chart, a swipe to the left (BR-HIS-04). |
| BR-DSH-07 | Must | The card with today's numbers is the first of three, side by side, which the user swipes between: **Today**, **This week**, and **This period**, with dots under them showing which is in view. Each card has a title above it, outside the card, which swipes with it: "Today", "This week (4 days left)" with the week's days left, today included, and "This period (16 days left)" with the days left (BR-CALC-01). Inside the card, the most prominent number has no label of its own, except the period's overspend (BR-DSH-02). **This week** shows remaining this week as the most prominent number; a week the period cuts short counts only its days in the period. It also shows spent this week against the weekly allowance (BR-CALC-10), as a ring and as amounts. **This period** shows the budget left (BR-CALC-08) as the most prominent number. It also shows spending to date against the spending budget (BR-CALC-08). While the period is overspent, the week's card shows the period's overspend instead of remaining this week, as today's does (BR-DSH-02). Each card is colored by the share of its allowance spent, in the bands of BR-DSH-01, and red over it. The period's card follows the share of the spending budget spent so far, not the pace against the chart's spending limit (BR-CALC-06). |
| BR-DSH-08 | Should | Once the status cards (BR-DSH-07) have scrolled up out of view, the card in view floats as a thin bar at the top of the home screen, over the list, until they scroll back. The bar shows only that card's title ("Today", "This week", or "This period", without the days left), its most prominent number in its band's color (BR-DSH-01), and its ring, smaller, with the share in its center. Its background is a light tone of the same band's color, as the card's is. The user swipes the bar between the three cards as they swipe the cards, and the bar and the cards always show the same one. Tapping the bar scrolls back up to the cards. Its numbers update as the card's do (BR-DSH-04). It shows only for the current period, whose cards these are. |

### Progress chart

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-CHT-01 | Must | A chart shows each day of the selected period (or, in its recent view, the last few: BR-CHT-06) with: a **bar** for that day's spending (BR-CALC-05), a **line** for cumulative spending, a **line** for the spending limit (BR-CALC-06), and a **marker** for today's cumulative spending. |
| BR-CHT-02 | Must | The chart shows how far the user is from the spending limit today (BR-CALC-06), e.g. "¥8,400 under today's spending limit" or "¥3,000 over today's spending limit". For a past period, it does the same as of the period's last day: "¥8,400 under the period's spending limit". The chart is colored by spending so far against that limit: green below 90%, amber from 90% up to the limit, and red over it. |
| BR-CHT-03 | Must | Bars and lines stop at today. Future days show only the limit line. |
| BR-CHT-04 | Should | In the chart's last 5 days view (BR-CHT-06), tapping a day shows that day's spending, its cumulative spending, and its limit, and opens that day's expenses. The whole period's view doesn't respond to taps, since its days are too narrow to tap one. |
| BR-CHT-05 | Must | The chart is readable in both light and dark mode, and doesn't rely on color alone to tell the series apart. |
| BR-CHT-06 | Should | For the current period, a switch on the chart shows either the whole period or its **last 5 days**: the 5 days ending today, or the period's first 5 days while fewer have passed, so early on it also shows the limit for the days ahead. In the recent view, both axes fit those days alone, so the first days of a period don't sit squeezed in a corner, and each day shows its date. The device remembers the view last chosen; until the user chooses, it shows the whole period. A past period, or one of 5 days or fewer, always shows whole, without the switch. |

### History and trends

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-HIS-01 | Must | A user can browse past periods. For each one, they see its summary (BR-DSH-03), chart, and expenses as they stood at the end of the period. |
| BR-HIS-02 | Must | Each past period shows its result: amount saved (BR-CALC-07), the target, and whether the target was met. |
| BR-HIS-03 | Must | A user can edit or add expenses, income, and fixed expenses in a past period (e.g. a late entry). The period's results are recalculated after the change. |
| BR-HIS-04 | Must | A user can see spending by category for any period, as amounts and as shares of total spending (BR-CALC-09), the largest first. On the home screen it is a card for the period shown, a swipe to the left of the chart, which shows first, with dots to switch between them. Both cards take the chart's height; the spending card's total and bar stay fixed, and its categories scroll under them. Tapping a category chooses that category alone in the expense filters (BR-EXP-10). |
| BR-HIS-05 | Should | A user can see trends across periods: amount saved vs. target per period, and spending per category per period. |

### Offline use

| ID | Priority | Requirement |
|----|----------|-------------|
| BR-OFF-01 | Must | A user can record, edit, and delete expenses without a network connection. |
| BR-OFF-02 | Must | Today's status and the chart for the current period work offline. They reflect the changes the user made offline. |
| BR-OFF-03 | Must | Offline changes sync automatically once the device is back online, without the user doing anything. Syncing runs while the app is open: changes made offline sync the next time the app is open with a connection. A change is never lost or applied twice. |
| BR-OFF-04 | Must | The app shows which changes haven't synced yet. Each expense on the home screen that hasn't synced shows a "not synced" mark, and one the server rejected shows a "couldn't sync" mark instead. The account screen says whether every change has synced, and otherwise how many haven't and how many couldn't. A change the server rejected isn't sent again until the user changes it. When a session ends on the server (it expired, was ended, or its account was deleted), the device removes the account's data if every change has synced, since the server holds it, and otherwise keeps it so signing in again sends the changes. |
| BR-OFF-05 | Must | If the same expense was changed on two devices, the change saved most recently wins. "Most recently" goes by when the user made each change, by the clock of the device it was made on, not by when it reached the server. A change dated more than 5 minutes ahead of the server's clock is rejected, so a device whose clock is wrong can't win every conflict. Deleting an expense wins over editing it, whichever was made first. |
| BR-OFF-06 | Should | Changing income, fixed expenses, the target, periods, and categories works offline too, and syncs by the same rules as expenses (BR-OFF-03 to BR-OFF-05). If this isn't ready in time, these screens may require a connection in the first release. They must then say so clearly. |

## Calculations

All amounts are in the account currency. All dates are calendar dates in the user's time zone. Ranges include both ends.

| ID | Name | Definition |
|----|------|------------|
| BR-CALC-01 | Period length and days left | `period days = end − start + 1`. `days left = end − today + 1` (today counts) while today is in the period. |
| BR-CALC-02 | Spending budget | `budget(d) = Σ planned income (BR-CALC-11) + Σ extra income dated on or before d − Σ fixed expenses (BR-CALC-11) − saving target`, for a day `d` of the period. Where a calculation says `budget` without a day, it means the budget as of today, or as of the period's last day for a past period. Extra income doesn't change the numbers of the days before it arrived. |
| BR-CALC-03 | Daily allowance | `allowance = floor((budget − Σ big purchases in the period − Σ other expenses dated before today) / days left)`, rounded down to the currency's minor unit so it never overstates what can be spent. It is fixed for the day: today's own expenses don't change it. The period is **overspent** when `Σ all expenses in the period`, today's and big purchases included, is greater than the budget. Then the allowance is 0 and `period overspend = Σ all expenses in the period − budget` (BR-DSH-02). |
| BR-CALC-04 | Spent and remaining today | `spent today = Σ expenses dated today, excluding big purchases`. `remaining today = allowance − spent today`. Not shown while the period is overspent (BR-DSH-02), since today's numbers lose their meaning once the whole budget is gone. |
| BR-CALC-05 | Daily spending (chart bars) | `daily spending(d) = Σ expenses dated d, excluding big purchases + Σ share(b, d) over the period's big purchases b`. The share depends on the big purchase spread (BR-SET-05). **Days left:** `share(b, d) = amount(b) / (end − date(b) + 1)` on each day from the purchase date to the end of the period, and 0 before it. **Whole period:** `share(b, d) = amount(b) / period days` on every day of the period. |
| BR-CALC-06 | Spending limit (chart line) | `limit(d) = budget(d) × n / period days`, where `n` is the day number of `d` in the period (1 for the start date). On the last day, the limit equals the budget, so ending at or under the line means the target was met. |
| BR-CALC-07 | Amount saved (period result) | `saved = Σ planned income (BR-CALC-11) + Σ extra income in the period − Σ fixed expenses (BR-CALC-11) − Σ all expenses in the period, big purchases included`. The target is met when `saved ≥ saving target`. |
| BR-CALC-08 | Spending to date and budget left (period summary) | `spending to date = Σ all expenses in the period, big purchases included`. `budget left = budget − spending to date`, negative once the period is overspent (BR-DSH-02). |
| BR-CALC-09 | Spending by category | `spending(c) = Σ expenses in the period in category c, big purchases included`. `share(c) = spending(c) / spending to date` (BR-CALC-08). Fixed expenses have no category and aren't counted. Shares are shown as whole percentages, and a share above 0 that would round to 0 as "<1%", so the shown shares may not add up to exactly 100%. |
| BR-CALC-10 | Weekly allowance | Weeks run Monday to Sunday. A **week** of the period is the part of one that falls in the period, so the period's first and last weeks can have fewer than 7 days. `week days = week end − week start + 1`. `weekly allowance = floor((budget − Σ big purchases in the period − Σ other expenses dated before the week start) × week days / (end − week start + 1))`, rounded down to the currency's minor unit. Like the daily allowance (BR-CALC-03), it is fixed for the week: the week's own expenses don't change it, but a big purchase or extra income does. `spent this week = Σ expenses dated in the week, excluding big purchases`. `remaining this week = weekly allowance − spent this week`. While the period is overspent, the weekly allowance is 0 and remaining this week isn't shown. |
| BR-CALC-11 | Planned income and fixed expenses of a period | `fixed expenses = Σ amount × charges(item)` over the period's fixed expenses, and `planned income = Σ amount × charges(item)` over its planned income items, a charge of income being a payment. Without a repeat, `charges = 1`. With a repeat of every N units from date f, the charges are on f, f + N units, f + 2N units, …, and `charges` is how many of them fall from the period's start to its end, both included; none falls before f. A charge every N months falls on f's day of the month, or on the month's last day when that month is shorter (as BR-PER-02 does for start days), e.g. Jan 31, Feb 28, Mar 31. The whole period's charges come off the spending budget from its first day, as an unrepeated fixed expense does, and the whole period's planned income counts toward it from its first day, as unrepeated planned income does. |

Notes on the definitions:

- A big purchase reduces the allowance of every remaining day equally. It never counts toward "spent today".
- The big purchase spread changes only the chart: which days' bars carry each big purchase, and so the cumulative line and today's distance from the limit. The daily allowance and the period result are the same under both options. Expenses can't be dated in the future (BR-EXP-02), so every big purchase in the allowance has already happened. The part of it that earlier days don't already carry is spread over today and the days left either way.
- An expense recorded for an earlier date doesn't change "spent today". It lowers the allowance from today onward.
- Today's expenses never lower today's allowance; they lower remaining today. Taking them out of both would count them twice, which is the spreadsheet's bug. They do count toward whether the period is overspent, so the allowance drops to 0 the moment the budget runs out.
- The daily allowance is the only value that is rounded. A big purchase share can include a fraction of the minor unit. The chart keeps it exact and rounds it only for display.

### Worked example (`26Nov` on Oct 29, 2026)

The spreadsheet's numbers, with the period start day set to 25 and JPY as the account currency:

| Input | Value |
|-------|-------|
| Period | Oct 25 – Nov 24 (31 days). 27 days left, today included. |
| Income | ¥640,808 |
| Fixed expenses | ¥70,577 |
| Saving target | ¥400,000 |
| Big purchases | ¥28,000 (🏔️ Leisure) |
| Expenses Oct 25–28 | ¥10,870 |
| Expenses today (Oct 29) | ¥4,137 |

- Budget = 640,808 − 70,577 − 400,000 = **¥170,231**
- Daily allowance = floor((170,231 − 28,000 − 10,870) / 27) = floor(131,361 / 27) = **¥4,865**, under either big purchase spread
- Remaining today = 4,865 − 4,137 = **¥728**

For comparison, the spreadsheet shows ¥575 for remaining today, because it subtracts today's ¥4,137 twice.

## Non-functional requirements

| ID | Area | Requirement |
|----|------|-------------|
| BR-NFR-01 | Privacy | Location is collected only with the user's permission and only when an expense is recorded, never in the background. |
| BR-NFR-02 | Privacy | Financial and location data is never shared with third parties or used for advertising. The app has no analytics, advertising, or crash-reporting services, and the server's logs leave out amounts, descriptions, names, locations, and tokens. The one exception is drawing an expense's map (BR-EXP-04): the platform's map service (Apple Maps on iOS, Google Maps on Android) loads the map around its location, and gets nothing else. The privacy policy and the stores' privacy labels say so. Sign-in talks to Apple and Google only to sign in, and to revoke access when the account is deleted (BR-ACC-05). |
| BR-NFR-03 | Security | All traffic is encrypted in transit and all data is encrypted at rest. The app never handles passwords: Apple and Google handle sign-in. A release build talks to the API only over HTTPS. On the device, the data is encrypted by the operating system (iOS Data Protection, Android file-based encryption), and it is kept out of Android's cloud backups; the session tokens are in the Keychain or Keystore. On the server, the database and its backups are encrypted, and so are the Apple and Google tokens it stores. |
| BR-NFR-04 | Performance | Saving an expense updates the home screen within 1 second, online or offline. |
| BR-NFR-05 | Availability | If the API is unreachable, the app falls back to offline mode (BR-OFF-01 to BR-OFF-04). It doesn't block the user. |
| BR-NFR-06 | Correctness | Amounts are stored and calculated as integers in the currency's minor unit (e.g. cents for USD), never as floating-point values. |
| BR-NFR-07 | Accessibility | Supports the OS font-size setting and screen readers. Every number on the home screen and chart has a text equivalent. The chart reads as a summary of its dates and today's numbers, and a screen reader steps through its days, one swipe per day, hearing each day's spending, spending so far, and limit. Amounts that count to a new value are read at their new value, and today's ring says its color in words (on track, getting close, near or over the limit). Error messages are announced when they appear. The undo offer after a deletion (BR-EXP-06) stays 15 seconds instead of 5 while a screen reader is on. |
| BR-NFR-08 | Localization | Every user-facing text, including errors and notifications, is available in English, Japanese, and French. |

## Assumptions

Items not yet decided. When one is decided, update this document and remove its row.

| Item | Assumption |
|------|------------|
| The floating bar's priority and past periods (BR-DSH-08) | It is a Should, not a Must. A past period's result card (BR-HIS-02) doesn't float, since it has no ring. |
| "Total income" on the fixed expenses' ring (BR-INC-02) | It is the period's planned income, each item at its amount for the period (BR-CALC-11). Extra income (BR-INC-06) isn't counted, since it arrives during the period and would move the share as it does. |
| Leaving setup before confirming it (BR-ACC-06) | Nothing is saved until the user confirms the last step. Setup starts again from the first step at the next launch. |
| Reordering income and fixed expenses (BR-INC-05) | A period's planned income and fixed expenses are reordered in their lists by dragging a row by its handle, as the categories are (BR-CAT-02); the new order is saved at once. In setup, with two items or more: "Reorder" turns the item cards into rows to drag by their handle, as the categories are (BR-CAT-02), and "Done" turns them back. Screen readers move a row with "Move up" and "Move down". The new order is saved with the list. |
| Deleting a category (BR-CAT-05) | "Delete category" is in the category's edit sheet. A category no expense uses is deleted at once, with a few seconds to undo, as an expense's deletion offers (BR-EXP-06); undoing puts it back in its place. For one with expenses, the app says how many and offers to archive it instead. An archived category with expenses offers no deletion, and the last active category can't be deleted, as it can't be archived (BR-CAT-03). Deleted expenses don't count as using it. An expense recorded on another device before it learned of the deletion keeps the category whichever syncs first: if the deletion synced first, the category comes back, archived. |
| Tapping a day of the chart (BR-CHT-04) | In the last 5 days view, it opens a sheet for the day: its spending as the bar shows it, the spending so far, and the limit by that day, then the day's expenses, which open to edit and swipe to delete as on the home screen. When the day's bar holds a share of big purchases, the sheet says so, since the list shows them at their full amount. Days after today have nothing to open. In that view, a screen reader opens the day it stepped to (BR-NFR-07) with a double-tap. A past period, which shows only whole (BR-CHT-06), has no days to tap. |

| Repeating fixed expenses and planned income (BR-INC-07) | A repeat's first charge date defaults to the period's first day, or today when the period is the current one. N is limited to 1–99. An older app version that saves a repeating fixed expense, without knowing repeats, removes its repeat, since rows are sent whole. |

| Planned income's icon (BR-INC-01) | Its default is 💰, the same as a fixed expense's, and the home screen's planned card doesn't show it, as it doesn't for fixed expenses. |

| Renaming default categories on a language change (BR-CAT-06) | The names in each language come from the API's category sets, so the rename happens only when the device is online as the language changes; offline, the names stay, and they aren't renamed later. |

Add new rows as `| Item | Assumption |`.

## Future

Requirements recognised but out of the first release:

- Import of the existing Excel workbook (`Income - Expense (2026).xlsx`).
- Carrying leftover or overspent money into the next period.
- Shared budgets between users (e.g. a household).
- Refunds and negative expenses.
- **Shared expenses:** marking part of an expense as paid back by others (e.g. friends paying their share of a dinner), so spending by category shows only the user's share. Until then, money paid back is recorded as extra income (BR-INC-06), and the expense counts in full under its category.
- **Currency conversion:**
  - recording an expense in a currency other than the account currency (e.g. while travelling), converted into the account currency
  - changing the account currency, with existing amounts converted
- **Future-dated expenses,** e.g. recording a planned purchase ahead of time. This needs the daily allowance and big purchase spread rules revisited, because [Calculations](#calculations) assumes every expense has already happened.
- Linking sign-ins whose email addresses differ to one account (e.g. an Apple sign-in using "Hide My Email").
- Choosing the big purchase spread per purchase.
- Languages other than English, Japanese, and French.
- Receipt photos attached to expenses.
- Reminders, e.g. "You haven't recorded anything today", or an alert when remaining today goes negative.
- Home screen widgets showing remaining today.
- Data export (CSV).
- Bank and card integration for automatic expense import.
- Showing expenses on a map, using the recorded locations.
- Syncing in the background while the app is closed (see BR-OFF-03).
