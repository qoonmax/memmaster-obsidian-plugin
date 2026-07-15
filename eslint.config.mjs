// eslint.config.mjs
import tsparser from "@typescript-eslint/parser";
import { defineConfig } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  {
    ignores: ["node_modules/**", "main.js", "*.mjs"],
  },
  ...obsidianmd.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tsparser,
      parserOptions: { project: "./tsconfig.json" },
      globals: {
        // Browser globals
        document: "readonly",
        window: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        requestAnimationFrame: "readonly",
        cancelAnimationFrame: "readonly",
        // Obsidian globals
        activeWindow: "readonly",
        createDiv: "readonly",
        createEl: "readonly",
        // Node.js globals
        console: "readonly",
        process: "readonly",
        module: "readonly",
        require: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/require-await": "error",
    },
  },
  {
    files: ["test/e2e/**/*.ts", "wdio.conf.mts"],
    languageOptions: {
      parser: tsparser,
      parserOptions: { project: "./tsconfig.e2e.json" },
    },
    rules: {
      "@typescript-eslint/await-thenable": "off",
    },
  },
]);
