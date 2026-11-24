import * as Arr from "effect/Array";
import { dual } from "effect/Function";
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

const sameUnknown = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true;
  if (Arr.isArray(left) && Arr.isArray(right)) {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      const leftItem = left[index];
      const rightItem = right[index];
      if (sameUnknown(leftItem, rightItem) === false) return false;
    }
    return true;
  }
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
  const leftKeys: string[] = [];
  const rightKeys: string[] = [];
  for (const key in left) leftKeys.push(key);
  for (const key in right) rightKeys.push(key);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (sameUnknown(Reflect.get(left, key), Reflect.get(right, key)) === false) return false;
  }
  return true;
};

const sameExtensionCookieConnection = (
  current: ExtensionCookieConnectionState,
  next: ExtensionCookieConnectionState
): boolean =>
  current.connected === next.connected &&
  current.browser === next.browser &&
  current.activeSourceId === next.activeSourceId &&
  current.lastSeenAt === next.lastSeenAt &&
  sameUnknown(current.sites, next.sites) &&
  sameUnknown(current.sources, next.sources);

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
                sameUnknown(previous.sites, next.sites) === false)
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

      void tick();
      const timer = window.setInterval(() => void tick(), 2000);
      return () => {
        active = false;
        window.clearInterval(timer);
      };
    }, [logError, onConnectionChange, read, writeBound]);

    return connection;
  }
);
