import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

export default defineConfig(
  {
    ignores: ['**/node_modules', '**/dist', '**/out', 'plans/**', '.stryker-tmp/**', 'reports/**']
  },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect'
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules
    }
  },
  // [US-128] The e2e suite runs on the pinned clock (E2E_NOW / E2E_TODAY in e2e/dates.ts), so a
  // spec that reads the real clock fails on some days and passes on others. A `Date.now()`
  // inside a template literal only makes a unique temp-file name, so it is allowed.
  {
    files: ['e2e/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message:
            'e2e specs must not read the real clock: use E2E_TODAY / e2eDate(n) from e2e/dates.ts.'
        },
        {
          selector:
            "CallExpression[callee.object.name='Date'][callee.property.name='now']:not(TemplateLiteral > CallExpression)",
          message:
            'e2e specs must not read the real clock: use E2E_TODAY / e2eDate(n) from e2e/dates.ts.'
        }
      ]
    }
  },
  eslintConfigPrettier
)
