// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import journal from './meta/_journal.json';
import m0000 from './0000_init.sql';
import m0001 from './0001_expenses.sql';
import m0002 from './0002_sync_state.sql';
import m0003 from './0003_next_period_end.sql';
import m0004 from './0004_extra_incomes.sql';
import m0005 from './0005_fixed_expense_repeat.sql';
import m0006 from './0006_fixed_expense_icon.sql';
import m0007 from './0007_income_note_repeat.sql';
import m0008 from './0008_income_icon.sql';
import m0009 from './0009_indexes.sql';

  export default {
    journal,
    migrations: {
      m0000,
m0001,
m0002,
m0003,
m0004,
m0005,
m0006,
m0007,
m0008,
m0009
    }
  }
  