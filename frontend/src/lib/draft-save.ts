import { newIdempotencyKey } from "@/lib/idempotency"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"

export type DraftSaveStatus =
  | "saved"
  | "unsaved"
  | "saving"
  | "failed"
  | "conflict"
export type DraftSaveState = Readonly<{
  status: DraftSaveStatus
  error: unknown
  /**
   * After a failure: true when the next save resends the identical request
   * (an uncertain outcome, so it may have committed); false when a definite
   * rejection released it and the next save sends the current edits.
   */
  retryRepeats: boolean
}>
export type DraftSaveRequest<T> = Readonly<{
  value: T
  expectedVersion: number
  idempotencyKey: string
}>

type SaveOptions<T> = {
  initialValue: T
  initialVersion: number
  save: (request: DraftSaveRequest<T>) => Promise<{ version: number }>
  delayMs?: number
  newKey?: () => string
  assertCurrent?: () => void
}

type Attempt<T> = {
  request: DraftSaveRequest<T>
  serialized: string
  /** An earlier send had an unknown outcome, so it may have committed. */
  uncertain: boolean
}

/**
 * Serializes draft writes; ambiguous retries keep the original key and
 * immutable payload. A definite rejection (validation, permission or other
 * non-conflict refusal) of an attempt that was never uncertain releases it,
 * so the next save sends the corrected content under a new key. A conflict
 * keeps the attempt until an explicit rebase.
 */
export class DraftSaveCoordinator<T> {
  private latest: string
  private saved: string
  private version: number
  private attempt: Attempt<T> | null = null
  private pending: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private listeners = new Set<() => void>()
  private state: DraftSaveState = {
    status: "saved",
    error: null,
    retryRepeats: false,
  }

  private readonly options: SaveOptions<T>

  constructor(options: SaveOptions<T>) {
    this.options = options
    this.latest = JSON.stringify(options.initialValue)
    this.saved = this.latest
    this.version = options.initialVersion
  }

  getSnapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private publish(status: DraftSaveStatus, error: unknown = null) {
    if (this.disposed) return
    this.state = {
      status,
      error,
      retryRepeats: status === "failed" && this.attempt !== null,
    }
    this.listeners.forEach((listener) => listener())
  }

  update(value: T) {
    if (this.disposed) return
    this.latest = JSON.stringify(value)
    this.clearTimer()
    if (this.pending || this.attempt) return
    this.publish(this.latest === this.saved ? "saved" : "unsaved")
    if (this.latest !== this.saved) {
      this.timer = setTimeout(() => {
        this.timer = null
        void this.flush().catch(() => {
          /* Visible state retains failure and edits. */
        })
      }, this.options.delayMs ?? 500)
    }
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private async saveNext() {
    if (this.pending) return this.pending
    if (!this.attempt) {
      const serialized = this.latest
      this.attempt = {
        serialized,
        uncertain: false,
        request: {
          value: JSON.parse(serialized) as T,
          expectedVersion: this.version,
          idempotencyKey: this.options.newKey?.() ?? newIdempotencyKey("draft"),
        },
      }
    }
    const attempt = this.attempt
    this.publish("saving")
    this.pending = Promise.resolve().then(async () => {
      try {
        this.options.assertCurrent?.()
        const result = await this.options.save(attempt.request)
        this.options.assertCurrent?.()
        if (
          !Number.isSafeInteger(result.version) ||
          result.version < this.version
        )
          throw new Error(
            "The draft could not be saved properly. Reload before sending."
          )
        this.version = result.version
        this.saved = attempt.serialized
        this.attempt = null
        this.publish(this.latest === this.saved ? "saved" : "unsaved")
      } catch (error) {
        const conflict =
          error instanceof ApiRequestError && error.status === 409
        if (!conflict) {
          if (isDefiniteRejection(error) && !attempt.uncertain) {
            if (this.attempt === attempt) this.attempt = null
          } else attempt.uncertain = true
        }
        this.publish(conflict ? "conflict" : "failed", error)
        throw error
      } finally {
        this.pending = null
      }
    })
    return this.pending
  }

  /** Issue/approve must await this and use the returned authoritative revision. */
  async flush(): Promise<number> {
    this.clearTimer()
    if (this.disposed) throw new Error("This draft editor is closed.")
    if (this.state.status === "conflict") throw this.state.error
    while (this.pending || this.attempt || this.latest !== this.saved) {
      await this.saveNext()
      if (this.disposed) throw new Error("This draft editor is closed.")
    }
    return this.version
  }

  /** After explicit conflict review, retain local edits against the fetched server version. */
  rebase(serverValue: T, version: number) {
    if (this.pending)
      throw new Error(
        "Wait for the current save to finish, then check what changed."
      )
    this.options.assertCurrent?.()
    this.attempt = null
    this.saved = JSON.stringify(serverValue)
    this.version = version
    this.publish(this.latest === this.saved ? "saved" : "unsaved")
  }

  dispose() {
    this.disposed = true
    this.clearTimer()
    this.listeners.clear()
  }
}
