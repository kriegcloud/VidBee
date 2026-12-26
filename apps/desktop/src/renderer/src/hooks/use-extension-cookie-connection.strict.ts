import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { useEffect, useRef, useState } from "react";

/**
 * Fields the settings page and the home banner render for the cookie bridge.
 *
 * @category models
 * @since 0.0.0
 */
export interface ExtensionCookieConnectionState {
  readonly activeSourceId?: string;
  readonly browser?: string;
  readonly connected: boolean;
  readonly lastSeenAt?: number;
  readonly sites: readonly unknown[];
  readonly sources: readonly unknown[];
}

const quoteJson = (value: string): string => {
  let out = '"';
  for (const character of value) {
    const code = Option.getOrElse(Str.charCodeAt(character, 0), () => 0);
    if (character === '"') out += '\\"';
    else if (character === "\\") out += "\\\\";
    else if (character === "\b") out += "\\b";
    else if (character === "\f") out += "\\f";
    else if (character === "\n") out += "\\n";
    else if (character === "\r") out += "\\r";
    else if (character === "\t") out += "\\t";
    else if (code < 32 || character === "\u2028" || character === "\u2029") {
      out += `\\u${Str.padStart(4, "0")(code.toString(16))}`;
    } else out += character;
  }
  return `${out}"`;
};

const jsonText = (value: unknown): string | undefined => {
  if (value === undefined || typeof value === "function" || typeof value === "symbol") return undefined;
  if (value === null) return "null";
  if (typeof value === "string") return quoteJson(value);
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "bigint") return undefined;
  if (Arr.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      const encoded = jsonText(item);
      parts.push(encoded === undefined ? "null" : encoded);
    }
    return `[${Arr.join(parts, ",")}]`;
  }
  if (typeof value === "object") {
    const parts: string[] = [];
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") continue;
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || descriptor.enumerable !== true) continue;
      const encoded = jsonText(Reflect.get(value, key));
      if (encoded === undefined) continue;
      parts.push(`${quoteJson(key)}:${encoded}`);
    }
    return `{${Arr.join(parts, ",")}}`;
  }
  return undefined;
};

const sameJson = (left: unknown, right: unknown): boolean => jsonText(left) === jsonText(right);

const sameExtensionCookieConnection = (
  current: ExtensionCookieConnectionState,
  next: ExtensionCookieConnectionState
): boolean =>
  current.connected === next.connected &&
  current.browser === next.browser &&
  current.activeSourceId === next.activeSourceId &&
  current.lastSeenAt === next.lastSeenAt &&
  sameJson(current.sites, next.sites) &&
  sameJson(current.sources, next.sources);

const isConnection = (value: unknown): value is ExtensionCookieConnectionState => {
  if (typeof value !== "object" || value === null) return false;
  if (!("connected" in value) || typeof value.connected !== "boolean") return false;
  if (!("sites" in value) || Arr.isArray(value.sites) === false) return false;
  if (!("sources" in value) || Arr.isArray(value.sources) === false) return false;
  return true;
};

const readConnection = (value: unknown): ExtensionCookieConnectionState => {
  if (!isConnection(value)) throw new Error("extension connection is not a record");
  return value;
};

/**
 * Poll the cookie bridge while the consumer is mounted.
 *
 * **Example** (Name the poll interval)
 *
 * ```ts
 * import { useExtensionCookieConnection } from "./use-extension-cookie-connection.strict.js"
 * export const useConnection = useExtensionCookieConnection;
 * void useConnection
 * ```
 *
 * @category hooks
 * @since 0.0.0
 */
export const useExtensionCookieConnection: {
  (
    read: () => Promise<unknown>,
    logError: (message: string, error: unknown) => void,
    onConnectionChange?: () => void,
    writeBound?: (connection: ExtensionCookieConnectionState) => void
  ): ExtensionCookieConnectionState;
  (
    logError: (message: string, error: unknown) => void,
    onConnectionChange?: () => void,
    writeBound?: (connection: ExtensionCookieConnectionState) => void
  ): (read: () => Promise<unknown>) => ExtensionCookieConnectionState;
} = dual(
  (args) => args.length >= 2,
  (
    read: () => Promise<unknown>,
    logError: (message: string, error: unknown) => void,
    onConnectionChange?: () => void,
    writeBound?: (connection: ExtensionCookieConnectionState) => void
  ): ExtensionCookieConnectionState => {
    const [connection, setConnection] = useState<ExtensionCookieConnectionState>({
      connected: false,
      sites: [],
      sources: [],
    });
    const connectionRef = useRef(connection);

    useEffect(() => {
      let active = true;
      let previous: ExtensionCookieConnectionState | undefined;

      const tick = (): void => {
        read().then(
          (value) => {
            const next = readConnection(value);
            if (active === false) return;
            if (!sameExtensionCookieConnection(connectionRef.current, next)) {
              connectionRef.current = next;
              setConnection(next);
              writeBound?.(next);
            }
            if (
              previous !== undefined &&
              (previous.connected !== next.connected ||
                previous.activeSourceId !== next.activeSourceId ||
                previous.browser !== next.browser ||
                sameJson(previous.sites, next.sites) === false)
            ) {
              onConnectionChange?.();
            }
            previous = next;
          },
          (error: unknown) => {
            logError("[Cookies] Failed to read extension connection:", error);
          }
        );
      };

      const tickWhileShown = (): void => {
        if (!document.hidden) tick();
      };

      tick();
      const timer = window.setInterval(tickWhileShown, 2000);
      document.addEventListener("visibilitychange", tickWhileShown);
      return () => {
        active = false;
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", tickWhileShown);
      };
    }, [logError, onConnectionChange, read, writeBound]);

    return connection;
  }
);
