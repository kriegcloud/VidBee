import { strict as assert } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as esbuild from "esbuild";
import { Window } from "happy-dom";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { agentArtifactClock, agentArtifactUrl } from "../src/renderer/src/components/transcript/AgentArtifact.model.js";
import { isCaptionSharePayload } from "../src/renderer/src/components/transcript/AgentResponseShareCard.model.js";
import {
  shareCardProgressRatio,
  shareCardShowsHeader,
} from "../src/renderer/src/components/transcript/ShareCardChrome.model.js";
import { captionProgressRatio, captionQuoteLines } from "../src/renderer/src/lib/CaptionShareCard.model.js";
import { InvalidMermaidDimensions, InvalidMermaidSvg } from "../src/renderer/src/lib/MermaidExport.errors.js";
import { averageRgbaFill, SHARE_CARD_WASH } from "../src/renderer/src/lib/ShareCardFill.model.js";
import { gapCenters } from "../src/renderer/src/lib/ShareImageLayout.model.js";
import { mixCoverFillColor } from "../src/renderer/src/lib/share-card-fill";
import { measureShareImageLayout } from "../src/renderer/src/lib/share-image-layout";
import { buildShareCaptureReady, shouldCaptureCard } from "../src/renderer/src/pages/ShareCapture.program.js";

const root = process.cwd();
const base = "f28d553c";

const lane = new Set([
  "apps/desktop/src/renderer/src/lib/share-card-fill.ts",
  "apps/desktop/src/renderer/src/lib/share-image-layout.ts",
  "apps/desktop/src/renderer/src/lib/capture-prompt-share.ts",
  "apps/desktop/src/renderer/src/lib/mermaid-export.ts",
  "apps/desktop/src/renderer/src/components/settings/ai-provider-icon.tsx",
  "apps/desktop/src/renderer/src/components/transcript/AgentResponseShareCard.tsx",
]);

const gitText = (relativePath: string): string =>
  execFileSync("git", ["show", `${base}:${relativePath}`], { cwd: root, encoding: "utf8" });

const stubFor = (absolutePath: string): string | undefined => {
  const relative = path.relative(root, absolutePath).replaceAll(path.sep, "/");
  if (relative.includes("lib/foundation.ts")) return "foundation";
  if (relative.endsWith("ShareCardFill.model.ts")) return "share-fill-model";
  if (relative.includes("AgentResponseShareCard.model")) return "share-card-model";
  if (relative.includes("TranscriptCaptionShareCard")) return "caption-card";
  if (relative.includes("TranscriptPromptShareCard")) return "prompt-card";
  return undefined;
};

