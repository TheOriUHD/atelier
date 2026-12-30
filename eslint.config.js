import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['.claude/**', '**/dist/**', '**/dist-firefox/**', '**/dist-panel/**', 'research/**', '**/out/**', '**/release/**', '**/coverage/**', '**/.wrangler/**', '**/.astro/**', 'design/reference/**', 'design/scripts/*.js', '**/*.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { globals: { ...globals.node }, ecmaVersion: 2024, sourceType: 'module' },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-dynamic-delete': 'off',
    },
  },
  // The website's scripts run in the visitor's browser, as plain scripts.
  { files: ['apps/site/public/**/*.js', 'apps/media/public/**/*.js'], languageOptions: { globals: { ...globals.browser }, sourceType: 'script' } },
  {
    files: ['packages/ui/**/*.{ts,tsx}', 'apps/admin/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      // The composer and dialog inputs take focus on open, on purpose.
      'jsx-a11y/no-autofocus': 'off',
    },
  },
  // Browsers keep these to https and localhost: on a server opened as http://192.168.1.20:7340 they are missing, and a
  // script that calls one as it loads leaves the page blank.
  {
    files: ['packages/ui/**/*.{ts,tsx}', 'packages/client/src/**/*.ts', 'packages/protocol/src/**/*.ts'],
    ignores: ['**/*.test.{ts,tsx}', 'packages/ui/src/lib/clipboard.ts', 'packages/ui/src/lib/image-files.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[property.name='randomUUID']", message: 'Missing over plain http: use newId() from packages/ui/src/lib/new-id.ts.' },
        { selector: "MemberExpression[property.name='subtle']", message: 'Missing over plain http: do it in the backend.' },
        { selector: "MemberExpression[object.name='navigator'][property.name='clipboard']", message: 'Missing over plain http: use copyText() from packages/ui/src/lib/clipboard.ts, which has another way and says when it fails.' },
      ],
    },
  },
  // The terminal app's screens are React too (Ink).
  {
    files: ['apps/cli/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
);
