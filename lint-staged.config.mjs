export default {
  "*.{ts,tsx,mts,cts}": ["eslint --max-warnings 0", "prettier --write"],
  "*.{js,jsx,cjs,mjs,json,yaml,yml}": "prettier --write",
};
