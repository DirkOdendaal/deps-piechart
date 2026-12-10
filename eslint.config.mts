import js from "@eslint/js";
import json from "@eslint/json";
import markdown from "@eslint/markdown";
import jsdoc from "eslint-plugin-jsdoc";
import prettierRecommended from "eslint-plugin-prettier/recommended";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import type { Config } from "prettier";
import tseslint from "typescript-eslint";

const prettierConfig: Config & Record<string, unknown> = {
  semi: true,
  singleQuote: false,
  trailingComma: "all",
  printWidth: 100,
  tabWidth: 2,
  plugins: ["@trivago/prettier-plugin-sort-imports"],
  importOrder: ["<BUILTIN_MODULES>", "<THIRD_PARTY_MODULES>", "^[./]"],
  importOrderSeparation: true,
  importOrderSortSpecifiers: true,
};

const codeFiles = ["**/*.{js,mjs,cjs,ts,mts,cts}"];

export default defineConfig([
  globalIgnores(["package-lock.json", "dist/", "coverage/"]),
  {
    files: codeFiles,
    plugins: { js },
    extends: ["js/recommended"],
    languageOptions: { globals: globals.node },
  },
  tseslint.configs.recommended,
  {
    files: ["**/*.json"],
    ignores: ["**/tsconfig*.json"],
    plugins: { json },
    language: "json/json",
    extends: ["json/recommended"],
  },
  {
    // tsconfig files allow comments (JSONC)
    files: ["**/tsconfig*.json"],
    plugins: { json },
    language: "json/jsonc",
    extends: ["json/recommended"],
  },
  {
    files: ["**/*.md"],
    plugins: { markdown },
    language: "markdown/gfm",
    extends: ["markdown/recommended"],
  },
  {
    files: codeFiles,
    extends: [prettierRecommended],
    rules: {
      "prettier/prettier": ["error", prettierConfig, { usePrettierrc: false }],
      "no-console": "error",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          args: "after-used",
          ignoreRestSiblings: false,
          argsIgnorePattern: "^_.*?$",
        },
      ],
      "@typescript-eslint/array-type": ["error", { default: "generic", readonly: "generic" }],
      "padding-line-between-statements": [
        "warn",
        { blankLine: "always", prev: "*", next: "return" },
        { blankLine: "always", prev: ["const", "let", "var"], next: "*" },
        { blankLine: "any", prev: ["const", "let", "var"], next: ["const", "let", "var"] },
      ],
    },
  },
  {
    // Every function and class in the source needs a doc comment, so contributors can see what
    // it does without reading its body. Tests are left out: their describe/it names document them.
    files: ["src/**/*.ts"],
    extends: [jsdoc.configs["flat/recommended-typescript-error"]],
    rules: {
      "jsdoc/require-jsdoc": [
        "error",
        {
          require: {
            FunctionDeclaration: true,
            ClassDeclaration: true,
            MethodDefinition: true,
            // Covered by the contexts below, so callbacks like `items.map((x) => ...)` are exempt.
            ArrowFunctionExpression: false,
            FunctionExpression: false,
          },
          contexts: [
            // Named top-level arrow functions: `const name = () => ...` and `export const ...`.
            "Program > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression",
            "Program > ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression",
          ],
          checkConstructors: false,
        },
      ],
      // The comment has to say something, not just exist.
      "jsdoc/require-description": "error",
      // TypeScript already states parameter and return types, so @param and @returns tags are
      // optional. When they are written, they must match the signature and have a description.
      "jsdoc/require-param": "off",
      "jsdoc/require-returns": "off",
    },
  },
  {
    // The CLI entry point is the only place allowed to print to the terminal.
    files: ["src/cli.ts"],
    rules: { "no-console": "off" },
  },
]);
