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
import { averageRgbaFill } from "../src/renderer/src/lib/ShareCardFill.model.js";
import { gapCenters } from "../src/renderer/src/lib/ShareImageLayout.model.js";
import { buildShareCaptureReady, shouldCaptureCard } from "../src/renderer/src/pages/ShareCapture.program.js";
import { MERMAID_EXPORT_CHANNEL } from "../src/shared/types/mermaid-export.js";
import { SHARE_CAPTURE_READY_CHANNEL, SHARE_CAPTURE_RENDER_CHANNEL } from "../src/shared/types/share-card.js";
import type { ShareImageLayout } from "../src/shared/types/share-card.js";

// Many cases compile the old and the new source and compare the results. That is plain CPU work, and the
// 5 s default only measured how busy the host was.
vi.setConfig({ testTimeout: 30_000 });

const root = process.cwd();
const base = "f28d553c";
// I4c selects ShareCapture.tsx onto the RPC capture binding. The legacy-channel witnesses below keep
// comparing base with the last port tree whose page still spoke the legacy channel; the selected page's
// Ready, payload and cancellation are compared with git base in renderer-i4c-page.spec.mjs.
const captureCheckpoint = "a3f3a90c";
const reactRuntime = require("react") as typeof import("react");
const reactAct = reactRuntime.act.bind(reactRuntime);

let bundleShareCaptureLive = false;
let bundleShareCaptureSlowWait = false;
let bundleRevision = base;

const lane = new Set([
  "apps/desktop/src/renderer/src/lib/share-card-fill.ts",
  "apps/desktop/src/renderer/src/lib/ShareCardFill.model.ts",
  "apps/desktop/src/renderer/src/lib/share-image-layout.ts",
  "apps/desktop/src/renderer/src/lib/ShareImageLayout.model.ts",
  "apps/desktop/src/renderer/src/lib/capture-prompt-share.ts",
  "apps/desktop/src/renderer/src/lib/mermaid-export.ts",
  "apps/desktop/src/renderer/src/lib/MermaidExport.errors.ts",
  "apps/desktop/src/renderer/src/lib/CaptionShareCard.model.ts",
  "apps/desktop/src/renderer/src/pages/ShareCapture.tsx",
  "apps/desktop/src/renderer/src/pages/ShareCapture.program.ts",
  "apps/desktop/src/renderer/src/components/settings/ai-provider-icon.tsx",
  "apps/desktop/src/renderer/src/components/transcript/AgentResponseShareCard.tsx",
  "apps/desktop/src/renderer/src/components/transcript/AgentResponseShareCard.model.ts",
  "apps/desktop/src/renderer/src/components/transcript/TranscriptShareCardChrome.tsx",
  "apps/desktop/src/renderer/src/components/transcript/ShareCardChrome.model.ts",
  "apps/desktop/src/renderer/src/components/transcript/TranscriptCaptionShareCard.tsx",
  "apps/desktop/src/renderer/src/components/transcript/TranscriptPromptShareCard.tsx",
  "apps/desktop/src/renderer/src/components/transcript/share-card-logo.ts",
]);

const gitText = (relativePath: string, revision: string = base): string =>
  execFileSync("git", ["show", `${revision}:${relativePath}`], { cwd: root, encoding: "utf8" });

