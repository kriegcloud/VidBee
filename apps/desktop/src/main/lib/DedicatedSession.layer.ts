import { isDedicatedSessionPlatform } from "@vidbee/downloader-core/mapped-profile-source";
import { resolveSocialSource } from "@vidbee/downloader-core/social-media";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import { DedicatedSession } from "./DedicatedSession.service.js";
import { MainFailure } from "./MainFailure.errors.js";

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
  readonly mkdir: (directory: string) => void;
  readonly spawn: (
    executable: string,
    args: ReadonlyArray<string>
  ) => Effect.Effect<DedicatedSessionChild, MainFailure>;
  readonly userData: string;
}

const carry = (operation: string, original: unknown): MainFailure =>
  MainFailure.make({
    operation,
    legacyMessage: original instanceof Error ? original.message : String(original),
    original,
  });
const siteOf = (url: string) => {
  const platform = resolveSocialSource(url)?.platform;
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
        return yield* carry("open", new Error("A dedicated browser session is available for X and TikTok profiles."));
      }
      const executable = host.executable();
      if (executable === null) {
        return yield* carry("open", new Error("Install Chrome or Chromium to sign in to this profile."));
      }
      const folder = directory(platform);
      yield* Effect.try({
        try: () => host.mkdir(folder),
        catch: (original) => carry("open", original),
      });
      const previous = Option.getOrUndefined(MutableHashMap.get(children, platform));
      if (previous !== undefined && previous.running()) {
        return yield* carry("open", new Error("The dedicated login window is already open."));
      }
      const child = yield* host.spawn(executable, [
        `--user-data-dir=${folder}`,
        "--no-first-run",
        ...(host.keyring() === "kwallet" ? ["--password-store=kwallet"] : []),
        platform === "x" ? "https://x.com/home" : "https://www.tiktok.com/",
      ]);
      MutableHashMap.set(children, platform, child);
    });
    const cookieArgs = Effect.fn("DedicatedSession.cookieArgs")(function* (url: string) {
      const platform = siteOf(url);
      if (platform === undefined) return null;
      const folder = directory(platform);
      if (!host.directoryExists(folder)) return null;
      const child = Option.getOrUndefined(MutableHashMap.get(children, platform));
      if (child !== undefined && child.running()) {
        return yield* carry("cookieArgs", new Error("Close the dedicated login window before mapping or downloading."));
      }
      const keyring = host.keyring() === "kwallet" ? "+kwallet" : "";
      return ["--cookies-from-browser", `chrome${keyring}:${folder}`] as const;
    });
    return DedicatedSession.of({ cookieArgs, open });
  });
