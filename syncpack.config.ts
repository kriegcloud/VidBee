import type { RcFile } from 'syncpack'

// Every third-party version lives once in the root `catalog` (package.json).
// Workspace manifests reference it with `catalog:` and each other with
// `workspace:^`. Add a dependency by putting its range in the catalog, then
// `"name": "catalog:"` in the consuming package; `bun run deps:check` enforces it.
const config = {
  source: ['package.json', 'apps/*/package.json', 'packages/*/package.json', 'tooling/*/package.json'],
  customTypes: {
    catalog: {
      path: 'catalog',
      strategy: 'versionsByName'
    },
    // Syncpack has no built-in type for optionalDependencies (sherpa-onnx natives).
    optional: {
      path: 'optionalDependencies',
      strategy: 'versionsByName'
    }
  },
  // Versions that `bun run deps:update` leaves alone, or moves only within their
  // major. Each label says why, and after "To move:" how to change the version by
  // hand. `bun run deps:holds` prints them with the newest published versions.
  // Remove a hold when its reason is gone.
  updateGroups: [
    {
      label:
        'The toolchain has the versions that beep-effect pins (D26 in docs/effect-port/PLAN.md). To move: follow "Move the toolchain" in the deps-update skill, in its own pull request.',
      dependencies: ['effect', '@effect/**', 'typescript', 'tsrs', 'vitest', '@biomejs/biome'],
      isIgnored: true
    },
    {
      label:
        'Updates stay within Electron 43. Electron 44 replaced the clipboard module that copies files and images, and removed openAsHidden. To move: port every use of the clipboard module of Electron and of openAsHidden, then test copy and paste on Linux, macOS and Windows.',
      dependencies: ['electron'],
      target: 'minor'
    },
    {
      label:
        'pi 1.5 removed watchEvents() and the AgentEvent stream of the chat session, and moved tool schemas from TypeBox to pi-schema. pi-ai pins typebox exactly, and the permission packages support only these versions of each other. To move: port agent-durable-session.ts and agent-durable-tasks.ts, then change all of them together.',
      dependencies: [
        '@earendil-works/**',
        'typebox',
        '@gotgenes/pi-permission-system',
        '@mzwing/pi-permission-auto-review'
      ],
      isIgnored: true
    },
    {
      label:
        'electron-ipc-decorator 1.0 passes an IpcContext to every call, which breaks about 200 calls in the renderer. To move: nothing, the Effect port removes the package.',
      dependencies: ['electron-ipc-decorator'],
      isIgnored: true
    },
    {
      label:
        'lucide-react 1.0 removed the brand icons (Github, Facebook, Twitter, Instagram) that five files use. To move: choose other icons for them.',
      dependencies: ['lucide-react'],
      isIgnored: true
    },
    {
      label:
        'Drizzle 1.0 is a release candidate, and the newest version by number is a test build. To move: give drizzle-orm and drizzle-kit the version of the npm tag "rc", then run the tests of packages/db.',
      dependencies: ['drizzle-orm', 'drizzle-kit'],
      isIgnored: true
    },
    {
      label:
        'The rollback tests of packages/db run the migrator of the build before Drizzle 1.0. To move: nothing, remove it when a rollback to that build no longer matters.',
      dependencies: ['drizzle-orm-rollback-fixture'],
      isIgnored: true
    },
    {
      label:
        'maigret 0.6 requires curl_cffi, which the sidecar excludes, and maigret 0.5.0 needs exactly this socid-extractor (docs/plans/parties-social-footprint.md). To move: when a maigret release works without curl_cffi, change the catalog and apps/desktop/party-sidecars/uv.lock together, then run setup-party-sidecars.js.',
      dependencies: ['maigret', 'socid-extractor'],
      isIgnored: true
    },
    {
      label:
        'certifi is a Python package, and syncpack cannot look those up on PyPI. To move: change the catalog and apps/desktop/party-sidecars/uv.lock together, then run setup-party-sidecars.js.',
      dependencies: ['certifi'],
      isIgnored: true
    },
    {
      label:
        'The npm tag "latest" of the image editor is a 5.0 beta. konva and styled-components keep the major versions that the editor was tested with. To move: change all three together, then edit and save an image in the app.',
      dependencies: ['react-filerobot-image-editor', 'konva', 'styled-components'],
      isIgnored: true
    },
    {
      label:
        'streamdown has a patch that fits only this version. To move: apply the patch to the new version with `bun patch`, or drop it when upstream has the change.',
      dependencies: ['streamdown'],
      isIgnored: true
    }
  ],
  versionGroups: [
    // electron-builder reads apps/desktop/package.json literally, so one spec there
    // cannot be `catalog:`. With a hoisted layout apps/desktop/node_modules/electron
    // does not exist, so build and install-app-deps fall back to the manifest's
    // `electron` spec, which must be an exact version. It mirrors the exact catalog
    // pin, enforced by the groups below.
    {
      label: 'Root electron uses the catalog',
      dependencies: ['electron'],
      packages: ['vidbee-workspace'],
      dependencyTypes: ['dev'],
      pinVersion: 'catalog:'
    },
    {
      label: 'Desktop electron mirrors the exact catalog version',
      dependencies: ['electron'],
      dependencyTypes: ['catalog', 'dev'],
      preferVersion: 'highestSemver'
    },
    {
      label: 'Catalog (Pinned)',
      dependencies: ['**'],
      dependencyTypes: ['catalog'],
      preferVersion: 'highestSemver'
    },
    {
      // Private manifests that are never consumed as dependencies keep whatever
      // version upstream gives them.
      label: 'Local package versions are not policed',
      dependencies: ['**'],
      dependencyTypes: ['local'],
      isIgnored: true
    },
    {
      label: 'Workspace packages use workspace: protocol',
      dependencies: ['@vidbee/**'],
      packages: ['**'],
      dependencyTypes: ['dev', 'prod', 'optional'],
      pinVersion: 'workspace:^'
    },
    {
      label: 'Peer dependencies allow broader ranges',
      dependencies: ['**'],
      dependencyTypes: ['peer'],
      isIgnored: true
    },
    {
      label: 'Third-party dependencies use catalog references',
      dependencies: ['!@vidbee/**'],
      packages: ['**'],
      dependencyTypes: ['dev', 'prod', 'optional'],
      pinVersion: 'catalog:'
    }
  ]
} satisfies RcFile

export default config
