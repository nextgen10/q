import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "backend/**",
      "**/__tests__/**",
    ],
  },
  {
    // The codebase carries a large pre-existing `any` / unused-vars debt.
    // Keep these as warnings so `npm run lint` stays a useful signal without
    // a wall of build-blocking errors; tighten to "error" as the debt is paid.
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": "warn",
    },
  },
];

export default eslintConfig;
