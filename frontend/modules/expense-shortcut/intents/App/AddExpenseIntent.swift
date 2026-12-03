// The "Add Expense" action in the Shortcuts app (BR-EXP-12). It asks for the
// amount and the category, takes the location from Shortcuts' "Get Current
// Location" (BR-EXP-04), and saves the expense without opening the app.
//
// The prebuild copies this file into the app target (see `app.plugin.js`):
// Shortcuts only finds actions compiled into the app itself, not into a pod.
import AppIntents
import CoreLocation
import Foundation

/// Posted after the action saves an expense, so the app's module tells the
/// JavaScript side to show it and sync it (`ExpenseShortcutModule.swift`).
let expenseShortcutDidAddExpense = Notification.Name("LumeiExpenseShortcutDidAddExpense")

/// Offers the categories a new expense can use, in the user's order
/// (BR-CAT-02, BR-CAT-03), read from the database each time, so new, renamed,
/// and reordered categories show at once. Each is offered as its emoji and
/// name, and passed to the action as its ID.
///
/// The category is a plain string, not an `AppEntity`: built with the iOS 27
/// SDK, iOS 26 can't turn a chosen entity back into one ("CategoryEntity is
/// not a registered AppEntity identifier"), so the action failed there with an
/// internal error before it ran.
@available(iOS 17.0, *)
struct CategoryOptions: DynamicOptionsProvider {
  /// Lists the active categories.
  /// - Returns: One item per category, its ID as the value.
  /// - Throws: `AddExpenseError.notReady` when no one is signed in, or `.saveFailed` if the read fails.
  func results() async throws -> ItemCollection<String> {
    let categories = try shownToUser { try store().activeCategories() }
    return ItemCollection(sections: [
      ItemSection(items: categories.map { IntentItem($0.id, title: "\($0.emoji) \($0.name)") })
    ])
  }
}

/// Records an expense in the signed-in account (BR-EXP-01, BR-EXP-12).
@available(iOS 17.0, *)
struct AddExpenseIntent: AppIntent {
  static let title: LocalizedStringResource = "Add Expense"
  static let description = IntentDescription(
    "Records an expense in Lumei. Pass it the current location from Get Current Location to save where you spent."
  )
  // Saves in the background; the app opens only if the user taps the result.
  static let openAppWhenRun = false

  @Parameter(title: "Amount", requestValueDialog: "How much?")
  var amount: Double

  /// The category's ID, chosen from `CategoryOptions`.
  @Parameter(title: "Category", requestValueDialog: "Category?", optionsProvider: CategoryOptions())
  var category: String

  @Parameter(title: "Location")
  var location: CLPlacemark?

  static var parameterSummary: some ParameterSummary {
    Summary("Add \(\.$amount) in \(\.$category)") {
      \.$location
    }
  }

  /// Saves the expense, dated now (BR-EXP-02), and tells the app. It
  /// finishes quietly, with nothing to show.
  /// - Throws: `AddExpenseError` when no one is signed in, the amount isn't
  ///   valid (BR-EXP-08), the category can't be used (BR-CAT-03), or the save fails.
  func perform() async throws -> some IntentResult {
    guard let account = ShortcutAccount.load() else { throw AddExpenseError.notReady }
    guard let minor = minorUnits(amount, digits: account.minorDigits) else {
      throw AddExpenseError.invalidAmount
    }
    let now = Date()
    let coordinate = location?.location?.coordinate
    try shownToUser {
      try ExpenseStore(url: account.databaseURL()).addExpense(
        id: newRecordID(at: now),
        amount: minor,
        categoryID: category,
        latitude: coordinate?.latitude,
        longitude: coordinate?.longitude,
        now: now
      )
    }
    NotificationCenter.default.post(name: expenseShortcutDidAddExpense, object: nil)
    return .result()
  }
}

/// Runs `body`, turning any store error into an `AddExpenseError`, whose
/// message is in the user's language (BR-NFR-08). Shortcuts would otherwise
/// show the raw error, e.g. SQLite's English message.
/// - Returns: What `body` returns.
/// - Throws: `AddExpenseError` for any error `body` throws.
private func shownToUser<T>(_ body: () throws -> T) throws -> T {
  do {
    return try body()
  } catch let error as AddExpenseError {
    throw error
  } catch ExpenseStoreError.notReady {
    throw AddExpenseError.notReady
  } catch ExpenseStoreError.categoryUnavailable {
    throw AddExpenseError.categoryUnavailable
  } catch {
    throw AddExpenseError.saveFailed
  }
}

/// Why "Add Expense" couldn't save, as Shortcuts shows it.
enum AddExpenseError: Error, CustomLocalizedStringResourceConvertible {
  case notReady
  case invalidAmount
  case categoryUnavailable
  case saveFailed

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .notReady:
      "Open Lumei and finish setting it up first."
    case .invalidAmount:
      "Enter an amount greater than 0, with no more decimals than your currency has."
    case .categoryUnavailable:
      "That category was archived or deleted. Choose another one."
    case .saveFailed:
      "Lumei couldn't save the expense. Try again."
    }
  }
}

/// Opens the signed-in account's database.
/// - Returns: Its store.
/// - Throws: `AddExpenseError.notReady` when no one is signed in or setup hasn't finished.
private func store() throws -> ExpenseStore {
  guard let account = ShortcutAccount.load() else { throw AddExpenseError.notReady }
  return ExpenseStore(url: account.databaseURL())
}
