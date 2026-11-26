import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { Buffer } from "node:buffer";

type Output = {
  readonly on: (event: "data", listener: (chunk: Buffer) => void) => unknown;
  readonly once: (event: "error", listener: (error: Error) => void) => unknown;
};
type Child = {
  readonly pid?: number | undefined;
  readonly exitCode: number | null;
  readonly signalCode: string | null;
  readonly stdout: Output | null;
  readonly stderr: Output | null;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "close", listener: (code: number | null) => void): unknown;
};

const $I = $DesktopId.create("main/lib/MetadataProcessHost.service");

/**
 * Primitive process acquisition and signal capabilities. The driver owns capture, settlement and cleanup.
 *
 * **Example** (Read the metadata process host contract)
 *
 * ```ts
 * import { MetadataProcessHost } from "./MetadataProcessHost.service.js";
 * void MetadataProcessHost;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class MetadataProcessHost extends Context.Service<
  MetadataProcessHost,
  {
    readonly spawn: (executable: string, args: readonly string[]) => Child;
    readonly lowerPriority: (pid: number | undefined) => void;
    readonly kill: (pid: number | undefined) => void;
  }
>()($I`MetadataProcessHost`) {}
