import { packageRoot } from "./internal/composer.js";
/**
 * Registered identity root for the exact @vidbee/browser-capture workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/browser-capture workspace.
 *
 * **Example** (Inspect $BrowserCaptureId package registration)
 *
 * ```ts
 * import { $BrowserCaptureId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($BrowserCaptureId.name, "@vidbee/browser-capture")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $BrowserCaptureId = packageRoot("@vidbee/browser-capture");
/**
 * Registered identity root for the exact @vidbee/browser-capture-legacy workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/browser-capture-legacy workspace.
 *
 * **Example** (Inspect $BrowserCaptureLegacyId package registration)
 *
 * ```ts
 * import { $BrowserCaptureLegacyId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($BrowserCaptureLegacyId.name, "@vidbee/browser-capture-legacy")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $BrowserCaptureLegacyId = packageRoot("@vidbee/browser-capture-legacy");
/**
 * Registered identity root for the exact @vidbee/cli workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/cli workspace.
 *
 * **Example** (Inspect $CliId package registration)
 *
 * ```ts
 * import { $CliId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($CliId.name, "@vidbee/cli")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $CliId = packageRoot("@vidbee/cli");
/**
 * Registered identity root for the exact @vidbee/cli-legacy workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/cli-legacy workspace.
 *
 * **Example** (Inspect $CliLegacyId package registration)
 *
 * ```ts
 * import { $CliLegacyId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($CliLegacyId.name, "@vidbee/cli-legacy")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $CliLegacyId = packageRoot("@vidbee/cli-legacy");
/**
 * Registered identity root for the exact @vidbee/db workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/db workspace.
 *
 * **Example** (Inspect $DbId package registration)
 *
 * ```ts
 * import { $DbId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($DbId.name, "@vidbee/db")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $DbId = packageRoot("@vidbee/db");
/**
 * Provides the package identity for differential-kit services and schemas.
 *
 * **Example** (Compose the differential service key)
 *
 * ```ts
 * import { $DifferentialKitId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($DifferentialKitId.create("Differential.service")`DifferentialKit`, "@vidbee/differential-kit/Differential.service/DifferentialKit")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $DifferentialKitId = packageRoot("@vidbee/differential-kit");
/**
 * Registered identity root for the exact @vidbee/downloader-core workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/downloader-core workspace.
 *
 * **Example** (Inspect $DownloaderCoreId package registration)
 *
 * ```ts
 * import { $DownloaderCoreId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($DownloaderCoreId.name, "@vidbee/downloader-core")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $DownloaderCoreId = packageRoot("@vidbee/downloader-core");
/**
 * Registered identity root for the exact @vidbee/downloader-core-legacy workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/downloader-core-legacy workspace.
 *
 * **Example** (Inspect $DownloaderCoreLegacyId package registration)
 *
 * ```ts
 * import { $DownloaderCoreLegacyId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($DownloaderCoreLegacyId.name, "@vidbee/downloader-core-legacy")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $DownloaderCoreLegacyId = packageRoot("@vidbee/downloader-core-legacy");
/**
 * Registered identity root for the exact @vidbee/i18n workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/i18n workspace.
 *
 * **Example** (Inspect $I18nId package registration)
 *
 * ```ts
 * import { $I18nId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($I18nId.name, "@vidbee/i18n")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $I18nId = packageRoot("@vidbee/i18n");
/**
 * Registered identity root for the exact @vidbee/identity workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/identity workspace.
 *
 * **Example** (Inspect $IdentityId package registration)
 *
 * ```ts
 * import { $IdentityId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($IdentityId.name, "@vidbee/identity")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $IdentityId = packageRoot("@vidbee/identity");
/**
 * Registered identity root for the exact @vidbee/logger workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/logger workspace.
 *
 * **Example** (Inspect $LoggerId package registration)
 *
 * ```ts
 * import { $LoggerId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($LoggerId.name, "@vidbee/logger")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $LoggerId = packageRoot("@vidbee/logger");
/**
 * Registered identity root for the exact @vidbee/schema workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/schema workspace.
 *
 * **Example** (Inspect $SchemaId package registration)
 *
 * ```ts
 * import { $SchemaId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($SchemaId.name, "@vidbee/schema")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $SchemaId = packageRoot("@vidbee/schema");
/**
 * Registered identity root for the exact @vidbee/standards workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/standards workspace.
 *
 * **Example** (Inspect $StandardsId package registration)
 *
 * ```ts
 * import { $StandardsId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($StandardsId.name, "@vidbee/standards")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $StandardsId = packageRoot("@vidbee/standards");
/**
 * Registered identity root for the exact @vidbee/subscriptions-core workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/subscriptions-core workspace.
 *
 * **Example** (Inspect $SubscriptionsCoreId package registration)
 *
 * ```ts
 * import { $SubscriptionsCoreId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($SubscriptionsCoreId.name, "@vidbee/subscriptions-core")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $SubscriptionsCoreId = packageRoot("@vidbee/subscriptions-core");
/**
 * Registered identity root for the exact @vidbee/subscriptions-core-legacy workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/subscriptions-core-legacy workspace.
 *
 * **Example** (Inspect $SubscriptionsCoreLegacyId package registration)
 *
 * ```ts
 * import { $SubscriptionsCoreLegacyId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($SubscriptionsCoreLegacyId.name, "@vidbee/subscriptions-core-legacy")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $SubscriptionsCoreLegacyId = packageRoot("@vidbee/subscriptions-core-legacy");
/**
 * Registered identity root for the exact @vidbee/task-queue workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/task-queue workspace.
 *
 * **Example** (Inspect $TaskQueueId package registration)
 *
 * ```ts
 * import { $TaskQueueId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($TaskQueueId.name, "@vidbee/task-queue")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $TaskQueueId = packageRoot("@vidbee/task-queue");
/**
 * Registered identity root for the exact @vidbee/task-queue-legacy workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/task-queue-legacy workspace.
 *
 * **Example** (Inspect $TaskQueueLegacyId package registration)
 *
 * ```ts
 * import { $TaskQueueLegacyId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($TaskQueueLegacyId.name, "@vidbee/task-queue-legacy")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $TaskQueueLegacyId = packageRoot("@vidbee/task-queue-legacy");
/**
 * Registered identity root for the exact @vidbee/transcription workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/transcription workspace.
 *
 * **Example** (Inspect $TranscriptionId package registration)
 *
 * ```ts
 * import { $TranscriptionId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($TranscriptionId.name, "@vidbee/transcription")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $TranscriptionId = packageRoot("@vidbee/transcription");
/**
 * Registered identity root for the exact @vidbee/transcription-legacy workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/transcription-legacy workspace.
 *
 * **Example** (Inspect $TranscriptionLegacyId package registration)
 *
 * ```ts
 * import { $TranscriptionLegacyId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($TranscriptionLegacyId.name, "@vidbee/transcription-legacy")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $TranscriptionLegacyId = packageRoot("@vidbee/transcription-legacy");
/**
 * Registered identity root for the exact @vidbee/ui workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the @vidbee/ui workspace.
 *
 * **Example** (Inspect $UiId package registration)
 *
 * ```ts
 * import { $UiId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($UiId.name, "@vidbee/ui")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $UiId = packageRoot("@vidbee/ui");
/**
 * Registered identity root for the exact vidbee workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the vidbee workspace.
 *
 * **Example** (Inspect $DesktopId package registration)
 *
 * ```ts
 * import { $DesktopId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($DesktopId.name, "vidbee")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $DesktopId = packageRoot("vidbee");
/**
 * Registered identity root for the exact vidbee-extension workspace manifest.
 *
 * **When to use**
 * Use to bind declarations owned by the vidbee-extension workspace.
 *
 * **Example** (Inspect $ExtensionId package registration)
 *
 * ```ts
 * import { $ExtensionId } from "@vidbee/identity/packages"
 * import { strictEqual } from "node:assert"
 * strictEqual($ExtensionId.name, "vidbee-extension")
 * ```
 *
 * @category identifiers
 * @since 0.0.0
 */
export const $ExtensionId = packageRoot("vidbee-extension");
export type { Preserved } from "./Identity.js";
