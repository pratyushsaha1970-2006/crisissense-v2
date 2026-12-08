// ESLint flat config for CrisisSense (TypeScript + React).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";

export default tseslint.config(
  {
    ignores: ["dist/**", "coverage/**", "node_modules/**", "eval/results/**"]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["client/**/*.{ts,tsx}", "tests/**/*.tsx"],
    languageOptions: {
      globals: { ...globals.browser }
    },
    plugins: {
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules
    }
  },
  {
    files: ["server/**/*.ts", "api/**/*.ts", "scripts/**/*.ts", "tests/**/*.ts"],
    languageOptions: {
      globals: { ...globals.node }
    }
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "no-console": ["error", { allow: ["warn", "error", "info"] }],
      eqeqeq: ["error", "always"],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "No raw HTML: render text only (XSS protection)."
        }
      ]
    }
  },
  {
    files: ["scripts/**/*.ts", "server/src/index.ts"],
    rules: { "no-console": "off" }
  },
  // Size and complexity limits, enforced in CI so modules stay small and readable.
  {
    files: ["server/**/*.ts", "api/**/*.ts", "scripts/**/*.ts"],
    rules: {
      "max-lines-per-function": ["error", { max: 80, skipBlankLines: true, skipComments: true }],
      "max-lines": ["error", { max: 350, skipBlankLines: true, skipComments: true }],
      complexity: ["error", 15],
      "max-depth": ["error", 4],
      "max-params": ["error", 4]
    }
  },
  // React components are mostly JSX, so the client limits are warnings with a higher bar.
  {
    files: ["client/**/*.{ts,tsx}"],
    rules: {
      "max-lines-per-function": ["warn", { max: 150, skipBlankLines: true, skipComments: true }],
      "max-lines": ["warn", { max: 350, skipBlankLines: true, skipComments: true }],
      complexity: ["warn", 15],
      "max-depth": ["error", 4]
    }
  },
  // Translation dictionaries are data, not logic.
  {
    files: ["client/src/i18n/strings.*.ts"],
    rules: { "max-lines": "off" }
  },
  {
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "prefer-const": "error",
      "no-else-return": "error"
    }
  }
);
