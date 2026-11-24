import {
  cookieDomainsForUrl,
  cookieMatchesUrlScope,
  looksLikeNetscapeCookies,
  matchCookieSites,
  serializeNetscapeCookies,
} from "@vidbee/downloader-core/cookie-setup";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { ExtensionConnection, ExtensionSource } from "../../shared/Downloads.model.js";
import { ExtensionCookies } from "./ExtensionCookies.service.js";
import { MainFailure } from "./MainFailure.errors.js";
import type { NetscapeCookieInput } from "@vidbee/downloader-core/cookie-setup";
import type { DownloadRuntimeSettings } from "@vidbee/downloader-core/Download.model";

/**
 * Session lifetime for one extension installation.
 *
 * **Example** (Read the session lifetime)
 *
 * ```ts
 * import { EXTENSION_COOKIE_SESSION_TTL_MS } from "./ExtensionCookies.layer.js"
 * EXTENSION_COOKIE_SESSION_TTL_MS // => 45000
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const EXTENSION_COOKIE_SESSION_TTL_MS = 45_000;
/**
 * Long-poll idle wait.
 *
 * **Example** (Read the long-poll wait)
 *
 * ```ts
 * import { EXTENSION_COOKIE_WAIT_TIMEOUT_MS } from "./ExtensionCookies.layer.js"
 * EXTENSION_COOKIE_WAIT_TIMEOUT_MS // => 25000
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const EXTENSION_COOKIE_WAIT_TIMEOUT_MS = 25_000;
/**
 * Desktop wait for a cookie post.
 *
 * **Example** (Read the cookie-post wait)
 *
 * ```ts
 * import { EXTENSION_COOKIE_REQUEST_TIMEOUT_MS } from "./ExtensionCookies.layer.js"
 * EXTENSION_COOKIE_REQUEST_TIMEOUT_MS // => 12000
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const EXTENSION_COOKIE_REQUEST_TIMEOUT_MS = 12_000;
const MAX_SESSIONS = 32;
const MAX_SOURCES = 64;
const MAX_COOKIE_ROWS = 4000;
const PREFIX = "/extension/v1";
const CONNECT_PATH = `${PREFIX}/connect`;
const WAIT_PATH = `${PREFIX}/wait`;
const COOKIES_PATH = `${PREFIX}/cookies`;
const BROWSERS = ["chrome", "chromium", "firefox", "edge", "safari", "brave", "opera", "vivaldi", "whale"] as const;

/**
 * Saved extension source preference. Absent optional keys stay absent.
 *
 * @category models
 * @since 0.0.0
 */
export interface ExtensionCookiePreference {
  readonly browser: string;
  readonly id: string;
  readonly lastConnectedAt?: number;
  readonly variant?: "dev" | "store";
}
interface Site {
  readonly expired: boolean;
  readonly id: string;
  readonly label: string;
}
interface Session {
  browser: string;
  lastSeenAt: number;
  origin: string;
  sites: Site[];
  sourceId: string;
  token: string;
}
interface Job {
  readonly domains: ReadonlyArray<string>;
  readonly id: string;
  readonly sessionToken: string;
  readonly url: string;
}
interface Waiter {
  readonly deferred: Deferred.Deferred<WaitEvent>;
  readonly sessionToken: string;
  settled: boolean;
}
type WaitEvent =
  | { readonly sites: ReadonlyArray<Site>; readonly type: "idle" }
  | { readonly domains: ReadonlyArray<string>; readonly id: string; readonly type: "cookies"; readonly url: string };
interface JobWaiter {
  readonly deferred: Deferred.Deferred<ReadonlyArray<NetscapeCookieInput> | null>;
  settled: boolean;
}

/**
 * Collaborators for one cookie bridge. The host never reads a keychain or a browser profile.
 *
 * @category models
 * @since 0.0.0
 */