const stubFor = (absolutePath: string, bundleEntry: string, importer?: string): string | undefined => {
  const relative = path.relative(root, absolutePath).replaceAll(path.sep, "/");
  const entryName = path.basename(bundleEntry);
  if (relative.includes("lib/foundation.ts")) return "foundation";
  if (relative.endsWith("ShareCardFill.model.ts")) return "share-fill-model";
  if (relative.includes("AgentResponseShareCard.model")) return "share-card-model";
  if (importer?.includes("ShareCapture.tsx") && relative.endsWith("AgentResponseShareCard.tsx")) {
    return "share-capture-card";
  }
  if (importer?.includes("ShareCapture.tsx") && relative.endsWith("capture-prompt-share.ts")) {
    if (bundleShareCaptureSlowWait) return "capture-wait-slow";
    return "capture-wait-stub";
  }
  if (importer?.includes("ShareCapture.tsx") && relative.endsWith("share-image-layout.ts")) {
    if (bundleShareCaptureLive) return undefined;
    return "capture-layout-stub";
  }
  if (relative.endsWith("TranscriptCaptionShareCard.tsx") && entryName === "TranscriptCaptionShareCard.tsx") {
    return undefined;
  }
  if (relative.includes("TranscriptCaptionShareCard")) return "caption-card";
  if (relative.endsWith("TranscriptPromptShareCard.tsx") && entryName === "TranscriptPromptShareCard.tsx") {
    return undefined;
  }
  if (relative.includes("TranscriptPromptShareCard")) return "prompt-card";
  if (relative.includes("remote-image")) return "remote-image";
  if (relative.endsWith("share-card-fill.ts") && entryName !== "share-card-fill.ts") return "share-card-fill-hooks";
  if (relative.includes("format-clock")) return "format-clock";
  if (relative.includes("react-i18next")) return "i18n";
  if (relative.includes("AgentResponseContent")) return "agent-content";
  if (relative.includes("agent-user-prompt")) return "user-prompt";
  if (relative.includes("export-brand")) return "export-brand";
  if (relative.includes("next-themes")) return "next-themes";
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
  "capture-wait-slow": `
    exports.waitForShareCard = () =>
      new Promise((resolve) => {
        globalThis.__resolveShareCaptureWait = resolve;
      });
    exports.exportBaseFileName = (title) => (title && title.trim().length > 0 ? title.trim() : "vidbee-export");
    exports.exportFileName = (title, ext) => \`\${exports.exportBaseFileName(title)}.\${String(ext || "png").replace(/^\\./, "")}\`;
    exports.shareImageFileName = (title) => exports.exportFileName(title, "png");
    exports.captureShareImageBlob = async () => new Blob([]);
    exports.copyShareImageBlob = async () => undefined;
  `,
  "capture-wait-stub": `
    exports.waitForShareCard = async () => undefined;
    exports.exportBaseFileName = (title) => (title && title.trim().length > 0 ? title.trim() : "vidbee-export");
    exports.exportFileName = (title, ext) => \`\${exports.exportBaseFileName(title)}.\${String(ext || "png").replace(/^\\./, "")}\`;
    exports.shareImageFileName = (title) => exports.exportFileName(title, "png");
    exports.captureShareImageBlob = async () => new Blob([]);
    exports.copyShareImageBlob = async () => undefined;
  `,
  "capture-layout-stub": `
    exports.gapCenters = () => [];
    exports.measureShareImageLayout = () => ({ lines: [{ page: 1, y: 48 }], footerTop: 88 });
  `,
  "share-capture-card": `
    const React = require("react");
    const measureBox = () => ({
      width: 180.8,
      height: 96.3,
      top: 0,
      left: 0,
      right: 180.8,
      bottom: 96.3,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    exports.AgentResponseShareCard = ({ cardRef }) => {
      const ref = (node) => {
        if (node !== null) {
          node.getBoundingClientRect = () => measureBox();
          if (typeof cardRef === "object" && cardRef !== null && "current" in cardRef) {
            cardRef.current = node;
          }
        }
      };
      return React.createElement(
        "div",
        { ref, "data-share-capture-card": "", style: { display: "block", width: "180.8px", height: "96.3px" } },
        "share-card"
      );
    };
  `,
  "chrome-model": `
    exports.shareCardShowsHeader = ({ cover, title, byline }) => Boolean(cover || title || byline);
    exports.shareCardProgressRatio = (value) => (value == null ? null : Math.min(1, Math.max(0, value)));
    exports.shareCardTheme = (wash) => ({ backgroundColor: wash, color: "#fff" });
  `,
  "caption-model": `
    exports.captionProgressRatio = (startMs, durationMs) =>
      durationMs > 0 ? startMs / durationMs : undefined;
    exports.captionQuoteLines = (quote) =>
      quote.split(/\\n+/).map((line) => line.trim()).filter(Boolean);
  `,
  "share-card-fill-hooks": `
    exports.SHARE_CARD_WASH = "#d09468";
    exports.useCoverFillColor = () => ({ ready: true, color: "rgb(96, 86, 76)" });
  `,
  "remote-image": `
    const React = require("react");
    exports.RemoteImage = (props) =>
      React.createElement("img", { alt: props.alt ?? "", className: props.className, src: props.src ?? "" });
    exports.RemoteImageProvider = ({ children }) => children;
  `,
  "format-clock": `exports.formatShareClock = (seconds) => \`\${Math.floor(seconds / 60)}:\${String(Math.floor(seconds % 60)).padStart(2, "0")}\`;`,
  i18n: `exports.useTranslation = () => ({ t: (key) => key });`,
  "agent-content": `
    const React = require("react");
    exports.AgentResponseContent = (props) =>
      React.createElement("section", { "data-markdown": props.markdown }, props.markdown);
  `,
  "user-prompt": `
    const React = require("react");
    exports.AgentUserPrompt = (props) =>
      React.createElement("header", { "data-user-text": props.text }, props.text);
  `,
  "export-brand": `
    exports.EXPORT_BRAND = { logoSrc: "data:image/png;base64,logo" };
  `,
  "next-themes": `
    const React = require("react");
    exports.ThemeProvider = ({ children }) => React.createElement(React.Fragment, null, children);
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

type BundleOptions = {
  readonly shareCaptureLive?: boolean;
  readonly shareCaptureSlowWait?: boolean;
  /** Bundle the port side from this commit instead of the working tree. */
  readonly revision?: string;
};

const isWorkspaceSource = (relativePath: string): boolean =>
  relativePath.startsWith("apps/") || relativePath.startsWith("packages/");

const bundle = async (
  entry: string,
  era: "legacy" | "port",
  extension: "ts" | "tsx" = entry.endsWith(".tsx") ? "tsx" : "ts",
  external: string[] = [],
  options: BundleOptions = {}
): Promise<string> => {
  bundleShareCaptureLive = options.shareCaptureLive === true;
  bundleShareCaptureSlowWait = options.shareCaptureSlowWait === true;
  const pinned = era === "port" ? options.revision : undefined;
  bundleRevision = pinned ?? base;
  const built = await esbuild.build({
    absWorkingDir: root,
    stdin: {
      contents:
        era === "legacy" || pinned !== undefined
          ? gitText(entry, bundleRevision)
          : readFileSync(path.join(root, entry), "utf8"),
      resolveDir: path.join(root, path.dirname(entry)),
      sourcefile: entry,
      loader: extension,
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    external,
    write: false,
    metafile: pinned !== undefined,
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
            if (
              entry.endsWith("ShareCapture.tsx") &&
              (args.path.includes("AgentResponseShareCard") || args.path === "share-capture-card")
            ) {
              return { path: "share-capture-card", namespace: "stub" };
            }
            if (
              entry.endsWith("ShareCapture.tsx") &&
              args.path.includes("share-image-layout") &&
              bundleShareCaptureLive !== true
            ) {
              return { path: "capture-layout-stub", namespace: "stub" };
            }
            if (args.path in stubs) return { path: args.path, namespace: "stub" };
            if (args.path.startsWith("~icons/")) return { path: "icon", namespace: "stub" };
            if (args.path === "@vidbee/ui/components/ai-provider-icon") {
              return {
                path: path.join(root, "packages/ui/src/components/ai-provider-icon.tsx"),
              };
            }
            const stub = stubFor(args.path, entry, args.importer);
            if (stub !== undefined) return { path: stub, namespace: "stub" };
            if (!args.path.startsWith(".")) return null;
            const resolved = path.resolve(args.resolveDir, args.path);
            const withExtension =
              resolved.endsWith(".ts") || resolved.endsWith(".tsx")
                ? resolved
                : `${resolved}.${extension === "tsx" ? "tsx" : "ts"}`;
            const relativePath = path.relative(root, withExtension).replaceAll(path.sep, "/");
            const fromStub = stubFor(withExtension, entry, args.importer);
            if (fromStub !== undefined) return { path: fromStub, namespace: "stub" };
            if (relativePath.endsWith("share-card-fill.ts") && path.basename(entry) !== "share-card-fill.ts") {
              return { path: "share-card-fill-hooks", namespace: "stub" };
            }
            if ((era === "legacy" || pinned !== undefined) && lane.has(relativePath)) {
              return { path: relativePath, namespace: "git" };
            }
            return null;
          });
          build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: stubs[args.path] ?? "",
            loader: "js",
            resolveDir: root,
          }));
          build.onLoad({ filter: /.*/, namespace: "git" }, (args) => ({
            contents: gitText(args.path, bundleRevision),
            loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
            resolveDir: path.join(root, path.dirname(args.path)),
          }));
          if (pinned !== undefined) {
            // The workspace packages behind a pinned page come from the pinned tree as well.
            build.onLoad({ filter: /\.tsx?$/, namespace: "file" }, (args) =>
              isWorkspaceSource(path.relative(root, args.path))
                ? {
                    contents: gitText(path.relative(root, args.path), pinned),
                    loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
                  }
                : null
            );
          }
        },
      },
    ],
  });
  const output = built.outputFiles[0]?.text;
  if (output === undefined) throw new Error(`no bundle for ${entry}`);
  if (pinned !== undefined) {
    // A pinned bundle is the pinned tree: its scripts came from git above, and every other workspace
    // file it read from disk has the pinned bytes.
    const sources = Object.keys(built.metafile?.inputs ?? {}).filter(isWorkspaceSource);
    assert.equal(sources.length > 0, true);
    for (const input of sources) {
      if (/\.tsx?$/.test(input)) continue;
      assert.equal(readFileSync(path.join(root, input), "utf8"), gitText(input, pinned), input);
    }
  }
  return output;
};

const load = (code: string, sandbox: Record<string, unknown>): Record<string, unknown> => {
  const module = { exports: {} as Record<string, unknown> };
  const requestAnimationFrameFn =
    (sandbox.requestAnimationFrame as typeof requestAnimationFrame | undefined) ??
    ((callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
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
    NodeFilter: dom.NodeFilter,
    DOMParser: dom.DOMParser,
    SVGSVGElement: dom.SVGSVGElement,
    requestAnimationFrame: requestAnimationFrameFn,
    cancelAnimationFrame: () => undefined,
    Blob: globalThis.Blob,
    createImageBitmap:
      sandbox.createImageBitmap ??
      (async () => ({
        width: 120,
        height: 80,
        close: () => undefined,
      })),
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

const captureSandbox = (overrides: Record<string, unknown> = {}): Record<string, unknown> => {
  Object.assign(dom.window, {
    __captureShare: async () => new Uint8Array([137, 80, 78, 71]),
    __writeShare: async () => undefined,
    ...overrides,
  });
  if (!dom.document.fonts) {
    Object.defineProperty(dom.document, "fonts", {
      configurable: true,
      value: { ready: Promise.resolve() },
    });
  }
  return {
    window: dom.window,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    HTMLImageElement: dom.HTMLImageElement,
    MutationObserver: dom.MutationObserver,
    globalThis: dom.window,
    __captureShare: dom.window.__captureShare,
    __writeShare: dom.window.__writeShare,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    },
    ...overrides,
  };
};

const withTextWalkerClientRects = <T>(run: () => T): T => {
  const rectsForTextRange = () => {
    const makeRect = (top: number, height: number) => ({
      bottom: top + height,
      height,
      left: 0,
      right: 140,
      top,
      width: 140,
      x: 0,
      y: top,
      toJSON: () => ({}),
    });
    const rects = [makeRect(24, 16), makeRect(56, 14)];
    return {
      length: rects.length,
      item: (index: number) => rects[index] ?? null,
      [Symbol.iterator]: function* (): Iterator<DOMRect> {
        for (const rect of rects) {
          yield rect as DOMRect;
        }
      },
    } as DOMRectList;
  };
  const rangeProto = dom.window.Range.prototype as Range & {
    getClientRects?: () => DOMRectList;
  };
  const original = rangeProto.getClientRects?.bind(rangeProto);
  rangeProto.getClientRects = rectsForTextRange;
  try {
    return run();
  } finally {
    if (original !== undefined) {
      rangeProto.getClientRects = original;
    } else {
      delete rangeProto.getClientRects;
    }
  }
};

const pinTextWalkerLayoutRoot = (rootEl: HTMLElement): void => {
  const box = {
    top: 18,
    left: 4,
    width: 360,
    height: 220,
    bottom: 238,
    right: 364,
    x: 4,
    y: 18,
    toJSON: () => ({}),
  };
  rootEl.getBoundingClientRect = () => box as DOMRect;
  const paragraph = rootEl.querySelector("p");
  if (paragraph !== null) {
    paragraph.getBoundingClientRect = () =>
      ({
        top: 20,
        bottom: 78,
        height: 58,
        width: 320,
        left: 8,
        right: 328,
        x: 8,
        y: 20,
        toJSON: () => ({}),
      }) as DOMRect;
  }
  const footer = rootEl.querySelector("footer");
  if (footer !== null) {
    footer.getBoundingClientRect = () =>
      ({
        top: 200,
        bottom: 230,
        height: 30,
        width: 360,
        left: 4,
        right: 364,
        x: 4,
        y: 200,
        toJSON: () => ({}),
      }) as DOMRect;
  }
};

const buildTextWalkerLayoutRoot = (): HTMLElement => {
  const rootEl = dom.document.createElement("article");
  rootEl.style.width = "360px";
  rootEl.style.height = "220px";
  dom.document.body.appendChild(rootEl);
  const paragraph = dom.document.createElement("p");
  paragraph.appendChild(dom.document.createTextNode("Visible "));
  const nested = dom.document.createElement("em");
  nested.appendChild(dom.document.createTextNode("quoted"));
  paragraph.appendChild(nested);
  paragraph.appendChild(dom.document.createTextNode(" copy"));
  rootEl.appendChild(paragraph);
  const hidden = dom.document.createElement("span");
  hidden.setAttribute("aria-hidden", "true");
  hidden.textContent = "ignored";
  rootEl.appendChild(hidden);
  const footer = dom.document.createElement("footer");
  footer.textContent = "footer";
  rootEl.appendChild(footer);
  pinTextWalkerLayoutRoot(rootEl);
  return rootEl;
};

const isStubShareCaptureLayout = (layout: unknown): boolean => {
  const record = layout as { lines?: Array<{ page?: number; y?: number }> };
  const first = record.lines?.[0];
  return first?.page !== undefined && first.y !== undefined;
};

const buildPosterRoot = (): HTMLElement => {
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
  return rootEl;
};

const renderBundledMarkup = (
  code: string,
  exportName: string,
  props: unknown,
  options?: { useStrict?: boolean }
): string => {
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
    __props: props,
  });
  vm.runInContext(code, context);
  const strictTree = options?.useStrict === false ? "element" : "React.createElement(React.StrictMode, null, element)";
  vm.runInContext(
    `const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const Component = module.exports[${JSON.stringify(exportName)}];
const element = React.createElement(Component, __props);
module.exports.__markup = renderToStaticMarkup(${strictTree});`,
    context
  );
  return String(module.exports.__markup);
};

type IpcSend = { channel: string; message: unknown };

const flushBundledReact = async (context: vm.Context): Promise<void> => {
  const pending = vm.runInContext(
    `(() => {
      const React = require("react");
      return React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    })()`,
    context
  );
  await pending;
};

const dispatchShareCaptureRender = async (
  context: vm.Context,
  message: { requestId: number; payload: unknown },
  options: { awaitEffects?: boolean } = {}
): Promise<void> => {
  (dom.window as { __shareRenderMessage?: { requestId: number; payload: unknown } }).__shareRenderMessage = message;
  const effectSync =
    options.awaitEffects === false
      ? ""
      : `await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));`;
  const pending = vm.runInContext(
    `(() => {
      const React = require("react");
      return React.act(async () => {
        window.__shareCaptureOnRender?.(window.__shareRenderMessage);
        ${effectSync}
      });
    })()`,
    context
  );
  await pending;
};

const mountShareCapture = async (
  era: "legacy" | "port",
  options: BundleOptions = {}
): Promise<{
  sends: IpcSend[];
  listeners: Map<string, (...args: unknown[]) => void>;
  flushReact: () => Promise<void>;
  dispatchRender: (
    message: { requestId: number; payload: unknown },
    options?: { awaitEffects?: boolean }
  ) => Promise<void>;
  context: vm.Context;
  unmount: () => void;
}> => {
  const sends: IpcSend[] = [];
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const api = {
    on: (channel: string, handler: (...args: unknown[]) => void) => {
      listeners.set(channel, handler);
      if (channel === SHARE_CAPTURE_RENDER_CHANNEL) {
        (dom.window as { __shareCaptureOnRender?: (...args: unknown[]) => void }).__shareCaptureOnRender = handler;
      }
      return handler;
    },
    send: (channel: string, message: unknown) => {
      sends.push({ channel, message });
    },
    removeListener: () => undefined,
  };
  Object.assign(dom.window, { api });
  const code = await bundle(
    "apps/desktop/src/renderer/src/pages/ShareCapture.tsx",
    era,
    "tsx",
    ["react", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom/client"],
    options
  );
  const module = { exports: {} as Record<string, unknown> };
  const context = vm.createContext({
    module,
    exports: module.exports,
    require,
    console,
    process,
    Error,
    TypeError,
    window: dom.window,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    globalThis: dom.window,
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
    performance,
    decodeURIComponent,
    encodeURI,
    NodeFilter: dom.NodeFilter,
    DOMParser: dom.DOMParser,
    SVGSVGElement: dom.SVGSVGElement,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    },
    cancelAnimationFrame: () => undefined,
    Blob: globalThis.Blob,
  });
  vm.runInContext(code, context, { filename: "share-capture-bundle.cjs" });
  await new Promise<void>((resolve) => {
    queueMicrotask(() => resolve());
  });
  vm.runInContext(
    `const React = require("react");
