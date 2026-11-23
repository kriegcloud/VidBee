// The contained source oracle mounts dependency inputs read-only. Keep module
// caches disabled; CJS config loading also avoids Vite temporary ESM output.
const { createRequire } = require("node:module")
const { dirname, join, resolve } = require("node:path")

const desktop = resolve(__dirname, "apps/desktop")
const requireFromDesktop = createRequire(join(desktop, "package.json"))
const react = dirname(requireFromDesktop.resolve("react/package.json"))
const reactDom = dirname(requireFromDesktop.resolve("react-dom/package.json"))

module.exports = {
  test: { fsModuleCache: false },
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
