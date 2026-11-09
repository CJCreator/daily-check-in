import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      ".output",
      ".vinxi",
      ".kilo",
      ".scratch",
      ".claude",
      ".agents",
      "src/integrations/supabase/types.ts",
      "src/integrations/supabase/previewAuthStorage.ts",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      "@typescript-eslint/no-unused-vars": "off",
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: ["tests/**/*.{ts,tsx}"],
    rules: {
      "react-hooks/rules-of-hooks": "off",
    },
  },
  {
    files: ["src/components/ui/**/*.{ts,tsx}", "src/components/StatusChip.tsx"],
    rules: {
      "react-refresh/only-export-components": "off",
    },
  },
  {
    // REM-035 (SRV-33): server code must not expose raw database text.
    // Warning level on purpose: existing call sites are swept in REM-046..050
    // and REM-080. Fix by throwing dbError(error, "<fixed message>") instead.
    files: ["src/lib/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "warn",
        {
          selector:
            "ThrowStatement > NewExpression[callee.name='Error'] > MemberExpression[property.name='message']",
          message:
            "Do not throw new Error(error.message): it can expose raw database text. Use dbError(error, '<fixed message>') from @/lib/server-utils.server.",
        },
        {
          selector:
            "ThrowStatement > NewExpression[callee.name='Error'] > ChainExpression > MemberExpression[property.name='message']",
          message:
            "Do not throw new Error(error?.message): it can expose raw database text. Use dbError(error, '<fixed message>') from @/lib/server-utils.server.",
        },
        {
          selector: "ThrowStatement > Identifier[name=/^(error|\\w+Err)$/]",
          message:
            "Do not rethrow a PostgREST error object: it is not an Error and may carry raw database text. Throw dbError(error, '<fixed message>') instead.",
        },
      ],
    },
  },
  eslintPluginPrettier,
);
