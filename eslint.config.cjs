"use strict";

const security = require("eslint-plugin-security");

module.exports = [
  { ignores: ["**/node_modules/**", "public/vendor/**", "public/uploads/**", "**/*.min.js", "data/**", "output/**", "outputs/**", "release-output/**", "tv-apk/**"] },
  {
    files: ["**/*.{js,cjs,mjs}"],
    plugins: { security },
    rules: {
      ...security.configs.recommended.rules,
      "no-unreachable": "error",
      "no-constant-condition": ["error", { checkLoops: false }],
      "no-duplicate-case": "error",
      "no-dupe-args": "error",
      "no-dupe-keys": "error",
    },
  },
];