const { createRoot } = require("react-dom/client");
const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host);
globalThis.__shareCaptureRoot = root;
globalThis.__shareCaptureHost = host;
const page = module.exports.ShareCapturePage;
React.act(() => {
  root.render(React.createElement(React.StrictMode, null, React.createElement(page, {})));
});`,
    context
  );
  await flushBundledReact(context);
  return {
    sends,
    listeners,
    flushReact: () => flushBundledReact(context),
    dispatchRender: (message, options) => dispatchShareCaptureRender(context, message, options),
    context,
    unmount: () => {
      vm.runInContext(
        `globalThis.__shareCaptureRoot.unmount();
document.body.removeChild(globalThis.__shareCaptureHost);`,
        context
      );
    },
  };
};

const waitForShareCaptureReady = async (
  sends: IpcSend[],
  baseline: number,
  requestId: number,
  flushReact?: () => Promise<void>
): Promise<IpcSend> => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const found = sends.find(
      (entry, index) =>
        index >= baseline &&
        entry.channel === SHARE_CAPTURE_READY_CHANNEL &&
        (entry.message as { requestId?: number }).requestId === requestId
    );
    if (found !== undefined) {
      return found;
    }
    await flushReact?.();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ready ping requestId=${requestId}`);
};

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

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.assign(dom.window, {
  IS_REACT_ACT_ENVIRONMENT: true,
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

const mermaidSandbox = (overrides: Record<string, unknown> = {}): Record<string, unknown> => {
  const sandbox = captureSandbox(overrides);
  const render =
    (overrides.__mermaidRender as ((...args: unknown[]) => Promise<{ svg: string }>) | undefined) ??
    (async () => ({ svg: "<html></html>" }));
  dom.window.__mermaidRender = render;
  return {
    ...sandbox,
    createImageBitmap: async () => ({
      width: 120,
      height: 80,
      close: () => undefined,
    }),
    __mermaidRender: render,
    ...overrides,
  };
};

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
  const fill = await pair("apps/desktop/src/renderer/src/lib/share-card-fill.ts");
  assert.equal(fill.legacy.SHARE_CARD_WASH, fill.port.SHARE_CARD_WASH);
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
  const data = new Uint8ClampedArray([200, 120, 80, 255, 0, 0, 0, 0]);
  const legacyMix = fill.legacy.mixCoverFillColor as (r: number, g: number, b: number) => string;
  const portMix = fill.port.mixCoverFillColor as (r: number, g: number, b: number) => string;
  assert.equal(averageRgbaFill(data), legacyMix(200, 120, 80));
  assert.equal(averageRgbaFill(data), portMix(200, 120, 80));
  assert.notEqual(legacyMix(255, 255, 255), legacyMix(0, 0, 0));
});

