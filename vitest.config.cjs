// The contained source oracle mounts dependency inputs read-only. Keep module
// caches disabled; CJS config loading also avoids Vite temporary ESM output.
const { availableParallelism } = require("node:os");
const path = require("node:path");

module.exports = {
  resolve: {
    alias: {
      "@renderer": path.resolve(__dirname, "apps/desktop/src/renderer/src"),
      "@shared": path.resolve(__dirname, "apps/desktop/src/shared"),
    },
  },
  test: {
    fsModuleCache: false,
    // Desktop integration files also spawn fixture processes. Bound their overlap on large CI hosts.
    maxWorkers: process.env.CI === "true" ? Math.min(4, Math.max(1, availableParallelism() - 1)) : undefined,
  },
};
