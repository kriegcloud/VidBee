import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { AppSettings } from "../../shared/types/index.js";

const $I = $DesktopId.create("main/lib/DesktopMetadataHost.service");

/**
 * Primitive settings, cookie, argument and diagnostic providers for metadata orchestration.
 *
 * **Example** (Read the metadata host contract)
 *
 * ```ts
 * import { DesktopMetadataHost } from "./DesktopMetadataHost.service.js";
 * void DesktopMetadataHost;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopMetadataHost extends Context.Service<
  DesktopMetadataHost,
  {
    readonly readSettings: () => AppSettings;
    readonly applyCookieSettings: (
      url: string,
      settings: Pick<AppSettings, "browserForCookies" | "cookiesPath">
    ) => Promise<Partial<AppSettings> | undefined>;
    readonly probeCookieAccess: (browser: string | undefined) => string | null;
    readonly buildVideoArgs: (url: string, settings: AppSettings) => string[];
    readonly buildPlaylistArgs: (url: string, settings: AppSettings) => string[];
    readonly executable: () => string;
    readonly error: (message: string, url: string, original: unknown) => void;
    readonly warn: (message: string, original: unknown) => void;
  }
>()($I`DesktopMetadataHost`) {}