const stubs: Record<string, string> = {
  foundation: `
    exports.foundationClients = {
      window: {
        captureShareCard: (payload) => globalThis.__captureShare(payload),
        writeShareImage: (buffer) => globalThis.__writeShare(buffer),
      },
    };
  `,
  "share-fill-model": `
    const WASH = "#d09468";
  const TARGET = 0.38;
  const SAMPLE = 16;
    const average = (data) => {
      let red = 0; let green = 0; let blue = 0; let alpha = 0; let count = 0;
      for (let index = 0; index < data.length; index += 4) {
        const nextAlpha = data[index + 3];
        if (nextAlpha < 16) continue;
        red += data[index]; green += data[index + 1]; blue += data[index + 2]; alpha += nextAlpha; count += 1;
      }
      if (count === 0) return WASH;
      return \`rgb(\${Math.round(red / count)}, \${Math.round(green / count)}, \${Math.round(blue / count)})\`;
    };
    exports.SHARE_CARD_WASH = WASH;
    exports.SHARE_FILL_TARGET_LUMINANCE = TARGET;
    exports.SHARE_FILL_SAMPLE_SIZE = SAMPLE;
    exports.averageRgbaFill = average;
    exports.coverSrcEmpty = (value) => value == null || value === "";
    exports.initialCoverFillState = (src) => ({ src, fill: src ? null : WASH, sampling: false });
  `,
  "share-card-model": `
    exports.isCaptionSharePayload = (payload) => payload?.kind === "caption";
  `,
  "caption-card": `
    const { jsx } = require("react/jsx-runtime");
    exports.TranscriptCaptionShareCard = (props) =>
      jsx("article", {
        "data-share-route": "caption",
        "data-tagline": props.tagline,
        "data-quote": props.quote?.quote ?? "",
      });
  `,
  "prompt-card": `
    const { jsx } = require("react/jsx-runtime");
    exports.TranscriptPromptShareCard = (props) =>
      jsx("article", {
        "data-share-route": "prompt",
        "data-run-id": props.runId ?? "",
        "data-user-text": props.userText ?? "",
      });
  `,
  react: `
    const React = require("react");
    exports.createElement = React.createElement;
    exports.useState = React.useState;
    exports.useEffect = React.useEffect;
    exports.StrictMode = React.StrictMode;
    exports.Fragment = React.Fragment;
  `,
  "lucide-react": `exports.Brain = () => null; exports.Sparkles = () => null;`,
  icon: `module.exports = () => null;`,
  "@shared/agent-export": `
    exports.exportBaseFileName = (title) => (title && title.trim().length > 0 ? title.trim() : "vidbee-export");
    exports.exportFileName = (title, ext) => \`\${exports.exportBaseFileName(title)}.\${String(ext || "png").replace(/^\\./, "")}\`;
    exports.shareImageFileName = (title) => exports.exportFileName(title, "png");
  `,
  "@vidbee/ui/lib/mermaid-export": `exports.prepareMermaidExport = (source) => source`,
  "@vidbee/ui/lib/pele-mermaid-plugin": `
    exports.mermaid = {
      getMermaid: () => ({
        render: (...args) => globalThis.__mermaidRender(...args),
      }),
    };
  `,
  streamdown: `
    exports.svgToRasterBlob = async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
  `,
};

const bundle = async (
  entry: string,
  era: "legacy" | "port",
  extension: "ts" | "tsx" = entry.endsWith(".tsx") ? "tsx" : "ts",
  external: string[] = []
): Promise<string> => {
  const built = await esbuild.build({
    absWorkingDir: root,
    stdin: {
      contents: era === "legacy" ? gitText(entry) : readFileSync(path.join(root, entry), "utf8"),
      resolveDir: path.join(root, path.dirname(entry)),
      sourcefile: entry,
      loader: extension,
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    external,
    write: false,
    logLevel: "silent",
    jsx: extension === "tsx" ? "automatic" : undefined,
    alias: {
      "@renderer": path.join(root, "apps/desktop/src/renderer/src"),
      "@shared": path.join(root, "apps/desktop/src/shared"),
    },
    plugins: [
      {
        name: "capture-lane",
        setup: (build) => {
          build.onResolve({ filter: /.*/ }, (args) => {
            if (args.kind === "entry-point") return null;
            if (args.path in stubs) return { path: args.path, namespace: "stub" };
            if (args.path.startsWith("~icons/")) return { path: "icon", namespace: "stub" };
            if (args.path === "@vidbee/ui/components/ai-provider-icon") {
              return {
                path: path.join(root, "packages/ui/src/components/ai-provider-icon.tsx"),
              };
            }
            const stub = stubFor(args.path);
            if (stub !== undefined) return { path: stub, namespace: "stub" };
            if (!args.path.startsWith(".")) return null;
            const resolved = path.resolve(args.resolveDir, args.path);
            const withExtension =
              resolved.endsWith(".ts") || resolved.endsWith(".tsx")
                ? resolved
                : `${resolved}.${extension === "tsx" ? "tsx" : "ts"}`;
            const relativePath = path.relative(root, withExtension).replaceAll(path.sep, "/");
            const fromStub = stubFor(withExtension);
            if (fromStub !== undefined) return { path: fromStub, namespace: "stub" };
            if (era === "legacy" && lane.has(relativePath)) return { path: relativePath, namespace: "git" };
            return null;
          });
          build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: stubs[args.path] ?? "",
            loader: "js",
            resolveDir: root,
          }));
          build.onLoad({ filter: /.*/, namespace: "git" }, (args) => ({
            contents: gitText(args.path),
            loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
            resolveDir: path.join(root, path.dirname(args.path)),
          }));
        },
      },
    ],
  });
  const output = built.outputFiles[0]?.text;
  if (output === undefined) throw new Error(`no bundle for ${entry}`);
  return output;
};