it("gap centers match legacy ordering", () => {
  const bands = [
    { top: 0, bottom: 12 },
    { top: 10, bottom: 20 },
    { top: 30, bottom: 34 },
  ];
  assert.deepEqual(gapCenters(bands, 40), [25, 37]);
});

it("mermaid export keeps InvalidMermaidSvg error copy", () => {
  const source = readFileSync(path.join(root, "apps/desktop/src/renderer/src/lib/mermaid-export.ts"), "utf8");
  assert.match(source, /InvalidMermaidSvg\.make\(\{ message: "Invalid Mermaid SVG" \}\)/);
  assert.equal((source.match(/"Invalid Mermaid SVG"/g) ?? []).length >= 3, true);
});

it("share image layout text walker bands match legacy", async () => {
  const layout = {
    legacy: load(await bundle("apps/desktop/src/renderer/src/lib/share-image-layout.ts", "legacy"), captureSandbox()),
    port: load(await bundle("apps/desktop/src/renderer/src/lib/share-image-layout.ts", "port"), captureSandbox()),
  };
  const rootEl = buildTextWalkerLayoutRoot();
  const golden = withTextWalkerClientRects(() =>
    (layout.legacy.measureShareImageLayout as (node: HTMLElement) => ShareImageLayout)(rootEl)
  );
  const ported = withTextWalkerClientRects(() =>
    (layout.port.measureShareImageLayout as (node: HTMLElement) => ShareImageLayout)(rootEl)
  );
  same(golden, ported);
  assert.equal(golden.width, 360);
  assert.equal(golden.height, 220);
  assert.equal(golden.padding, 24);
  assert.equal(JSON.stringify(golden.safeBreaks), JSON.stringify([2.5, 30, 117, 216.5]));
  assert.equal(JSON.stringify(golden.preferredBreaks), JSON.stringify([1.5, 120, 216.5]));
  dom.document.body.removeChild(rootEl);
});

