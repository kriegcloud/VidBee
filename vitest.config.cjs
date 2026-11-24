// The contained source oracle mounts dependency inputs read-only. Keep module
// caches disabled; CJS config loading also avoids Vite temporary ESM output.
const path = require("node:path");

module.exports = {
  resolve: {
    alias: {
      "@renderer": path.resolve(__dirname, "apps/desktop/src/renderer/src"),
      "@shared": path.resolve(__dirname, "apps/desktop/src/shared"),
    },
  },
  test: { fsModuleCache: false },
};