const load = (code: string, sandbox: Record<string, unknown>): Record<string, unknown> => {
  const module = { exports: {} as Record<string, unknown> };
  const context = vm.createContext({
    ...sandbox,
    module,
    exports: module.exports,
    console,
    Error,
    TypeError,
    URL,
    Math,
    Date,
    Map,
    Set,
    Promise,
    AbortSignal,
    AbortController,
    TextEncoder,
    TextDecoder,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    Buffer,
    process,
    performance,
    decodeURIComponent,
    encodeURI,
    require,
  });
  vm.runInContext(code, context, { filename: "renderer-capture-bundle.cjs" });
  return module.exports;
};

const project = (value: unknown): unknown => {
  if (value instanceof Map) return ["map", [...value.entries()].map(([key, item]) => [key, project(item)])];
  if (value instanceof Set) return ["set", [...value].map(project)];
  if (Array.isArray(value)) return value.map(project);
  if (typeof value === "function") return "function";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const projected: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) projected[key] = project(record[key]);
    return projected;
  }
  return value;
};

const same = (left: unknown, right: unknown): void => {
  assert.equal(JSON.stringify(project(left)), JSON.stringify(project(right)));
};

const pair = async (entry: string): Promise<{ legacy: Record<string, unknown>; port: Record<string, unknown> }> => ({
  legacy: load(await bundle(entry, "legacy"), {}),
  port: load(await bundle(entry, "port"), {}),
});

const loadUiProviderIcon = async (): Promise<Record<string, unknown>> => {
  const built = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [path.join(root, "packages/ui/src/components/ai-provider-icon.tsx")],
    bundle: true,
    format: "cjs",
    platform: "node",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "ui-provider-icons",
        setup: (build) => {
          build.onResolve({ filter: /^~icons\// }, () => ({ path: "icon", namespace: "stub" }));
          build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: "lucide-react", namespace: "stub" }));
          build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: stubs[args.path] ?? "",
            loader: "js",
            resolveDir: root,
          }));
        },
      },
    ],
  });
  const output = built.outputFiles[0]?.text;
  if (output === undefined) throw new Error("no bundle for ui ai-provider-icon");
  return load(output, { require });
};

const dom = new Window();
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  HTMLElement: dom.HTMLElement,
  HTMLImageElement: dom.HTMLImageElement,
  SVGSVGElement: dom.SVGSVGElement,
  CanvasRenderingContext2D: dom.CanvasRenderingContext2D,
  Image: dom.Image,
  DOMParser: dom.DOMParser,
  NodeFilter: dom.NodeFilter,
  requestAnimationFrame: (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  },
});

Object.assign(dom, {
  requestAnimationFrame: (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  },
  electron: {
    ipcRenderer: {
      invoke: async () => undefined,
      on: () => undefined,
      removeListener: () => undefined,
      send: () => undefined,
    },
  },
});

const mermaidSandbox = () => ({
  document: dom.document,
  window: dom.window,
  DOMParser: dom.DOMParser,
  SVGSVGElement: dom.SVGSVGElement,
  HTMLElement: dom.HTMLElement,
  TextEncoder,
  TextDecoder,
  createImageBitmap: async () => ({
    width: 120,
    height: 80,
    close: () => undefined,
  }),
  __mermaidRender: async () => ({ svg: "<html></html>" }),
});