it("share image layout matches on a synthetic poster", async () => {
  const layout = {
    legacy: load(await bundle("apps/desktop/src/renderer/src/lib/share-image-layout.ts", "legacy"), captureSandbox()),
    port: load(await bundle("apps/desktop/src/renderer/src/lib/share-image-layout.ts", "port"), captureSandbox()),
  };
  const rootEl = buildPosterRoot();
  const legacy = (layout.legacy.measureShareImageLayout as (node: HTMLElement) => unknown)(rootEl);
  const ported = (layout.port.measureShareImageLayout as (node: HTMLElement) => unknown)(rootEl);
  same(legacy, ported);
  assert.equal(JSON.stringify(legacy), JSON.stringify(ported));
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
  const layout = {
    legacy: load(await bundle("apps/desktop/src/renderer/src/lib/share-image-layout.ts", "legacy"), captureSandbox()),
    port: load(await bundle("apps/desktop/src/renderer/src/lib/share-image-layout.ts", "port"), captureSandbox()),
  };
  const rootEl = buildPosterRoot();
  same(
    (layout.legacy.measureShareImageLayout as (node: HTMLElement) => unknown)(rootEl),
    (layout.port.measureShareImageLayout as (node: HTMLElement) => unknown)(rootEl)
  );
  dom.document.body.removeChild(rootEl);

  const share = {
    legacy: load(await bundle("apps/desktop/src/renderer/src/lib/capture-prompt-share.ts", "legacy"), captureSandbox()),
    port: load(await bundle("apps/desktop/src/renderer/src/lib/capture-prompt-share.ts", "port"), captureSandbox()),
  };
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
  const fill = await pair("apps/desktop/src/renderer/src/lib/share-card-fill.ts");
  const mixLegacy = fill.legacy.mixCoverFillColor as (r: number, g: number, b: number) => string;
  const mixPort = fill.port.mixCoverFillColor as (r: number, g: number, b: number) => string;
  const white = mixLegacy(255, 255, 255);
  same(white, mixPort(255, 255, 255));
  assert.equal(white, "rgb(97, 97, 97)");
  same(mixLegacy(12, 84, 200), mixPort(12, 84, 200));
  assert.equal(mixLegacy(200, 40, 40), "rgb(200, 40, 40)");
  assert.equal(typeof share.legacy.waitForShareCard, "function");
  assert.equal(typeof share.port.waitForShareCard, "function");
});

it("renderMermaidExport keeps legacy error messages under fakes", async () => {
  const entry = "apps/desktop/src/renderer/src/lib/mermaid-export.ts";
  const payload = { theme: "light" as const, format: "png" as const, source: "graph TD" as const };
  const cases = [
    {
      label: "invalid-svg",
      install: (sandbox: Record<string, unknown>) => {
        const render = async () => ({ svg: "<html></html>" });
        dom.window.__mermaidRender = render;
        sandbox.__mermaidRender = render;
      },
      message: "Invalid Mermaid SVG",
    },
    {
      label: "invalid-dimensions",
      install: (sandbox: Record<string, unknown>) => {
        const render = async () => ({
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 0" width="0" height="0"></svg>',
        });
        dom.window.__mermaidRender = render;
        sandbox.__mermaidRender = render;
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
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          return message === sample.message;
        }
      );
      if (era === "port" && sample.label === "invalid-svg") {
        const portSource = readFileSync(path.join(root, entry), "utf8");
        assert.match(portSource, /InvalidMermaidSvg\.make\(\{ message: "Invalid Mermaid SVG" \}\)/);
      }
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
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          return message === sample.message;
        }
      ),
      assert.rejects(
        () => (portApi.renderMermaidExport as (value: typeof payload) => Promise<unknown>)(payload),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          return message === sample.message;
        }
      ),
    ]);
    if (sample.label === "invalid-dimensions") {
      const portSandbox = mermaidSandbox();
      sample.install(portSandbox);
      dom.document.body.replaceChildren();
      const portApi = load(await bundle(entry, "port"), portSandbox);
      const validateMermaidSvg = portApi.validateMermaidSvg as (
        value: typeof payload
      ) => Effect.Effect<unknown, unknown>;
      const exit = await Effect.runPromiseExit(validateMermaidSvg(payload));
      assert.equal(exit._tag, "Failure");
      const reason = (exit.cause as { reasons?: Array<{ _tag: string; error?: { _tag: string } }> }).reasons?.[0];
      assert.equal(reason?._tag, "Fail");
      assert.equal(reason?.error?._tag, "InvalidMermaidDimensions");
    }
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

