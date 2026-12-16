import { BusinessScopeChangedError } from "./business-scope"
import {
  CHANGED_ELSEWHERE_MESSAGE,
  GENERIC_FAILURE_MESSAGE,
} from "./plain-messages"
import { isConsoleAddress } from "./public-routes"
import { isBusinessRequest, sessionRuntime } from "./session-runtime"

export class ApiRequestError extends Error {
  readonly status: number
  readonly code: string
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly currentVersion: number | null
  readonly requestId: string | null
  /** The answer's own facts, such as when an AI limit starts again. */
  readonly details: Readonly<Record<string, unknown>>

  constructor(
    message: string,
    status: number,
    code = "internal",
    details: {
      fieldErrors?: Readonly<Record<string, string>>
      currentVersion?: number | null
      requestId?: string | null
      details?: Readonly<Record<string, unknown>>
    } = {}
  ) {
    super(message)
    this.name = "ApiRequestError"
    this.status = status
    this.code = code
    this.fieldErrors = details.fieldErrors ?? {}
    this.currentVersion = details.currentVersion ?? null
    this.requestId = details.requestId ?? null
    this.details = details.details ?? {}
  }
}

/** The record asked for does not exist (or is not this business's). */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}

/** Refusals whose message is the server's own reason for the person. */
const REFUSAL_STATUSES: ReadonlySet<number> = new Set([400, 403, 409, 422])
/**
 * Refusal codes whose message is generic, so the screen's recovery says
 * more. `internal` is also what an answer without the error envelope gets;
 * `business_switch_not_confirmed` is the shop switch's own unconfirmed
 * answer (`lib/auth.tsx`).
 */
const GENERIC_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "internal",
  "version_conflict",
  "business_switch_not_confirmed",
])

/**
 * The server's reason when it refused a request by a business rule, for
 * example a cancelled invoice, a paused shop or a phone already in stock.
 * Null for network, timeout, 5xx, 404 and version conflicts, where the
 * screen's own recovery text explains better.
 */
export function serverRefusalReason(error: unknown): string | null {
  if (
    !(error instanceof ApiRequestError) ||
    !REFUSAL_STATUSES.has(error.status) ||
    GENERIC_REFUSAL_CODES.has(error.code)
  )
    return null
  const reason = error.message.trim()
  return reason ? reason : null
}

/**
 * Every AI stop (`docs/specs/ai.md`, Stops) has a code of this shape. Nothing
 * was saved or counted, whatever its status, 429 and 503 included.
 */
const isAiStop = (code: string) => code.startsWith("ai_")

/** Exact application rejection pairs prove an initial command did not commit.
 * Callers must retain any earlier uncertainty even after a definite rejection.
 * Domain additions opt in by status; key mismatches always stay uncertain.
 */
export function isDefiniteRejection(
  error: unknown,
  extraCodes: Readonly<
    Partial<Record<400 | 401 | 403 | 404 | 409, readonly string[]>>
  > = {}
): boolean {
  if (!(error instanceof ApiRequestError)) return false
  if (isAiStop(error.code)) return true
  switch (error.code) {
    case "validation_failed":
    case "credit_reason_required":
      return error.status === 400
    case "unauthenticated":
      return error.status === 401
    // Unfinished account steps (password, access) refuse before anything is written.
    case "forbidden":
    case "csrf_rejected":
    case "password_required":
    case "access_pending":
      return error.status === 403
    case "not_found":
      return error.status === 404
    case "conflict":
    case "period_closed":
    case "version_conflict":
    case "credit_limit_exceeded":
    case "plan_limit_reached":
    case "plan_feature_off":
      return error.status === 409
    case "idempotency_mismatch":
      return false
    default:
      if (
        error.status !== 400 &&
        error.status !== 401 &&
        error.status !== 403 &&
        error.status !== 404 &&
        error.status !== 409
      )
        return false
      return extraCodes[error.status]?.includes(error.code) ?? false
  }
}

const CSRF_COOKIE = "khanect_csrf"
/** The Console's own CSRF cookie, apart from any shop session's. */
const CONSOLE_CSRF_COOKIE = "khanect_console_csrf"