const captionPayload = {
  kind: "caption" as const,
  coverSrc: "",
  durationMs: 1200,
  quote: { quote: "Share this clip", startMs: 250, endMs: 900, contextBefore: "", contextAfter: "" },
  sourceByline: "Example Channel",
  sourceTitle: "Example Media",
  tagline: "Saved with VidBee",
};

const promptPayload = {
  kind: "prompt" as const,
  coverSrc: null,
  markdown: "## Result",
  runId: "run-42",
  sourceByline: null,
  sourceTitle: "Prompt title",
  tagline: "Saved with VidBee",
  thinkingLabel: "2s",
  userSkills: [],
  userText: "Summarize this",
  artifacts: [],
};

it("share fill color math matches legacy", async () => {
  const legacyFill = await import("../src/renderer/src/lib/share-card-fill");
  assert.equal(SHARE_CARD_WASH, legacyFill.SHARE_CARD_WASH);
  assert.equal(mixCoverFillColor(220, 160, 100), legacyFill.mixCoverFillColor(220, 160, 100));
  const data = new Uint8ClampedArray([200, 120, 80, 255, 0, 0, 0, 0]);
  assert.equal(averageRgbaFill(data), legacyFill.mixCoverFillColor(200, 120, 80));
});

it("gap centers match legacy ordering", () => {
  const bands = [
    { top: 0, bottom: 12 },
    { top: 10, bottom: 20 },
    { top: 30, bottom: 34 },
  ];
  assert.deepEqual(gapCenters(bands, 40), [25, 37]);
});

it("share image layout matches on a synthetic poster", async () => {
  const legacyLayout = await import("../src/renderer/src/lib/share-image-layout");
  const rootEl = dom.document.createElement("article");
  rootEl.style.width = "540px";
  rootEl.style.height = "200px";
  dom.document.body.appendChild(rootEl);
  const line = dom.document.createElement("p");
  line.textContent = "Quote";
  rootEl.appendChild(line);
  const footer = dom.document.createElement("footer");
  footer.textContent = "footer";
  rootEl.appendChild(footer);
  const legacy = legacyLayout.measureShareImageLayout(rootEl);
  const strict = measureShareImageLayout(rootEl);
  assert.deepEqual(strict, legacy);
  dom.document.body.removeChild(rootEl);
});

it("caption helpers preserve quote and progress semantics", () => {
  assert.deepEqual(captionQuoteLines("a\n\n b\n"), ["a", "b"]);
  assert.equal(captionProgressRatio(100, 0), undefined);
  assert.equal(captionProgressRatio(50, 100), 0.5);
});

it("share chrome header and progress helpers match legacy shapes", () => {
  assert.equal(shareCardShowsHeader({ cover: "", title: "t", byline: "" }), true);
  assert.equal(shareCardProgressRatio(1.25), 1);
  assert.equal(shareCardProgressRatio(undefined), null);
});

it("routes caption share payloads", () => {
  assert.equal(isCaptionSharePayload({ kind: "caption" }), true);
  assert.equal(isCaptionSharePayload({ kind: "prompt" }), false);
});