const shareCapturePayload = {
  kind: "caption" as const,
  coverSrc: "",
  durationMs: 1200,
  quote: { quote: "Line one", startMs: 250, endMs: 900, contextBefore: "", contextAfter: "" },
  sourceByline: "Channel",
  sourceTitle: "Title",
  tagline: "Saved with VidBee",
};

it("share card logo matches legacy", async () => {
  const logo = await pair("apps/desktop/src/renderer/src/components/transcript/share-card-logo.ts");
  same(logo.legacy.SHARE_CARD_LOGO_SRC, logo.port.SHARE_CARD_LOGO_SRC);
});

it("share capture IPC matches legacy pings and render flow", async () => {
  const legacySource = gitText("apps/desktop/src/renderer/src/pages/ShareCapture.tsx");
  const portSource = readFileSync(path.join(root, "apps/desktop/src/renderer/src/pages/ShareCapture.tsx"), "utf8");
  assert.match(legacySource, /requestId: 0, width: 0, height: 0/);
  assert.match(portSource, /requestId: 0, width: 0, height: 0/);
  assert.match(legacySource, /requestId == null \|\| !payload/);
  assert.match(portSource, /requestId == null \|\| !payload/);

  for (const era of ["legacy", "port"] as const) {
    dom.document.body.replaceChildren();
    const { sends, listeners, flushReact, dispatchRender } = await mountShareCapture(era, {
      revision: captureCheckpoint,
    });
    assert.equal(sends.length >= 1, true);
    const initial = sends[0];
    assert.equal(initial !== undefined, true);
    if (initial) {
      const ready = initial.message as { requestId: number; width: number; height: number };
      assert.equal(ready.requestId, 0);
      assert.equal(ready.width, 0);
      assert.equal(ready.height, 0);
      assert.equal(initial.channel, SHARE_CAPTURE_READY_CHANNEL);
    }
    const onRender = listeners.get(SHARE_CAPTURE_RENDER_CHANNEL);
    assert.equal(typeof onRender, "function");
    await dispatchRender({ requestId: 2, payload: shareCapturePayload });
    assert.equal(listeners.has(SHARE_CAPTURE_RENDER_CHANNEL), true);
    assert.equal(listeners.has(MERMAID_EXPORT_CHANNEL), true);
  }
});

it("share capture ready payload matches legacy after render", async () => {
  const legacyReady: IpcSend[] = [];
  const portReady: IpcSend[] = [];
  const stubLayouts: unknown[] = [];
  for (const [era, readyLog] of [
    ["legacy", legacyReady],
    ["port", portReady],
  ] as const) {
    dom.document.body.replaceChildren();
    const { sends, unmount, flushReact, dispatchRender } = await mountShareCapture(era, {
      shareCaptureLive: true,
      revision: captureCheckpoint,
    });
    assert.equal(sends[0]?.channel, SHARE_CAPTURE_READY_CHANNEL);
    const initial = sends[0]?.message as { requestId: number; width: number; height: number };
    assert.equal(initial.requestId, 0);
    assert.equal(initial.width, 0);
    assert.equal(initial.height, 0);
    const baseline = sends.length;
    await dispatchRender({ requestId: 4, payload: shareCapturePayload });
    const measured = await waitForShareCaptureReady(sends, baseline, 4, flushReact);
    const message = measured.message as {
      requestId: number;
      width: number;
      height: number;
      layout?: ShareImageLayout;
    };
    assert.equal(message.requestId, 4);
    assert.equal(message.width, buildShareCaptureReady({ requestId: 4, width: 180.8, height: 96.3 }).width);
    assert.equal(message.height, buildShareCaptureReady({ requestId: 4, width: 180.8, height: 96.3 }).height);
    assert.equal(isStubShareCaptureLayout(message.layout), false);
    assert.equal(message.layout?.width, 180.8);
    assert.equal(message.layout?.padding, (36 / 540) * 180.8);
    assert.equal(Array.isArray(message.layout?.safeBreaks), true);
    readyLog.push(measured);
    unmount();

    dom.document.body.replaceChildren();
    const stubbed = await mountShareCapture(era, { shareCaptureLive: false, revision: captureCheckpoint });
    const stubBaseline = stubbed.sends.length;
    await stubbed.dispatchRender({ requestId: 5, payload: shareCapturePayload });
    const stubMeasured = await waitForShareCaptureReady(stubbed.sends, stubBaseline, 5, stubbed.flushReact);
    const stubMessage = stubMeasured.message as { layout?: unknown };
    assert.equal(isStubShareCaptureLayout(stubMessage.layout), true);
    assert.notEqual(JSON.stringify(stubMessage.layout), JSON.stringify(message.layout));
    stubLayouts.push(stubMessage.layout);
    stubbed.unmount();
  }
  same(legacyReady[0]?.message, portReady[0]?.message);
  const legacyLiveLayout = (legacyReady[0]?.message as { layout?: unknown } | undefined)?.layout;
  const portLiveLayout = (portReady[0]?.message as { layout?: unknown } | undefined)?.layout;
  assert.notEqual(JSON.stringify(stubLayouts[0]), JSON.stringify(legacyLiveLayout));
  assert.notEqual(JSON.stringify(stubLayouts[1]), JSON.stringify(portLiveLayout));
});