/**
 * The Console API (`/api/console/...`) has its own session and CSRF cookies
 * and knows nothing of shops, so its calls skip the shop session runtime,
 * its business headers and its signed-out handling.
 */
function isConsoleRequest(path: string): boolean {
  return path.startsWith("/api/console/")
}

export function readCsrfToken(
  cookieSource = typeof document === "undefined" ? "" : document.cookie,
  cookie = CSRF_COOKIE
): string | null {
  const parts = cookieSource.split(";")
  for (const part of parts) {
    const trimmed = part.trim()
    if (trimmed.startsWith(`${cookie}=`)) {
      return decodeURIComponent(trimmed.slice(cookie.length + 1))
    }
  }
  return null
}

function csrfTokenFor(path: string): string | null {
  return readCsrfToken(
    undefined,
    isConsoleRequest(path) ? CONSOLE_CSRF_COOKIE : CSRF_COOKIE
  )
}

type ErrorEnvelope = {
  error?: {
    code?: string
    message?: string
    field_errors?: Record<string, unknown>
    current_version?: unknown
    request_id?: unknown
    details?: { current_version?: unknown; fields?: Record<string, unknown> }
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) {
    return null
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/**
 * Plain sentence for a failed request that carried no readable reason. The
 * status code is for developers and is never shown to staff.
 */
function fallbackMessage(status: number): string {
  if (status === 401) return "Please sign in again."
  if (status === 403) return "You do not have permission to do this."
  if (status === 404) return "We couldn’t find that. Reload and try again."
  if (status === 409) return CHANGED_ELSEWHERE_MESSAGE
  if (status === 429) return "The system is busy. Try again in a moment."
  return GENERIC_FAILURE_MESSAGE
}

function unavailableError(status: number): ApiRequestError {
  return new ApiRequestError(
    "Service unavailable. Check connection and retry.",
    status,
    "service_unavailable"
  )
}

/**
 * The backend's retryable 503s (a deadlock or serialization rollback, a full
 * database pool, or a statement stopped for taking too long): the identical
 * request is safe to send again. They keep their own code and plain message,
 * and stay uncertain outcomes for `isDefiniteRejection`, so a retry still
 * reuses the same idempotency key.
 */
const RETRYABLE_UNAVAILABLE_MESSAGES: Record<string, string> = {
  try_again:
    "Another change was saving at the same time. Nothing was saved. Try again.",
  pool_saturated: "The system is busy. Try again in a moment.",
  // The database stopped a slow statement and rolled it back.
  statement_timeout:
    "This took too long to finish. Try again; for a report, choose a shorter date range.",
  // Console maintenance: nothing was written; the same request works after.
  maintenance:
    "Kawave is being updated. You can look at your records, but changes wait until it is done.",
}

function tryAgainError(body: unknown, status: number): ApiRequestError | null {
  if (status !== 503 || !body || typeof body !== "object" || !("error" in body))
    return null
  const error = (body as ErrorEnvelope).error
  const code = error?.code
  if (
    !code ||
    !(isAiStop(code) || Object.hasOwn(RETRYABLE_UNAVAILABLE_MESSAGES, code))
  )
    return null
  return new ApiRequestError(
    typeof error.message === "string" && error.message.trim()
      ? error.message
      : (RETRYABLE_UNAVAILABLE_MESSAGES[code] ?? GENERIC_FAILURE_MESSAGE),
    status,
    code,
    {
      details: error.details,
      requestId: typeof error.request_id === "string" ? error.request_id : null,
    }
  )
}

function errorFromBody(body: unknown, status: number): ApiRequestError {
  if (status >= 500) {
    return tryAgainError(body, status) ?? unavailableError(status)
  }
  if (body && typeof body === "object" && "error" in body) {
    const envelope = body as ErrorEnvelope
    const code = envelope.error?.code ?? "internal"
    const message = envelope.error?.message ?? fallbackMessage(status)
    const details = envelope.error
    const currentVersion =
      details?.details?.current_version ?? details?.current_version
    const fieldErrors = Object.fromEntries(
      // Newer endpoints put per-field codes under `details.fields`.
      Object.entries({
        ...details?.details?.fields,
        ...details?.field_errors,
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string"
      )
    )
    return new ApiRequestError(message, status, code, {
      fieldErrors,
      currentVersion:
        typeof currentVersion === "number" &&
        Number.isSafeInteger(currentVersion) &&
        currentVersion >= 0
          ? currentVersion
          : null,
      requestId:
        typeof details?.request_id === "string" ? details.request_id : null,
      details: details?.details,
    })
  }
  if (typeof body === "string" && body.trim()) {
    return new ApiRequestError(fallbackMessage(status), status)
  }
  return new ApiRequestError(fallbackMessage(status), status)
}

export type RequestOptions = {
  body?: unknown
  skipCsrf?: boolean
  headers?: Record<string, string>
  signal?: AbortSignal
  /** Token-bound public flows send no staff cookies or CSRF token. */
  anonymous?: boolean
  /**
   * An anonymous request whose response may sign this browser in: it still
   * sends no CSRF token, but keeps the session cookies the server sets.
   */
  receivesSession?: boolean
  /** Captures the authorized workspace generation at dispatch. */
  assertCurrent?: () => void
  /**
   * The request may outlive the page (`fetch` keepalive), for a save sent
   * as the tab is hidden or left. Browsers cap such bodies near 64 KB.
   */
  keepalive?: boolean
}

export const SESSION_INVALIDATED_EVENT = "kawave-session-invalidated"
const FIRST_PASSWORD_PATH = "/create-password"
const SHOP_ACCESS_PATH = "/access"
// The first-password page leads the waiting shop on to /access itself.
const SHOP_ACCESS_OPEN_PATHS = new Set([
  SHOP_ACCESS_PATH,
  "/onboarding",
  FIRST_PASSWORD_PATH,
])

/**
 * Where a refusal for an unfinished account step sends the tab, or null to
 * stay. The server refuses a Google-only session everywhere until its first
 * password exists. A new shop stays closed until the product owner lets it
 * in; setup stays open while it waits, and the waiting page sends an
 * unfinished setup back there, so neither page redirects. The Console has
 * its own accounts, so a shop account's unfinished steps never move a
 * Console page.
 */
export function requiredStepPath(
  code: string,
  pathname: string
): string | null {
  if (isConsoleAddress(pathname)) return null
  if (code === "password_required" && pathname !== FIRST_PASSWORD_PATH)
    return FIRST_PASSWORD_PATH
  if (code === "access_pending" && !SHOP_ACCESS_OPEN_PATHS.has(pathname))
    return SHOP_ACCESS_PATH
  return null
}

function notifyInvalidAuthority(
  error: ApiRequestError,
  path: string,
  method: string,
  options: RequestOptions
) {
  // The Console's own pages handle its refusals.
  if (isConsoleRequest(path)) return error
  const required =
    typeof window === "undefined"
      ? null
      : requiredStepPath(error.code, window.location.pathname)
  if (required) {
    window.location.assign(required)
    return error
  }
  if (
    !options.anonymous &&
    (error.code === "business_context_changed" ||
      (isBusinessRequest(path) && method === "GET" && error.status === 401))
  ) {
    sessionRuntime.beginCheck()
    if (typeof window !== "undefined")
      window.dispatchEvent(new Event(SESSION_INVALIDATED_EVENT))
  }
  return error
}

function requestHeaders(
  path: string,
  options: RequestOptions,
  accept: string,
  capture: ReturnType<typeof sessionRuntime.capture> | null
): Record<string, string> {
  const expectedBusiness = Object.entries(options.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "x-kawave-expected-business"
  )?.[1]
  if (
    capture?.businessId &&
    expectedBusiness &&
    expectedBusiness !== capture.businessId
  )
    throw new BusinessScopeChangedError()
  const expectedContext = Object.entries(options.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "x-kawave-business-context"
  )?.[1]
  if (
    capture?.contextKey &&
    expectedContext &&
    expectedContext !== capture.contextKey
  )
    throw new BusinessScopeChangedError()
  return {
    Accept: accept,
    ...options.headers,
    ...(capture?.contextKey &&
    path !== "/api/auth/me" &&
    path !== "/api/auth/login" &&
    path !== "/api/auth/google/start"
      ? { "X-Kawave-Business-Context": capture.contextKey }
      : {}),
    ...(capture?.businessId && isBusinessRequest(path)
      ? { "X-Kawave-Expected-Business": capture.businessId }
      : {}),
  }
}

export async function apiRequest<T>(
  method: string,
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const capture =
    options.anonymous || isConsoleRequest(path)
      ? null
      : sessionRuntime.capture(isBusinessRequest(path))
  const assertCurrent = () => {
    capture?.assertCurrent()
    options.assertCurrent?.()
  }
  assertCurrent()
  const headers = requestHeaders(path, options, "application/json", capture)
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json"
  }
  const mutating = method !== "GET" && method !== "HEAD"
  if (mutating && !options.skipCsrf && !options.anonymous) {
    const token = csrfTokenFor(path)
    if (token) {
      headers["X-CSRF-Token"] = token
    }
  }

  let response: Response
  try {
    response = await fetch(path, {
      method,
      credentials:
        options.anonymous && !options.receivesSession ? "omit" : "include",
      cache: "no-store",
      signal: options.signal,
      ...(options.keepalive ? { keepalive: true } : {}),
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch {
    assertCurrent()
    if (options.signal?.aborted)
      throw new ApiRequestError("Request cancelled.", 0, "request_cancelled")
    throw unavailableError(0)
  }
  const assertResponseCurrent = () => {
    try {
      assertCurrent()
    } catch (error) {
      if (error instanceof BusinessScopeChangedError)
        throw new BusinessScopeChangedError(response.status)
      throw error
    }
  }
  assertResponseCurrent()

  if (response.status === 204) {
    return undefined as T
  }

  const body = await readBody(response)
  assertResponseCurrent()
  if (!response.ok) {
    throw notifyInvalidAuthority(
      errorFromBody(body, response.status),
      path,
      method,
      options
    )
  }
  if (body === null) {
    throw new ApiRequestError(fallbackMessage(response.status), response.status)
  }
  return body as T
}

/** A GET whose answer arrives over time, such as live updates. */
export async function apiStream(
  path: string,
  options: RequestOptions = {}
): Promise<ReadableStream<Uint8Array>> {
  const capture = sessionRuntime.capture(isBusinessRequest(path))
  capture.assertCurrent()
  let response: Response
  try {
    response = await fetch(path, {
      credentials: "include",
      cache: "no-store",
      signal: options.signal,
      headers: requestHeaders(path, options, "text/event-stream", capture),
    })
  } catch {
    capture.assertCurrent()
    throw unavailableError(0)
  }
  capture.assertCurrent()
  if (!response.ok)
    throw notifyInvalidAuthority(
      errorFromBody(await readBody(response), response.status),
      path,
      "GET",
      options
    )
  if (!response.body) throw unavailableError(response.status)
  return response.body
}

export async function apiText(
  method: string,
  path: string,
  options: RequestOptions = {}
): Promise<string> {
  return (await apiTextResponse(method, path, options)).text
}

/** `apiText` plus the response headers, such as a CSV page's next cursor. */
export async function apiTextResponse(
  method: string,
  path: string,
  options: RequestOptions = {}
): Promise<{ text: string; headers: Headers }> {
  const capture =
    options.anonymous || isConsoleRequest(path)
      ? null
      : sessionRuntime.capture(isBusinessRequest(path))
  const assertCurrent = () => {
    capture?.assertCurrent()
    options.assertCurrent?.()
  }
  assertCurrent()
  const headers = requestHeaders(
    path,
    options,
    "text/csv, application/json",
    capture
  )
  const mutating = method !== "GET" && method !== "HEAD"
  if (mutating && !options.skipCsrf && !options.anonymous) {
    const token = csrfTokenFor(path)
    if (token) {
      headers["X-CSRF-Token"] = token
    }
  }
  let response: Response
  try {
    response = await fetch(path, {
      method,
      credentials: options.anonymous ? "omit" : "include",
      cache: "no-store",
      signal: options.signal,
      headers,
    })
  } catch {
    assertCurrent()
    if (options.signal?.aborted)
      throw new ApiRequestError("Request cancelled.", 0, "request_cancelled")
    throw unavailableError(0)
  }
  assertCurrent()
  const text = await response.text()
  assertCurrent()
  if (!response.ok) {
    try {
      throw notifyInvalidAuthority(
        errorFromBody(JSON.parse(text) as unknown, response.status),
        path,
        method,
        options
      )
    } catch (error) {
      if (error instanceof ApiRequestError) {
        throw error
      }
      throw new ApiRequestError(
        fallbackMessage(response.status),
        response.status
      )
    }
  }
  return { text, headers: response.headers }
}

/** What a private file download expects back. */
type FileKind = {
  method: "GET" | "POST"
  contentType: string
  maxBytes: number
  wrongType: string
  unreadable: string
}

const PDF_FILE: FileKind = {
  method: "GET",
  contentType: "application/pdf",
  maxBytes: 10 * 1024 * 1024,
  wrongType: "The file we received is not a PDF. Try again.",
  unreadable: "The PDF could not be read. Try again.",
}

/** The shop's records (`POST /api/shop-data/export`), up to the server's cap. */
const ZIP_FILE: FileKind = {
  method: "POST",
  contentType: "application/zip",
  maxBytes: 256 * 1024 * 1024,
  wrongType: "The file we received is not a ZIP. Try again.",
  unreadable: "The ZIP could not be read. Try again.",
}

/** The Console's Activity log as CSV, at most 10,000 rows. */
const CSV_FILE: FileKind = {
  method: "GET",
  contentType: "text/csv",
  maxBytes: 32 * 1024 * 1024,
  wrongType: "The file we received is not a CSV. Try again.",
  unreadable: "The CSV could not be read. Try again.",
}

/** A JPEG, PNG or WebP picture, such as a photo a look-up offered. */
const IMAGE_FILE: FileKind = {
  method: "GET",
  contentType: "image/",
  maxBytes: 8 * 1024 * 1024,
  wrongType: "The file we received is not a picture. Try again.",
  unreadable: "The picture could not be read. Try again.",
}

/** Private binary fetch retains the same authority fence as JSON and CSV. */
async function apiFile(
  path: string,
  options: RequestOptions,
  kind: FileKind
): Promise<Blob> {
  const capture =
    options.anonymous || isConsoleRequest(path)
      ? null
      : sessionRuntime.capture(isBusinessRequest(path))
  const assertCurrent = () => {
    capture?.assertCurrent()
    options.assertCurrent?.()
  }
  assertCurrent()
  const headers = requestHeaders(path, options, kind.contentType, capture)
  if (kind.method !== "GET" && !options.skipCsrf && !options.anonymous) {
    const token = csrfTokenFor(path)
    if (token) headers["X-CSRF-Token"] = token
  }
  let response: Response
  try {
    response = await fetch(path, {
      method: kind.method,
      credentials: options.anonymous ? "omit" : "include",
      cache: "no-store",
      signal: options.signal,
      headers,
    })
  } catch {
    assertCurrent()
    throw unavailableError(0)
  }
  assertCurrent()
  if (!response.ok) {
    const body = await readBody(response)
    assertCurrent()
    throw notifyInvalidAuthority(
      errorFromBody(body, response.status),
      path,
      kind.method,
      options
    )
  }
  if (!response.headers.get("Content-Type")?.startsWith(kind.contentType))
    throw new ApiRequestError(kind.wrongType, 502, "artifact_integrity")
  const blob = await response.blob()
  assertCurrent()
  if (blob.size <= 0 || blob.size > kind.maxBytes)
    throw new ApiRequestError(kind.unreadable, 502, "artifact_integrity")
  return blob
}

/** A private PDF. */
export function apiBlob(
  path: string,
  options: RequestOptions = {}
): Promise<Blob> {
  return apiFile(path, options, PDF_FILE)
}

/** A private picture to keep, such as a photo a look-up offered. */
export function apiImage(
  path: string,
  options: RequestOptions = {}
): Promise<Blob> {
  return apiFile(path, options, IMAGE_FILE)
}

/** A private CSV file to save, such as the Console's Activity log. */
export function apiCsv(
  path: string,
  options: RequestOptions = {}
): Promise<Blob> {
  return apiFile(path, options, CSV_FILE)
}

/** A private ZIP built by a `POST`, such as the shop's records. */
export function apiZip(
  path: string,
  options: RequestOptions = {}
): Promise<Blob> {
  return apiFile(path, options, ZIP_FILE)
}