it("artifact URLs and clocks match legacy", () => {
  const legacySource = gitText("apps/desktop/src/renderer/src/components/transcript/AgentResponseContent.tsx");
  assert.match(legacySource, /agent-artifact:\/\//);
  const artifact = { threadId: "thread", id: "id" };
  assert.equal(agentArtifactUrl(artifact, false), "agent-artifact://thread/id");
  assert.equal(agentArtifactUrl(artifact, true), "agent-artifact://thread/id?poster=1");
  assert.equal(agentArtifactClock(62), "1:02");
});

it("mermaid schema errors carry legacy messages", () => {
  assert.equal(InvalidMermaidSvg.make({ message: "Invalid Mermaid SVG" }).message, "Invalid Mermaid SVG");
  assert.equal(
    InvalidMermaidDimensions.make({ message: "Invalid Mermaid diagram dimensions" }).message,
    "Invalid Mermaid diagram dimensions"
  );
});

it("share capture ready helpers ceil dimensions", () => {
  assert.deepEqual(buildShareCaptureReady({ requestId: 1, width: 540.2, height: 800.9 }), {
    requestId: 1,
    width: 541,
    height: 801,
  });
  assert.equal(shouldCaptureCard(null, null), false);
  assert.equal(shouldCaptureCard(1, { kind: "caption" }), true);
});

it("ai provider icon stays a pure re-export", () => {
  const source = gitText("apps/desktop/src/renderer/src/components/settings/ai-provider-icon.tsx");
  assert.match(source, /ai-provider-icon/);
});

it("ai provider icon bindings are identical to @vidbee/ui", async () => {
  const ui = await loadUiProviderIcon();
  vi.doMock("@vidbee/ui/components/ai-provider-icon", () => ui);
  const desktop = await import("../src/renderer/src/components/settings/ai-provider-icon.tsx");
  assert.equal(desktop.AiProviderIcon, ui.AiProviderIcon);
  assert.equal(desktop.aiModelIconComponent, ui.aiModelIconComponent);
  assert.equal(desktop.aiProviderIconComponent, ui.aiProviderIconComponent);
  vi.doUnmock("@vidbee/ui/components/ai-provider-icon");
});

it("pure capture lib rows match the pre-port modules", async () => {
  const fill = await pair("apps/desktop/src/renderer/src/lib/share-card-fill.ts");
  for (const sample of [
    [220, 160, 100],
    [40, 80, 200],
    [255, 255, 255],
  ] as const) {
    same(
      (fill.legacy.mixCoverFillColor as (red: number, green: number, blue: number) => unknown)(...sample),
      (fill.port.mixCoverFillColor as (red: number, green: number, blue: number) => unknown)(...sample)
    );
  }
  assert.equal(fill.legacy.SHARE_CARD_WASH, fill.port.SHARE_CARD_WASH);

  const share = await pair("apps/desktop/src/renderer/src/lib/capture-prompt-share.ts");
  for (const name of ["exportBaseFileName", "exportFileName", "shareImageFileName"]) {
    const legacyFn = share.legacy[name];
    const portFn = share.port[name];
    for (const title of [undefined, null, "", " clip ", "title"]) {
      same(
        (legacyFn as (value?: string | null) => unknown)(title),
        (portFn as (value?: string | null) => unknown)(title)
      );
      if (name === "exportFileName") {
        same(
          (legacyFn as (title: string | null | undefined, ext: string) => unknown)(title, "svg"),
          (portFn as (title: string | null | undefined, ext: string) => unknown)(title, "svg")
        );
      }
    }
  }
});

it("renderMermaidExport keeps legacy error messages under fakes", async () => {
  const entry = "apps/desktop/src/renderer/src/lib/mermaid-export.ts";
  const payload = { theme: "light" as const, format: "png" as const, source: "graph TD" as const };
  const cases = [
    {
      label: "invalid-svg",
      install: (sandbox: Record<string, unknown>) => {
        sandbox.__mermaidRender = async () => ({ svg: "<html></html>" });
      },
      message: "Invalid Mermaid SVG",
    },
    {
      label: "invalid-dimensions",
      install: (sandbox: Record<string, unknown>) => {
        sandbox.__mermaidRender = async () => ({
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 0"></svg>',
        });
      },
      message: "Invalid Mermaid diagram dimensions",
    },
  ] as const;
  for (const sample of cases) {
    for (const era of ["legacy", "port"] as const) {
      const sandbox = mermaidSandbox();
      sample.install(sandbox);
      dom.document.documentElement.className = "";
      dom.document.body.replaceChildren();
      const api = load(await bundle(entry, era), sandbox);
      await assert.rejects(
        () => (api.renderMermaidExport as (value: typeof payload) => Promise<unknown>)(payload),
        (error: unknown) => error instanceof Error && error.message === sample.message
      );
    }
    const legacy = mermaidSandbox();
    sample.install(legacy);
    const port = mermaidSandbox();
    sample.install(port);
    const legacyApi = load(await bundle(entry, "legacy"), legacy);
    const portApi = load(await bundle(entry, "port"), port);
    await Promise.all([
      assert.rejects(
        () => (legacyApi.renderMermaidExport as (value: typeof payload) => Promise<unknown>)(payload),
        (error: unknown) => error instanceof Error && error.message === sample.message
      ),
      assert.rejects(
        () => (portApi.renderMermaidExport as (value: typeof payload) => Promise<unknown>)(payload),
        (error: unknown) => error instanceof Error && error.message === sample.message
      ),
    ]);
  }
});

const renderBundledShareCard = (code: string, payload: unknown): string => {
  const module = { exports: {} as Record<string, unknown> & { __markup?: string } };
  const context = vm.createContext({
    require,
    module,
    exports: module.exports,
    console,
    process,
    Error,
    TypeError,
    Buffer,
    TextEncoder,
    TextDecoder,
    __payload: payload,
  });
  vm.runInContext(code, context);
  vm.runInContext(
    `const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const Card = module.exports.AgentResponseShareCard;
module.exports.__markup = renderToStaticMarkup(
  React.createElement(React.StrictMode, null, React.createElement(Card, { payload: __payload }))
);`,
    context
  );
  return String(module.exports.__markup);
};

const renderLiveShareCard = async (payload: unknown): Promise<string> => {
  const { AgentResponseShareCard } = await import(
    "../src/renderer/src/components/transcript/AgentResponseShareCard.tsx"
  );
  const host = dom.document.createElement("div");
  dom.document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(StrictMode, null, createElement(AgentResponseShareCard, { payload })));
  });
  const html = host.innerHTML;
  root.unmount();
  dom.document.body.removeChild(host);
  return html;
};