it("ShareCapture cancels the in-flight ready ping without a late send", async () => {
  for (const era of ["legacy", "port"] as const) {
    dom.document.body.replaceChildren();
    Object.assign(dom.window, { __resolveShareCaptureWait: undefined });
    const { sends, dispatchRender, flushReact, context } = await mountShareCapture(era, {
      shareCaptureSlowWait: true,
      revision: captureCheckpoint,
    });
    const baseline = sends.length;
    (dom.window as { __shareRenderMessage?: { requestId: number; payload: unknown } }).__shareRenderMessage = {
      requestId: 3,
      payload: shareCapturePayload,
    };
    vm.runInContext(
      `require("react").act(() => {
        window.__shareCaptureOnRender?.(window.__shareRenderMessage);
      });`,
      context
    );
    vm.runInContext(
      `require("react").act(() => {
        globalThis.__shareCaptureRoot.unmount();
      });`,
      context
    );
    const resolveWait = (dom.window as { __resolveShareCaptureWait?: () => void }).__resolveShareCaptureWait;
    resolveWait?.();
    await flushReact();
    const late = sends.find(
      (entry, index) =>
        index >= baseline &&
        entry.channel === SHARE_CAPTURE_READY_CHANNEL &&
        (entry.message as { requestId?: number }).requestId === 3
    );
    assert.equal(late, undefined);
  }
});

