export class ApiRequestError extends Error {
  readonly status: number
  readonly code: string

  constructor(message: string, status: number, code = "internal") {
    super(message)
    this.name = "ApiRequestError"
    this.status = status
    this.code = code
  }
}

const CSRF_COOKIE = "khanect_csrf"

export function readCsrfToken(
  cookieSource = typeof document === "undefined" ? "" : document.cookie
): string | null {
  const parts = cookieSource.split(";")
  for (const part of parts) {
    const trimmed = part.trim()
    if (trimmed.startsWith(`${CSRF_COOKIE}=`)) {
      return decodeURIComponent(trimmed.slice(CSRF_COOKIE.length + 1))
    }
  }
  return null
}

type ErrorEnvelope = {
  error?: {
    code?: string
    message?: string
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

function unavailableError(status: number): ApiRequestError {
  return new ApiRequestError(
    "Service unavailable. Check connection and retry.",
    status,
    "service_unavailable"
  )
}

function errorFromBody(body: unknown, status: number): ApiRequestError {
  if (status >= 500) {
    return unavailableError(status)
  }
  if (body && typeof body === "object" && "error" in body) {
    const envelope = body as ErrorEnvelope
    const code = envelope.error?.code ?? "internal"
    const message = envelope.error?.message ?? `Request failed (${status})`
    return new ApiRequestError(message, status, code)
  }
  if (typeof body === "string" && body.trim()) {
    return new ApiRequestError("API response was not JSON", status)
  }
  return new ApiRequestError(`Request failed (${status})`, status)
}

export type RequestOptions = {
  body?: unknown
  skipCsrf?: boolean
  headers?: Record<string, string>
}

export async function apiRequest<T>(
  method: string,
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...options.headers,
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json"
  }
  const mutating = method !== "GET" && method !== "HEAD"
  if (mutating && !options.skipCsrf) {
    const token = readCsrfToken()
    if (token) {
      headers["X-CSRF-Token"] = token
    }
  }

  let response: Response
  try {
    response = await fetch(path, {
      method,
      credentials: "include",
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch {
    throw unavailableError(0)
  }

  if (response.status === 204) {
    return undefined as T
  }

  const body = await readBody(response)
  if (!response.ok) {
    throw errorFromBody(body, response.status)
  }
  if (body === null) {
    throw new ApiRequestError("Empty API response", response.status)
  }
  return body as T
}

export async function apiText(
  method: string,
  path: string,
  options: RequestOptions = {}
): Promise<string> {
  const headers: Record<string, string> = {
    Accept: "text/csv, application/json",
    ...options.headers,
  }
  const mutating = method !== "GET" && method !== "HEAD"
  if (mutating && !options.skipCsrf) {
    const token = readCsrfToken()
    if (token) {
      headers["X-CSRF-Token"] = token
    }
  }
  let response: Response
  try {
    response = await fetch(path, {
      method,
      credentials: "include",
      headers,
    })
  } catch {
    throw unavailableError(0)
  }
  const text = await response.text()
  if (!response.ok) {
    try {
      throw errorFromBody(JSON.parse(text) as unknown, response.status)
    } catch (error) {
      if (error instanceof ApiRequestError) {
        throw error
      }
      throw new ApiRequestError(
        `Request failed (${response.status})`,
        response.status
      )
    }
  }
  return text
}
