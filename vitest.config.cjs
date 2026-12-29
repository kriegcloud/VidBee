// The contained source oracle mounts dependency inputs read-only. Keep module
// caches disabled; CJS config loading also avoids Vite temporary ESM output.
const { availableParallelism } = require("node:os")
const { createRequire } = require("node:module")
const { dirname, join, resolve } = require("node:path")

const desktop = resolve(__dirname, "apps/desktop")
const requireFromDesktop = createRequire(join(desktop, "package.json"))
const react = dirname(requireFromDesktop.resolve("react/package.json"))
const reactDom = dirname(requireFromDesktop.resolve("react-dom/package.json"))

// The app build compiles `~icons/*` from the icon sets. Tests only need a component.
const iconStubs = {
  name: "icon-stubs",
  enforce: "pre",
  resolveId: { filter: { id: /^~icons\// }, handler: (id) => `\0${id}` },
  load: { filter: { id: /^\0~icons\// }, handler: () => "export default () => null" },
}

module.exports = {
  plugins: [iconStubs],
  test: {
    fsModuleCache: false,
    // Desktop integration files also spawn fixture processes. Bound their overlap on large development and CI hosts.
    maxWorkers: Math.min(4, Math.max(1, availableParallelism() - 1)),
    // Wait for a host-wide slot, so several worktrees testing at once cannot use up the memory.
    globalSetup: join(__dirname, "scripts/test-slot.mjs"),
    // Many cases load whole parts of the app, compile sources or open real databases. Vitest's 5 s
    // default measured how busy the host was, not a hang. Packages that start their tests in their
    // own folder do not read this file.
    testTimeout: 30_000,
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@main": resolve(desktop, "src/main"),
      "@renderer": resolve(desktop, "src/renderer/src"),
      "@shared": resolve(desktop, "src/shared"),
      react,
      "react-dom": reactDom,
      "react/jsx-runtime": join(react, "jsx-runtime.js"),
      "react/jsx-dev-runtime": join(react, "jsx-dev-runtime.js")
    }
  }
}