it("useCoverFillColor ignores late fills after unmount", async () => {
  let finishDecode: (() => void) | undefined;
  class SlowDecodeImage extends dom.Image {
    override complete = false;
    override naturalWidth = 32;
    override decode(): Promise<void> {
      return new Promise((resolve) => {
        finishDecode = () => {
          this.complete = true;
          resolve();
        };
      });
    }
  }
  const cover = "https://example.com/cover.png";
  const { createRoot: bundleCreateRoot } = require("react-dom/client") as typeof import("react-dom/client");
  const runProbe = async (era: "legacy" | "port") => {
    const sandbox = captureSandbox();
    sandbox.Image = SlowDecodeImage;
    const mod = load(
      await bundle("apps/desktop/src/renderer/src/lib/share-card-fill.ts", era, "ts", ["react", "react/jsx-runtime"]),
      sandbox
    );
    const useCoverFillColor = mod.useCoverFillColor as (src: string | null) => { color: string; ready: boolean };
    const states: Array<{ ready: boolean; color: string }> = [];
    const Probe = () => {
      const fill = useCoverFillColor(cover);
      states.push(fill);
      return reactRuntime.createElement("div", { "data-ready": String(fill.ready), "data-color": fill.color });
    };
    const host = dom.document.createElement("div");
    dom.document.body.appendChild(host);
    const reactRoot = bundleCreateRoot(host);
    await reactAct(async () => {
      reactRoot.render(reactRuntime.createElement(reactRuntime.StrictMode, null, reactRuntime.createElement(Probe)));
    });
    const pending = states.at(-1)?.ready === false;
    assert.equal(pending, true);
    reactRoot.unmount();
    dom.document.body.removeChild(host);
    finishDecode?.();
    await reactAct(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(states.at(-1)?.ready, false);
  };
  for (const era of ["legacy", "port"] as const) {
    finishDecode = undefined;
    await runProbe(era);
  }
});

const chromeProps = {
  tagline: "Saved with VidBee",
  sourceTitle: "Episode title",
  sourceByline: "Example Channel",
  variant: "fill" as const,
  children: "Quote body",
  testId: "chrome-card",
};

const captionCardProps = {
  tagline: "Saved with VidBee",
  sourceTitle: "Episode title",
  sourceByline: "Example Channel",
  coverSrc: "",
  durationMs: 120_000,
  quote: {
    quote: "Share this clip",
    startMs: 12_500,
    endMs: 19_000,
    before: "Before",
    after: "After",
  },
};

const promptCardProps = {
  tagline: "Saved with VidBee",
  sourceTitle: "Episode title",
  sourceByline: "Example Channel",
  coverSrc: "",
  markdown: "## Reply",
  thinkingLabel: "2s",
  userText: "Summarize this",
  runId: "run-1",
  userSkills: [],
  artifacts: [],
};

const shareComponentReactExternal = ["react", "react/jsx-runtime", "react-dom/server"];

it("transcript share chrome StrictMode markup matches legacy", async () => {
  const entry = "apps/desktop/src/renderer/src/components/transcript/TranscriptShareCardChrome.tsx";
  const legacyMarkup = renderBundledMarkup(
    await bundle(entry, "legacy", "tsx", shareComponentReactExternal),
    "TranscriptShareCardChrome",
    chromeProps
  );
  const portMarkup = renderBundledMarkup(
    await bundle(entry, "port", "tsx", shareComponentReactExternal),
    "TranscriptShareCardChrome",
    chromeProps
  );
  assert.equal(legacyMarkup, portMarkup);
  assert.match(legacyMarkup, /data-share-fill="ready"/);
  assert.match(legacyMarkup, /dark relative box-border/);
});

it("transcript caption share card StrictMode markup matches legacy", async () => {
  const entry = "apps/desktop/src/renderer/src/components/transcript/TranscriptCaptionShareCard.tsx";
  const legacyMarkup = renderBundledMarkup(
    await bundle(entry, "legacy", "tsx", shareComponentReactExternal),
    "TranscriptCaptionShareCard",
    captionCardProps
  );
  const portMarkup = renderBundledMarkup(
    await bundle(entry, "port", "tsx", shareComponentReactExternal),
    "TranscriptCaptionShareCard",
    captionCardProps
  );
  // Every caption line is now laid out in the direction of its own language.
  const directed = legacyMarkup.replaceAll(/(<p class="whitespace-pre-wrap [^>]*)>/g, '$1 dir="auto">');
  assert.notEqual(directed, legacyMarkup);
  assert.equal(portMarkup, directed);
  assert.match(legacyMarkup, /Share this clip/);
  assert.match(legacyMarkup, /transcript-caption-share-card/);
});

it("caption share card sources keep the tagline prop", () => {
  const source = readFileSync(
    path.join(root, "apps/desktop/src/renderer/src/components/transcript/TranscriptCaptionShareCard.tsx"),
    "utf8"
  );
  assert.match(source, /tagline: string/);
  assert.match(source, /tagline,/);
});

it("transcript prompt share card StrictMode markup matches legacy", async () => {
  const entry = "apps/desktop/src/renderer/src/components/transcript/TranscriptPromptShareCard.tsx";
  const legacyMarkup = renderBundledMarkup(
    await bundle(entry, "legacy", "tsx", shareComponentReactExternal),
    "TranscriptPromptShareCard",
    promptCardProps
  );
  const portMarkup = renderBundledMarkup(
    await bundle(entry, "port", "tsx", shareComponentReactExternal),
    "TranscriptPromptShareCard",
    promptCardProps
  );
  assert.equal(legacyMarkup, portMarkup);
  assert.match(legacyMarkup, /Summarize this/);
  assert.match(legacyMarkup, /transcript-prompt-share-card/);
  assert.match(legacyMarkup, /2s/);
});

it("prompt share card sources keep thinkingLabel", () => {
  const source = readFileSync(
    path.join(root, "apps/desktop/src/renderer/src/components/transcript/TranscriptPromptShareCard.tsx"),
    "utf8"
  );
  assert.match(source, /thinkingLabel\?:/);
});

const mermaidPayload = { theme: "light" as const, format: "png" as const, source: "graph TD" as const };
const validSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="120" height="80"><rect width="120" height="80" fill="white"/></svg>';

it("renderMermaidExport success path matches legacy", async () => {
  const entry = "apps/desktop/src/renderer/src/lib/mermaid-export.ts";
  const renderCalls: unknown[][] = [];
  for (const era of ["legacy", "port"] as const) {
    const sandbox = mermaidSandbox({
      __mermaidRender: async (...args: unknown[]) => {
        renderCalls.push(args);
        return { svg: validSvg };
      },
    });
    dom.document.documentElement.className = "";
    dom.document.body.replaceChildren();
    const api = load(await bundle(entry, era), sandbox);
    const result = await (api.renderMermaidExport as (value: typeof mermaidPayload) => Promise<unknown>)(
      mermaidPayload
    );
    assert.equal(typeof result, "object");
    const image = result as { width: number; height: number; data: Uint8Array };
    assert.equal(image.width, 120);
    assert.equal(image.height, 80);
    assert.equal(ArrayBuffer.isView(image.data), true);
  }
  assert.equal(renderCalls.length >= 2, true);
  for (const call of renderCalls) {
    assert.equal(call[0], "mermaid-export");
  }
});

it("mermaid render id is wired in the port module", () => {
  const source = readFileSync(path.join(root, "apps/desktop/src/renderer/src/lib/mermaid-export.ts"), "utf8");
  assert.match(source, /render\("mermaid-export"/);
});

it("renderMermaidExport encode failures reject like legacy", async () => {
  const entry = "apps/desktop/src/renderer/src/lib/mermaid-export.ts";
  const previousMermaid = stubs["@vidbee/ui/lib/mermaid-export"];
  const previousStreamdown = stubs.streamdown;
  stubs["@vidbee/ui/lib/mermaid-export"] = "exports.prepareMermaidExport = (source, svg) => source ?? String(svg);";
  stubs.streamdown = `exports.svgToRasterBlob = async () => { throw new Error("Invalid Mermaid SVG"); }`;
  try {
    for (const era of ["legacy", "port"] as const) {
      const sandbox = mermaidSandbox({
        __mermaidRender: async () => ({ svg: validSvg }),
      });
      dom.document.body.replaceChildren();
      const api = load(await bundle(entry, era), sandbox);
      await assert.rejects(
        () => (api.renderMermaidExport as (value: typeof mermaidPayload) => Promise<unknown>)(mermaidPayload),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          return message === "Invalid Mermaid SVG";
        }
      );
    }
  } finally {
    stubs["@vidbee/ui/lib/mermaid-export"] = previousMermaid;
    stubs.streamdown = previousStreamdown;
  }
});

it("capture prompt share blob and clipboard failures match legacy", async () => {
  const entry = "apps/desktop/src/renderer/src/lib/capture-prompt-share.ts";
  const payload = shareCapturePayload;
  for (const era of ["legacy", "port"] as const) {
    const captureFail = captureSandbox({
      __captureShare: async () => {
        throw new Error("capture failed");
      },
    });
    const captureApi = load(await bundle(entry, era), captureFail);
    await assert.rejects(
      () => (captureApi.captureShareImageBlob as (value: typeof payload) => Promise<Blob>)(payload),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        return message === "capture failed";
      }
    );
    const writeFail = captureSandbox({
      __writeShare: async () => {
        throw new Error("copy failed");
      },
    });
    const writeApi = load(await bundle(entry, era), writeFail);
    await assert.rejects(
      () => (writeApi.copyShareImageBlob as (png: Blob) => Promise<void>)(new Blob()),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        return message === "copy failed";
      }
    );
  }
});

it("waitForShareCard fill timeout matches legacy", async () => {
  const entry = "apps/desktop/src/renderer/src/lib/capture-prompt-share.ts";
  assert.match(gitText(entry), /FILL_READY_TIMEOUT_MS = 4000/);
  assert.match(readFileSync(path.join(root, entry), "utf8"), /FILL_READY_TIMEOUT_MS = 4000/);
  for (const era of ["legacy", "port"] as const) {
    const delays: number[] = [];
    const sandbox = captureSandbox();
    const originalSetTimeout = sandbox.window.setTimeout.bind(sandbox.window);
    sandbox.window.setTimeout = ((handler: () => void, timeout?: number) => {
      delays.push(timeout ?? 0);
      return originalSetTimeout(handler, 0);
    }) as typeof setTimeout;
    const api = load(await bundle(entry, era), sandbox);
    const element = dom.document.createElement("div");
    element.setAttribute("data-share-fill", "pending");
    await (api.waitForShareCard as (node: HTMLElement) => Promise<void>)(element);
    assert.equal(
      delays.some((value) => value === 4000),
      true
    );
  }
});

it.effect("lane sentinel", () =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(Effect.fail("renderer-capture-presentation sentinel"));
    assert.equal(exit._tag, "Failure");
  })
);
