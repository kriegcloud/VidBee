import { isDedicatedSessionPlatform, resolveMappedProfileSource } from "@vidbee/downloader-core/mapped-profile-source";
import { resolveSocialSource } from "@vidbee/downloader-core/social-media";
import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import { DedicatedSession } from "./DedicatedSession.service.js";
import { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DedicatedSession.layer");

/**
 * One dedicated login child. `running` is true until the child exits.
 *
 * @category models
 * @since 0.0.0
 */
export interface DedicatedSessionChild {
  readonly running: () => boolean;
}
/**
 * Child process stdio for a dedicated login browser. The frozen manager uses `ignore`.
 *
 * **Example** (Read the ignored stdio mode)
 *
 * ```ts
 * import { DedicatedSessionStdio } from "./DedicatedSession.layer.js"
 * import * as S from "effect/Schema"
 * S.is(DedicatedSessionStdio)("ignore") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DedicatedSessionStdio = LiteralKit(["ignore"]).pipe(
  $I.annoteSchema("DedicatedSessionStdio", { description: "Dedicated login browser stdio mode." })
);
/**
 * Decoded dedicated-session stdio mode.
 *
 * @category type-level
 * @since 0.0.0
 */
export type DedicatedSessionStdio = typeof DedicatedSessionStdio.Type;
/**
 * Directory options for a dedicated profile. The frozen manager uses a private mode.
 *
 * **Example** (Read the private directory mode)
 *
 * ```ts
 * import { DedicatedSessionMkdir } from "./DedicatedSession.layer.js"
 * import * as S from "effect/Schema"
 * S.is(DedicatedSessionMkdir)({ mode: 0o700, recursive: true }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DedicatedSessionMkdir = S.Struct({ mode: S.Finite, recursive: S.Boolean }).pipe(
  $I.annoteSchema("DedicatedSessionMkdir", { description: "Dedicated profile directory options." })
);
/**
 * Decoded mkdir options.
 *
 * @category type-level
 * @since 0.0.0
 */
export type DedicatedSessionMkdir = typeof DedicatedSessionMkdir.Type;
/**
 * A child that is stored only after `ready` succeeds. An error completes `ready` first.
 *
 * @category models
 * @since 0.0.0
 */
export interface DedicatedSessionSpawn {
  readonly child: DedicatedSessionChild;
  readonly ready: Effect.Effect<void, MainFailure>;
}
/**
 * Injected browser, directory and keyring observations. Tests never launch the owner's Chrome.
 *
 * @category models
 * @since 0.0.0
 */
export interface DedicatedSessionHost {
  readonly directoryExists: (directory: string) => boolean;
  readonly executable: () => string | null;
  readonly join: (...parts: ReadonlyArray<string>) => string;
  readonly keyring: () => "kwallet" | null;
  readonly mkdir: (directory: string, options: DedicatedSessionMkdir) => void;
  readonly spawn: (
    executable: string,
    args: ReadonlyArray<string>,
    options: { readonly stdio: DedicatedSessionStdio }
  ) => DedicatedSessionSpawn;
  readonly userData: string;
}

const carry = (operation: string, original: unknown): MainFailure =>
  MainFailure.make({
    operation,
    legacyMessage: original instanceof Error ? original.message : String(original),
    original,
  });
const siteOf = (url: string) => {
  const platform = resolveSocialSource(url)?.platform ?? resolveMappedProfileSource(url)?.platform;
  return isDedicatedSessionPlatform(platform) ? platform : undefined;
};

/**
 * Dedicated X and TikTok login sessions. The layer allocates no source-admission owner.
 *
 * **Example** (Build a dedicated session layer)
 *
 * ```ts
 * import { dedicatedSessionLayer } from "./DedicatedSession.layer.js"
 * dedicatedSessionLayer.name // => "dedicatedSessionLayer"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const dedicatedSessionLayer = (host: DedicatedSessionHost) =>
  Layer.sync(DedicatedSession, () => {
    const children = MutableHashMap.empty<string, DedicatedSessionChild>();
    const directory = (platform: string) => host.join(host.userData, "social-sessions", platform, "browser-session");
    const open = Effect.fn("DedicatedSession.open")(function* (url: string) {
      const platform = siteOf(url);
      if (platform === undefined) {
        return yield* carry(
          "open",
          new Error("Dedicated browser sessions support X, TikTok, Reddit and PimpBunny profiles.")
        );
      }
      const executable = host.executable();
      if (executable === null) {
        return yield* carry("open", new Error("Install Chrome or Chromium to sign in to this profile."));
      }
      const folder = directory(platform);
      yield* Effect.try({
        try: () => host.mkdir(folder, { mode: 0o700, recursive: true }),
        catch: (original) => carry("open", original),
      });
      const previous = Option.getOrUndefined(MutableHashMap.get(children, platform));
      if (previous?.running() === true) {
        return yield* carry("open", new Error("The dedicated login window is already open."));
      }
      const opened = host.spawn(
        executable,
        [
          `--user-data-dir=${folder}`,
          "--no-first-run",
          ...(host.keyring() === "kwallet" ? ["--password-store=kwallet"] : []),
          platform === "reddit"
            ? "https://www.reddit.com/"
            : platform === "pimpbunny"
              ? (resolveMappedProfileSource(url)?.profileUrl ?? "https://pimpbunny.com/")
              : platform === "x"
                ? "https://x.com/home"
                : "https://www.tiktok.com/",
        ],
        { stdio: "ignore" }
      );
      yield* opened.ready;
      MutableHashMap.set(children, platform, opened.child);
    });
    const cookieArgs = Effect.fn("DedicatedSession.cookieArgs")(function* (url: string) {
      const platform = siteOf(url);
      if (platform === undefined) return null;
      const folder = directory(platform);
      if (!host.directoryExists(folder)) return null;
      const child = Option.getOrUndefined(MutableHashMap.get(children, platform));
      if (child?.running() === true) {
        return yield* carry("cookieArgs", new Error("Close the dedicated login window before mapping or downloading."));
      }
      const keyring = host.keyring() === "kwallet" ? "+kwallet" : "";
      return ["--cookies-from-browser", `chrome${keyring}:${folder}`] as const;
    });
    return DedicatedSession.of({ cookieArgs, open });
  });
