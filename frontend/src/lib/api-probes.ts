import { ApiRequestError } from "@/lib/http"
import { GENERIC_FAILURE_MESSAGE } from "@/lib/plain-messages"

export type HealthResponse = {
  status: string
  service: string
}

export type ReadyResponse = {
  ready: boolean
  database: "ok" | "missing" | "unreachable"
}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text()
  if (!text) {
    throw new ApiRequestError(GENERIC_FAILURE_MESSAGE, response.status)
  }

  try {
    return JSON.parse(text) as T
  } catch {
    throw new ApiRequestError(GENERIC_FAILURE_MESSAGE, response.status)
  }
}

export async function fetchHealth(): Promise<HealthResponse> {
  const response = await fetch("/api/health")
  const body = await readJson<HealthResponse>(response)
  if (!response.ok) {
    throw new ApiRequestError(
      `Health check failed (${response.status})`,
      response.status
    )
  }
  return body
}

export async function fetchReady(): Promise<ReadyResponse> {
  const response = await fetch("/api/ready")
  const body = await readJson<ReadyResponse>(response)
  if (!response.ok && response.status !== 503) {
    throw new ApiRequestError(
      `Readiness check failed (${response.status})`,
      response.status
    )
  }
  return body
}