export interface ExtensionCookieHostDeps {
  readonly connectBody: (origin: string, token: string) => unknown;
  readonly consumeToken: (token: string, origin: string) => boolean;
  readonly devOrigin: string;
  readonly digest: (text: string) => string;
  readonly log: (message: string) => void;
  readonly now: () => number;
  readonly random: (size: number) => Uint8Array;
  readonly readSources: () => ReadonlyArray<ExtensionCookiePreference>;
  readonly storeOrigin: string;
  readonly writeNetscape: (text: string) => string;
  readonly writeSources: (sources: ReadonlyArray<ExtensionCookiePreference>) => void;
}

/**
 * One extension HTTP call after the legacy adapter has read its body.
 *
 * @category models
 * @since 0.0.0
 */
export interface ExtensionHttpRequest {
  readonly authorization: string;
  readonly body: unknown;
  readonly destroyed: boolean;
  readonly method: string;
  readonly origin: string | null;
  readonly pathname: string;
}
/**
 * Status, JSON body and response headers for one extension call.
 *
 * @category models
 * @since 0.0.0
 */
export interface ExtensionHttpResult {
  readonly body: unknown;
  readonly headers: { readonly [key: string]: string };
  readonly status: number;
}

const ConnectPayload = S.Struct({
  browser: S.String,
  clientId: S.optional(S.String),
  sites: S.Unknown.pipe(S.optional),
});
const CookieRow = S.Struct({
  domain: S.String,
  expirationDate: S.optional(S.Finite),
  hostOnly: S.optional(S.Boolean),
  httpOnly: S.optional(S.Boolean),
  name: S.String,
  path: S.optional(S.String),
  secure: S.optional(S.Boolean),
  session: S.optional(S.Boolean),
  value: S.String,
});
const CookiesPayload = S.Struct({
  cookies: S.Array(S.Unknown),
  id: S.String,
});
const clientIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const hex = (bytes: Uint8Array): string =>
  Arr.join(
    Arr.map(Array.from(bytes), (byte) => Str.padStart(2, "0")(byte.toString(16))),
    ""
  );
const sourceIdOf = (digest: (text: string) => string, origin: string, identity: string): string =>
  digest(`${origin}\0${identity}`);
const bearerOf = (authorization: string): string => Str.trim(Str.replace(/^Bearer /i, "")(authorization));
const indexOf = <A>(values: ReadonlyArray<A>, predicate: (value: A, index: number) => boolean): number =>
  Option.getOrElse(Arr.findFirstIndex(values, predicate), () => -1);
const firstOf = <A>(values: ReadonlyArray<A>, predicate: (value: A, index: number) => boolean): A | undefined =>
  Option.getOrUndefined(Arr.findFirst(values, predicate));
const carry = (operation: string, original: unknown): MainFailure =>
  MainFailure.make({
    operation,
    legacyMessage: original instanceof Error ? original.message : String(original),
    original,
  });
const cors = (origin: string): { readonly [key: string]: string } => ({
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-VidBee-Extension",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Origin": origin,
  "Cache-Control": "no-store",
  Vary: "Origin",
});
const json = (
  status: number,
  body: unknown,
  headers: { readonly [key: string]: string } = {}
): ExtensionHttpResult => ({
  body,
  headers: { ...headers, "Cache-Control": "no-store", "Content-Type": "application/json" },
  status,
});
const parseSites = (value: unknown): Site[] => {
  if (!Arr.isArray(value) || value.length > 32) return [];
  const sites: Site[] = [];
  for (const row of value) {
    const decoded = S.decodeUnknownResult(S.Struct({ expired: S.optional(S.Boolean), id: S.String, label: S.String }))(
      row
    );
    if (Result.isFailure(decoded)) continue;
    const site = decoded.success;
    if (site.id.length > 32 || site.label.length > 64) continue;
    sites.push({ expired: site.expired === true, id: site.id, label: site.label });
  }
  return sites;
};
const parseCookie = (value: unknown): NetscapeCookieInput | undefined => {
  const decoded = S.decodeUnknownResult(CookieRow)(value);
  if (Result.isFailure(decoded)) return undefined;
  const row = decoded.success;
  if (row.domain.length > 253 || row.name.length > 256 || row.value.length > 8192) return undefined;
  const cookie: {
    domain: string;
    expirationDate?: number;
    hostOnly?: boolean;
    httpOnly?: boolean;
    name: string;
    path?: string;
    secure?: boolean;
    session?: boolean;
    value: string;
  } = { domain: row.domain, name: row.name, value: row.value };
  if (row.path !== undefined && row.path.length <= 512) cookie.path = row.path;
  if (row.secure !== undefined) cookie.secure = row.secure;
  if (row.httpOnly !== undefined) cookie.httpOnly = row.httpOnly;
  if (row.hostOnly !== undefined) cookie.hostOnly = row.hostOnly;
  if (row.session !== undefined) cookie.session = row.session;
  if (row.expirationDate !== undefined) cookie.expirationDate = row.expirationDate;
  return cookie;
};

