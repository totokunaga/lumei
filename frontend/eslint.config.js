const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const eslintPluginPrettierRecommended = require('eslint-plugin-prettier/recommended');

module.exports = defineConfig([
  expoConfig,
  eslintPluginPrettierRecommended,
  {
    ignores: ['dist/*', 'src/api/generated/*', 'drizzle/*'],
  },
  {
    // Records are written only through `write` (src/db/records/write.ts), which
    // sets the sync columns and announces the change (BR-OFF-03, BR-NFR-04).
    // The sync engine writes pulled rows and push answers as they come.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/db/records/write.ts', 'src/sync/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'CallExpression[callee.property.name=/^(insert|update|delete)$/][callee.object.name=/^(db|tx)$/]',
          message: 'Write records through `write` in src/db/records/write.ts.',
        },
        {
          selector:
            "CallExpression[callee.property.name=/^(insert|update|delete)$/][callee.object.property.name='db']",
          message: 'Write records through `write` in src/db/records/write.ts.',
        },
        {
          selector:
            "CallExpression[callee.property.name=/^(insert|update|delete)$/][callee.object.callee.name='database']",
          message: 'Write records through `write` in src/db/records/write.ts.',
        },
      ],
    },
  },
]);