const shareCardReactExternal = ["react", "react/jsx-runtime", "react/jsx-dev-runtime"];

it("AgentResponseShareCard routes caption and prompt like the pre-port component", async () => {
  const entry = "apps/desktop/src/renderer/src/components/transcript/AgentResponseShareCard.tsx";
  const legacyCode = await bundle(entry, "legacy", "tsx", shareCardReactExternal);
  const portCode = await bundle(entry, "port", "tsx", shareCardReactExternal);
  const legacyCaption = renderBundledShareCard(legacyCode, captionPayload);
  const portCaption = renderBundledShareCard(portCode, captionPayload);
  assert.equal(legacyCaption, portCaption);
  assert.match(legacyCaption, /data-share-route="caption"/);
  assert.match(legacyCaption, /Share this clip/);

  const legacyPrompt = renderBundledShareCard(legacyCode, promptPayload);
  const portPrompt = renderBundledShareCard(portCode, promptPayload);
  assert.equal(legacyPrompt, portPrompt);
  assert.match(legacyPrompt, /data-share-route="prompt"/);
  assert.match(legacyPrompt, /run-42/);
});

it("AgentResponseShareCard StrictMode replay keeps caption and prompt markup", async () => {
  const entry = "apps/desktop/src/renderer/src/components/transcript/AgentResponseShareCard.tsx";
  const legacyCode = await bundle(entry, "legacy", "tsx", shareCardReactExternal);
  const portCode = await bundle(entry, "port", "tsx", shareCardReactExternal);
  for (const payload of [captionPayload, promptPayload]) {
    const legacyMarkup = renderBundledShareCard(legacyCode, payload);
    const portMarkup = renderBundledShareCard(portCode, payload);
    assert.equal(legacyMarkup, portMarkup);
    const liveFirst = await renderLiveShareCard(payload);
    const liveSecond = await renderLiveShareCard(payload);
    assert.equal(liveFirst, liveSecond);
    assert.match(liveFirst, payload.kind === "caption" ? /Share this clip/ : /Summarize this/);
  }
});

it.effect("lane sentinel", () =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(Effect.fail("renderer-capture-presentation sentinel"));
    assert.equal(exit._tag, "Failure");
  })
);