/**
 * One cookie-bridge owner. The layer and the legacy HTTP adapter share it.
 *
 * **Example** (Name the host factory)
 *
 * ```ts
 * import { makeExtensionCookieHost } from "./ExtensionCookies.layer.js"
 * makeExtensionCookieHost.name // => "makeExtensionCookieHost"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const makeExtensionCookieHost = (deps: ExtensionCookieHostDeps) => {
  const sessions: Session[] = [];
  const jobs: Job[] = [];
  const waiters: Waiter[] = [];
  const jobWaiters: JobWaiter[] = [];
  const jobTokens: string[] = [];
  let publishedBeforeWaiter = false;
  const legacyVariant = (source: ExtensionCookiePreference): "dev" | "store" | undefined => {
    if (sourceIdOf(deps.digest, deps.storeOrigin, source.browser) === source.id) return "store";
    if (sourceIdOf(deps.digest, deps.devOrigin, source.browser) === source.id) return "dev";
    return undefined;
  };
  const preferences = (): ExtensionCookiePreference[] => [...deps.readSources()];
  const finish = (waiter: Waiter, event: WaitEvent): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (waiter.settled) return Effect.void;
      waiter.settled = true;
      const index = waiters.indexOf(waiter);
      if (index >= 0) waiters.splice(index, 1);
      return Deferred.succeed(waiter.deferred, event).pipe(Effect.asVoid);
    });
  const flushWaiters = Effect.fn("ExtensionCookies.flushWaiters")(function* (sessionToken: string, event: WaitEvent) {
    if (event.type === "cookies") publishedBeforeWaiter = !jobTokens.includes(event.id);
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (waiter?.sessionToken !== sessionToken) continue;
      yield* finish(waiter, event);
    }
  });
  const fulfillJob = Effect.fn("ExtensionCookies.fulfillJob")(function* (
    id: string,
    cookies: ReadonlyArray<NetscapeCookieInput> | null
  ) {
    const jobIndex = indexOf(jobs, (job) => job.id === id);
    if (jobIndex >= 0) jobs.splice(jobIndex, 1);
    const waiterIndex = jobTokens.indexOf(id);
    const waiter = waiterIndex >= 0 ? jobWaiters[waiterIndex] : undefined;
    if (waiter === undefined || waiterIndex < 0) return;
    jobWaiters.splice(waiterIndex, 1);
    jobTokens.splice(waiterIndex, 1);
    if (waiter.settled) return;
    waiter.settled = true;
    yield* Deferred.succeed(waiter.deferred, cookies).pipe(Effect.asVoid);
  });
  const dropSession = Effect.fn("ExtensionCookies.dropSession")(function* (token: string) {
    const index = indexOf(sessions, (session) => session.token === token);
    if (index >= 0) sessions.splice(index, 1);
    yield* flushWaiters(token, { sites: [], type: "idle" });
    for (const job of [...jobs]) if (job.sessionToken === token) yield* fulfillJob(job.id, null);
  });
  const pruneSessions = Effect.fn("ExtensionCookies.pruneSessions")(function* () {
    const cutoff = deps.now() - EXTENSION_COOKIE_SESSION_TTL_MS;
    for (const session of [...sessions]) if (session.lastSeenAt < cutoff) yield* dropSession(session.token);
  });
  const connection = Effect.fn("ExtensionCookies.connection")(function* () {
    yield* pruneSessions();
    const sources = Arr.map(preferences(), (source) => {
      const session = firstOf(sessions, (candidate) => candidate.sourceId === source.id);
      const legacy = legacyVariant(source);
      const variant = source.variant ?? legacy;
      return ExtensionSource.make({
        browser: source.browser,
        connected: session !== undefined,
        id: source.id,
        legacy: legacy !== undefined,
        sites: [...(session?.sites ?? [])],
        ...(variant === undefined ? {} : { variant }),
        ...(source.lastConnectedAt === undefined ? {} : { lastConnectedAt: source.lastConnectedAt }),
        ...(session === undefined ? {} : { lastSeenAt: session.lastSeenAt }),
      });
    });
    const active = firstOf(sources, (source) => source.connected);
    return ExtensionConnection.make({
      connected: active !== undefined,
      sites: [...(active?.sites ?? [])],
      sources,
      ...(active === undefined
        ? {}
        : {
            activeSourceId: active.id,
            browser: active.browser,
            ...(active.lastSeenAt === undefined ? {} : { lastSeenAt: active.lastSeenAt }),
          }),
    });
  });
  const setOrder = Effect.fn("ExtensionCookies.setOrder")(function* (sourceIds: ReadonlyArray<string>) {
    const sources = preferences();
    const duplicate = Arr.some(sourceIds, (id, index) => sourceIds.indexOf(id) !== index);
    if (
      sourceIds.length > MAX_SOURCES ||
      duplicate ||
      Arr.some(sourceIds, (id) => !Arr.some(sources, (source) => source.id === id))
    ) {
      return yield* carry("setOrder", new Error("Invalid extension cookie source order"));
    }
    const ordered = Arr.flatMap(sourceIds, (id) => {
      const source = firstOf(sources, (candidate) => candidate.id === id);
      return source === undefined ? [] : [source];
    });
    deps.writeSources([...ordered, ...Arr.filter(sources, (source) => !sourceIds.includes(source.id))]);
    return yield* connection();
  });
  const remove = Effect.fn("ExtensionCookies.remove")(function* (sourceId: string) {
    yield* pruneSessions();
    const sources = preferences();
    if (!Arr.some(sources, (source) => source.id === sourceId)) {
      return yield* carry("remove", new Error("Invalid extension cookie source"));
    }
    if (Arr.some(sessions, (session) => session.sourceId === sourceId)) {
      return yield* carry("remove", new Error("Cannot remove a connected extension cookie source"));
    }
    deps.writeSources(Arr.filter(sources, (source) => source.id !== sourceId));
    return yield* connection();
  });
  const health = Effect.fn("ExtensionCookies.health")(function* () {
    const current = yield* connection();
    if (!current.connected) return null;
    const fresh = Arr.filter(current.sites, (site) => !site.expired);
    const browser = current.browser === undefined ? {} : { browser: current.browser };
    if (fresh.length > 0) {
      return { ...browser, sites: fresh, source: "extension" as const, status: "ok" as const };
    }
    return {
      ...browser,
      reason: "no-session" as const,
      sites: [...current.sites],
      source: "extension" as const,
      status: "empty" as const,
    };
  });
  const orderedSessions = (): Session[] =>
    Arr.flatMap(preferences(), (source) => {
      const session = firstOf(sessions, (candidate) => candidate.sourceId === source.id);
      return session === undefined ? [] : [session];
    });
  const requestCookies = Effect.fn("ExtensionCookies.waitForCookies")(function* (url: string, session: Session) {
    const domains = cookieDomainsForUrl(url);
    if (domains.length === 0) return null;
    const id = hex(deps.random(16));
    const job: Job = { domains, id, sessionToken: session.token, url };
    jobs.push(job);
    yield* flushWaiters(session.token, { domains, id, type: "cookies", url });
    const deferred = yield* Deferred.make<ReadonlyArray<NetscapeCookieInput> | null>();
    const waiter: JobWaiter = { deferred, settled: false };
    jobWaiters.push(waiter);
    jobTokens.push(id);
    const cookies = yield* Deferred.await(deferred).pipe(
      Effect.timeout(Duration.millis(EXTENSION_COOKIE_REQUEST_TIMEOUT_MS)),
      Effect.catchIf(Cause.isTimeoutError, () =>
        dropSession(session.token).pipe(
          Effect.andThen(Effect.sync(() => deps.log("extension-cookies: cookie request timed out"))),
          Effect.as(null)
        )
      )
    );
    return cookies;
  });
  const applySettings = Effect.fn("ExtensionCookies.applySettings")(function* (
    url: string,
    settings?: DownloadRuntimeSettings
  ) {
    yield* pruneSessions();
    for (const session of orderedSessions()) {
      if (!Arr.some(sessions, (candidate) => candidate.token === session.token)) continue;
      const cookies = yield* requestCookies(url, session);
      if (cookies === null || cookies.length === 0) continue;
      const netscape = serializeNetscapeCookies(cookies);
      if (!looksLikeNetscapeCookies(netscape)) continue;
      const cookiesPath = deps.writeNetscape(netscape);
      deps.log(`extension-cookies: wrote ${cookies.length} cookies from ${session.browser} for download`);
      return {
        ...settings,
        browserForCookies: "none",
        cookieSource: { browser: session.browser, type: "extension" as const },
        cookiesPath,
      };
    }
    return undefined;
  });
  const clear = Effect.fn("ExtensionCookies.clear")(function* () {
    sessions.splice(0, sessions.length);
    jobs.splice(0, jobs.length);
    for (const waiter of waiters.splice(0)) yield* finish(waiter, { sites: [], type: "idle" });
    while (jobTokens.length > 0) {
      const id = jobTokens[0];
      if (id === undefined) break;
      yield* fulfillJob(id, null);
    }
  });
  const admit = Effect.fn("ExtensionCookies.admit")(function* (origin: string, token: string, body: unknown) {
    if (!deps.consumeToken(token, origin)) return json(401, { error: "Invalid start token" }, cors(origin));
    const decoded = S.decodeUnknownResult(ConnectPayload)(body);
    if (Result.isFailure(decoded) || !Arr.some(BROWSERS, (browser) => browser === decoded.success.browser)) {
      return json(400, { error: "Invalid connect payload" }, cors(origin));
    }
    const payload = decoded.success;
    if (payload.clientId !== undefined && !clientIdPattern.test(payload.clientId)) {
      return json(400, { error: "Invalid connect payload" }, cors(origin));
    }
    const id = sourceIdOf(deps.digest, origin, payload.clientId ?? payload.browser);
    const previous = firstOf(sessions, (session) => session.sourceId === id);
    if (previous === undefined && sessions.length >= MAX_SESSIONS) {
      return json(429, { error: "Too many extension sessions" }, cors(origin));
    }
    const sources = preferences();
    const variant = origin === deps.storeOrigin ? "store" : "dev";
    const connectedAt = deps.now();
    const preference: ExtensionCookiePreference = {
      browser: payload.browser,
      id,
      lastConnectedAt: connectedAt,
      variant,
    };
    const existing = firstOf(sources, (source) => source.id === id);
    const legacyId = sourceIdOf(deps.digest, origin, payload.browser);
    const legacyIndex = payload.clientId === undefined ? -1 : indexOf(sources, (source) => source.id === legacyId);
    const legacyConnected = Arr.some(sessions, (session) => session.sourceId === legacyId);
    if (legacyIndex >= 0 && !legacyConnected) {
      const index = existing === undefined ? legacyIndex : Math.min(legacyIndex, sources.indexOf(existing));
      const merged = Arr.filter(sources, (source) => source.id !== legacyId && source.id !== id);
      merged.splice(index, 0, preference);
      deps.writeSources(merged);
    } else if (existing !== undefined) {
      deps.writeSources(Arr.map(sources, (source) => (source.id === id ? { ...source, ...preference } : source)));
    } else {
      const next = [...sources];
      if (next.length >= MAX_SOURCES) {
        const inactive = Option.getOrElse(
          Arr.findLastIndex(next, (source) => !Arr.some(sessions, (session) => session.sourceId === source.id)),
          () => -1
        );
        if (inactive >= 0) next.splice(inactive, 1);
      }
      deps.writeSources([...next, preference]);
    }
    if (previous !== undefined) yield* dropSession(previous.token);
    const sessionToken = hex(deps.random(32));
    sessions.push({
      browser: payload.browser,
      lastSeenAt: connectedAt,
      origin,
      sites: parseSites(payload.sites),
      sourceId: id,
      token: sessionToken,
    });
    deps.log(`extension-cookies: ${origin} connected as ${payload.browser}`);
    return json(200, { expiresInMs: EXTENSION_COOKIE_SESSION_TTL_MS, session: sessionToken }, cors(origin));
  });
  const dispatch = Effect.fn("ExtensionCookies.dispatch")(function* (request: ExtensionHttpRequest) {
    if (request.origin === null) return json(403, { error: "Extension origin required" });
    const origin = request.origin;
    if (request.method === "OPTIONS") return { body: undefined, headers: cors(origin), status: 204 };
    yield* pruneSessions();
    const token = bearerOf(request.authorization);
    if (request.pathname === CONNECT_PATH && request.method === "POST")
      return yield* admit(origin, token, request.body);
    const session = firstOf(sessions, (candidate) => candidate.token === token && candidate.origin === origin);
    if (session === undefined) return json(401, { error: "Extension session expired" }, cors(origin));
    session.lastSeenAt = deps.now();
    if (request.pathname === WAIT_PATH && request.method === "GET") {
      const queued = firstOf(jobs, (job) => job.sessionToken === session.token);
      if (queued !== undefined) {
        return json(200, { domains: queued.domains, id: queued.id, type: "cookies", url: queued.url }, cors(origin));
      }
      const deferred = yield* Deferred.make<WaitEvent>();
      const waiter: Waiter = { deferred, settled: false, sessionToken: session.token };
      waiters.push(waiter);
      const event = yield* Deferred.await(deferred).pipe(
        Effect.timeout(Duration.millis(EXTENSION_COOKIE_WAIT_TIMEOUT_MS)),
        Effect.catchIf(Cause.isTimeoutError, () => Effect.succeed<WaitEvent>({ sites: session.sites, type: "idle" }))
      );
      if (request.destroyed) return { body: undefined, headers: cors(origin), status: 204 };
      return json(200, event, cors(origin));
    }
    if (request.pathname === COOKIES_PATH && request.method === "POST") {
      const decoded = S.decodeUnknownResult(CookiesPayload)(request.body);
      if (
        Result.isFailure(decoded) ||
        !/^[a-f0-9]{32}$/i.test(decoded.success.id) ||
        decoded.success.cookies.length > MAX_COOKIE_ROWS
      ) {
        return json(400, { error: "Invalid cookies payload" }, cors(origin));
      }
      const payload = decoded.success;
      const job = firstOf(jobs, (candidate) => candidate.id === payload.id);
      if (job === undefined || job.sessionToken !== session.token) {
        return json(404, { error: "Unknown cookie request" }, cors(origin));
      }
      const cookies: NetscapeCookieInput[] = [];
      for (const row of payload.cookies) {
        const cookie = parseCookie(row);
        if (cookie !== undefined) cookies.push(cookie);
      }
      if (Arr.some(cookies, (cookie) => !cookieMatchesUrlScope(cookie.domain, job.url))) {
        return json(400, { error: "Cookie domain outside requested scope" }, cors(origin));
      }
      session.sites = matchCookieSites(
        Arr.map(cookies, (cookie) => ({
          domain: cookie.domain,
          expires:
            cookie.session === true || cookie.expirationDate === undefined ? 0 : Math.floor(cookie.expirationDate),
          name: cookie.name,
        })),
        deps.now()
      );
      yield* fulfillJob(payload.id, cookies);
      return json(200, { ok: true }, cors(origin));
    }
    return json(405, { error: "Method not allowed" }, cors(origin));
  });
  const connect = Effect.fn("ExtensionCookies.connect")(function* (input: {
    readonly origin: string;
    readonly token: string;
  }) {
    const result = yield* dispatch({
      authorization: `Bearer ${input.token}`,
      body: deps.connectBody(input.origin, input.token),
      destroyed: false,
      method: "POST",
      origin: input.origin,
      pathname: CONNECT_PATH,
    });
    if (result.status === 200) return;
    const message =
      typeof result.body === "object" && result.body !== null && "error" in result.body
        ? String(result.body.error)
        : "Invalid start token";
    return yield* carry("connect", new Error(message));
  });
  const waitForCookies = Effect.fn("ExtensionCookies.waitForCookies")(function* (url: string) {
    yield* pruneSessions();
    for (const session of orderedSessions()) {
      const cookies = yield* requestCookies(url, session);
      if (cookies === null || cookies.length === 0) continue;
      const netscape = serializeNetscapeCookies(cookies);
      if (!looksLikeNetscapeCookies(netscape)) continue;
      return new TextEncoder().encode(netscape);
    }
    return null;
  });
  const fulfil = Effect.fn("ExtensionCookies.fulfil")(function* (body: Uint8Array) {
    const parsed = yield* S.decodeEffect(S.fromJsonString(S.Unknown))(new TextDecoder().decode(body)).pipe(
      Effect.mapError((error) => carry("fulfil", error))
    );
    const jobId =
      typeof parsed === "object" && parsed !== null && "id" in parsed && typeof parsed.id === "string"
        ? parsed.id
        : undefined;
    const job = jobId === undefined ? undefined : firstOf(jobs, (candidate) => candidate.id === jobId);
    const session =
      job === undefined ? undefined : firstOf(sessions, (candidate) => candidate.token === job.sessionToken);
    const result = yield* dispatch({
      authorization: session === undefined ? "" : `Bearer ${session.token}`,
      body: parsed,
      destroyed: false,
      method: "POST",
      origin: session === undefined ? null : session.origin,
      pathname: COOKIES_PATH,
    });
    if (result.status === 200) return;
    const message =
      typeof result.body === "object" && result.body !== null && "error" in result.body
        ? String(result.body.error)
        : "Invalid cookies payload";
    return yield* carry("fulfil", new Error(message));
  });
  const layer = Layer.succeed(
    ExtensionCookies,
    ExtensionCookies.of({
      applySettings,
      clear: clear(),
      connect,
      connection: connection(),
      fulfil,
      health: health(),
      remove,
      setOrder,
      waitForCookies,
    })
  );
  return { dispatch, dropSession, layer, publishedBeforeWaiter: () => publishedBeforeWaiter };
};

/**
 * Cookie bridge layer. HTTP envelopes stay in the legacy adapter, which calls `dispatch`.
 *
 * **Example** (Build an extension cookie layer)
 *
 * ```ts
 * import { extensionCookiesLayer } from "./ExtensionCookies.layer.js"
 * extensionCookiesLayer.name // => "extensionCookiesLayer"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const extensionCookiesLayer = (deps: ExtensionCookieHostDeps) => makeExtensionCookieHost(deps).layer;
