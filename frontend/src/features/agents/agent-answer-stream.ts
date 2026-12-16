import { BusinessScopeChangedError } from "@/lib/business-scope"
import { ApiRequestError, apiStream } from "@/lib/http"
import { isRecord } from "@/lib/utils"

import type {
  AgentChatSummary,
  AgentMessage,
  AgentQuestionsLow,
} from "./agents-access"
import { agentAnswerPath } from "./agents-api"

/** What the server says while it writes an answer (`docs/specs/ai.md`). */
export type AgentAnswerEvent =
  /** Connected: everything so far follows, so what was read before is void. */
  | { type: "ready" }
  | { type: "lookup"; id: string; name: string; running: boolean }
  /** Words to add at the end. */
  | { type: "text"; text: string }
  | {
      type: "done"
      message: AgentMessage
      chat?: AgentChatSummary
      low?: AgentQuestionsLow | null
    }
  | { type: "failed"; code: string }

/** One event, or null for one this app does not know or cannot read. */
function parseEvent(name: string, data: string): AgentAnswerEvent | null {
  if (name === "ready") return { type: "ready" }
  let body: unknown
  try {
    body = JSON.parse(data)
  } catch {
    return null
  }
  if (!isRecord(body)) return null
  switch (name) {
    case "lookup":
      return typeof body.name === "string"
        ? {
            type: "lookup",
            id:
              typeof body.id === "string" || typeof body.id === "number"
                ? String(body.id)
                : body.name,
            name: body.name,
            running: body.state === "running",
          }
        : null
    case "text":
      return typeof body.text === "string"
        ? { type: "text", text: body.text }
        : null
    case "done":
      return isRecord(body.message)
        ? ({ ...body, type: "done" } as AgentAnswerEvent)
        : null
    case "failed":
      return {
        type: "failed",
        code: typeof body.code === "string" ? body.code : "",
      }
    default:
      return null
  }
}

/** Reads events until the stream ends; `onBytes` hears keep-alives too. */
export async function readAnswerEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: AgentAnswerEvent) => void,
  onBytes?: () => void
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ""
  let name = ""
  let data: string[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    onBytes?.()
    const lines = (rest + decoder.decode(value, { stream: true })).split("\n")
    rest = lines.pop() ?? ""
    for (const raw of lines) {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
      if (line === "") {
        const event = name ? parseEvent(name, data.join("\n")) : null
        name = ""
        data = []
        if (event) onEvent(event)
      } else if (line.startsWith("event:")) name = line.slice(6).trim()
      else if (line.startsWith("data:"))
        data.push(line.slice(5).replace(/^ /, ""))
    }
  }
}

/** The wait before connecting again, doubling up to the last. */
const FIRST_RETRY_MS = 1_000
const LAST_RETRY_MS = 8_000
/** How many times a dropped stream is opened again before giving up. */
const MAX_RETRIES = 4
/** The server speaks every 15 seconds, so a longer silence is a dead line. */
const SILENCE_MS = 40_000

export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
  })
}

/** Reads one connection until it ends, drops or falls silent. */
async function readOnce(
  path: string,
  signal: AbortSignal,
  onEvent: (event: AgentAnswerEvent) => void
) {
  const line = new AbortController()
  const hangUp = () => line.abort()
  signal.addEventListener("abort", hangUp, { once: true })
  let silence = setTimeout(hangUp, SILENCE_MS)
  try {
    await readAnswerEvents(
      await apiStream(path, { signal: line.signal }),
      onEvent,
      () => {
        clearTimeout(silence)
        silence = setTimeout(hangUp, SILENCE_MS)
      }
    )
  } finally {
    clearTimeout(silence)
    signal.removeEventListener("abort", hangUp)
    // Whatever is left of a finished answer's connection goes too.
    line.abort()
  }
}

/**
 * Follows one answer until it is done or failed, and connects again when the
 * line drops. `lost` means it could not be followed: read the chat instead.
 * Nothing is reported once `signal` has aborted.
 */
export async function followAnswer(
  chatId: string,
  questionId: string,
  signal: AbortSignal,
  onEvent: (event: AgentAnswerEvent) => void
): Promise<"ended" | "lost" | "stopped"> {
  const path = agentAnswerPath(chatId, questionId)
  let ended = false
  let wait = FIRST_RETRY_MS
  for (let retries = 0; ; retries += 1) {
    try {
      await readOnce(path, signal, (event) => {
        if (signal.aborted || ended) return
        ended = event.type === "done" || event.type === "failed"
        onEvent(event)
      })
    } catch (error) {
      if (error instanceof BusinessScopeChangedError) return "stopped"
      if (
        !ended &&
        !signal.aborted &&
        error instanceof ApiRequestError &&
        [401, 403, 404, 409].includes(error.status)
      )
        return "lost"
    }
    if (signal.aborted) return "stopped"
    if (ended) return "ended"
    if (retries >= MAX_RETRIES) return "lost"
    await pause(wait, signal)
    if (signal.aborted) return "stopped"
    wait = Math.min(wait * 2, LAST_RETRY_MS)
  }
}
