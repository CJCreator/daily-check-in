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
      ".vercel",
      ".swarm",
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
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": "warn",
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
    // REM-051 (SRV-45): a *.functions.ts wrapper must not statically import a
    // *.server.ts module, except authz.server. A static import is hoisted into
    // the client bundle unless the Start compiler strips it. Dynamic
    // import("...server") inside the handler is allowed.
    // Warning level on purpose: src/lib/approvals.functions.ts (approval-authority.server)
    // and src/lib/fnf.functions.ts (pdf.server) violate it today. Move those imports to
    // dynamic import in the handler, then raise this to "error". The paths list
    // below repeats the server-only check because this block replaces the base rule.
    files: ["src/**/*.functions.ts"],
    rules: {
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
          patterns: [
            {
              group: ["*.server", "**/*.server", "!**/authz.server"],
              message:
                "Do not statically import a *.server module from a *.functions.ts file (REM-051). Import it with await import() inside the handler. authz.server is the only static exception.",
            },
          ],
        },
      ],
    },
  },
  {
    // REM-035 (SRV-33): server code must not expose raw database text.
    // Error level: all call sites in src/lib throw dbError(error, "<fixed message>").
    files: ["src/lib/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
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
