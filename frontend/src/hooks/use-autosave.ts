import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { BusinessScopeChangedError } from "@/lib/business-scope"
import {
  DraftSaveCoordinator,
  type DraftSaveRequest,
  type DraftSaveState,
  type DraftSaveStatus,
} from "@/lib/draft-save"
import { sessionRuntime } from "@/lib/session-runtime"

/** Coordinator status plus `incomplete` while the draft cannot be saved yet. */
export type AutosaveStatus = DraftSaveStatus | "incomplete"

const CLOSED_ERROR_MESSAGE = "This draft editor is closed."
const INITIAL_STATE: DraftSaveState = {
  status: "saved",
  error: null,
  retryRepeats: false,
}

/**
 * Bridges one mounted editor to a `DraftSaveCoordinator` whose lifetime
 * follows React effects (so StrictMode remounts get a fresh coordinator).
 */
class AutosaveSession<T> {
  private coordinator: DraftSaveCoordinator<T> | null = null
  private detach: (() => void) | null = null
  private listeners = new Set<() => void>()
  private state: DraftSaveState = INITIAL_STATE

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  getSnapshot = () => this.state

  private emit(state: DraftSaveState) {
    this.state = state
    this.listeners.forEach((listener) => listener())
  }

  start(options: ConstructorParameters<typeof DraftSaveCoordinator<T>>[0]) {
    this.stop()
    const coordinator = new DraftSaveCoordinator<T>(options)
    this.coordinator = coordinator
    this.detach = coordinator.subscribe(() =>
      this.emit(coordinator.getSnapshot())
    )
    this.emit(coordinator.getSnapshot())
    return () => {
      if (this.coordinator === coordinator) this.stop()
      else coordinator.dispose()
    }
  }

  stop() {
    this.detach?.()
    this.detach = null
    this.coordinator?.dispose()
    this.coordinator = null
  }

  update(value: T) {
    this.coordinator?.update(value)
  }

  flush(): Promise<number> {
    return this.coordinator
      ? this.coordinator.flush()
      : Promise.reject(new Error(CLOSED_ERROR_MESSAGE))
  }

  rebase(serverValue: T, version: number) {
    if (!this.coordinator) throw new Error(CLOSED_ERROR_MESSAGE)
    this.coordinator.rebase(serverValue, version)
  }
}

export type UseAutosaveOptions<T> = {
  /** Current editor value; serializable to JSON. */
  value: T
  /** Last server-saved value the editor started from. */
  savedValue: T
  /** Server version of `savedValue`, sent as the expected version. */
  savedVersion: number
  /** Persists one attempt; a 409 becomes `conflict`, other errors `failed`. */
  save: (request: DraftSaveRequest<T>) => Promise<{ version: number }>
  /** False while the draft is incomplete: nothing is saved. Default true. */
  enabled?: boolean
  /** Debounce before saving an edit, in milliseconds. Default 500. */
  delayMs?: number
  /** Changing it (for example a new draft id) starts a fresh coordinator. */
  draftKey?: string
}

export type AutosaveResult<T> = {
  status: AutosaveStatus
  error: unknown
  /**
   * After a failure, true when Retry resends the identical change (its
   * outcome was uncertain); false when the server refused it, so Retry sends
   * the current edits.
   */
  retryRepeats: boolean
  /** True while `enabled` is false; the indicator shows Draft incomplete. */
  incomplete: boolean
  /** Saves any pending edit now and resolves with the authoritative version. */
  flush: () => Promise<number>
  /** After an explicit conflict review, keep local edits on the server version. */
  rebase: (serverValue: T, version: number) => void
}

/**
 * Debounced server autosave for a draft editor, built on the existing
 * `DraftSaveCoordinator` (expected version, one idempotency key per attempt,
 * identical retry after an ambiguous failure, explicit conflict rebase).
 *
 * The editor is fenced to the business session it mounted in: after a
 * business or session switch it stops saving and reports `failed`.
 */
export function useAutosave<T>({
  value,
  savedValue,
  savedVersion,
  save,
  enabled = true,
  delayMs,
  draftKey = "draft",
}: UseAutosaveOptions<T>): AutosaveResult<T> {
  const [session] = useState(() => new AutosaveSession<T>())
  const state = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot
  )
  const { epoch } = useSyncExternalStore(
    sessionRuntime.subscribe,
    sessionRuntime.getSnapshot,
    sessionRuntime.getSnapshot
  )
  const [mountEpoch] = useState(epoch)
  const retired = epoch !== mountEpoch

  const latest = useRef({ value, savedValue, savedVersion, save, enabled })
  useEffect(() => {
    latest.current = { value, savedValue, savedVersion, save, enabled }
  })

  useEffect(() => {
    if (retired) return
    const capture = sessionRuntime.capture(true, mountEpoch)
    const stop = session.start({
      initialValue: latest.current.savedValue,
      initialVersion: latest.current.savedVersion,
      save: (request) => latest.current.save(request),
      delayMs,
      assertCurrent: capture.assertCurrent,
    })
    if (latest.current.enabled) session.update(latest.current.value)
    return stop
  }, [session, draftKey, delayMs, retired, mountEpoch])

  const serialized = JSON.stringify(value)
  useEffect(() => {
    if (enabled && !retired) session.update(latest.current.value)
  }, [session, serialized, enabled, retired])

  const retiredError = useMemo(
    () => (retired ? new BusinessScopeChangedError() : null),
    [retired]
  )

  return {
    status: retired
      ? "failed"
      : !enabled && state.status !== "saving"
        ? "incomplete"
        : state.status,
    error: retiredError ?? state.error,
    retryRepeats: !retiredError && state.retryRepeats,
    incomplete: !enabled,
    flush: () =>
      retiredError ? Promise.reject(retiredError) : session.flush(),
    rebase: (serverValue, version) => session.rebase(serverValue, version),
  }
}

/** Recovery text for a failed autosave, matching what Retry will send. */
export function autosaveRecovery(retryRepeats: boolean): string {
  return retryRepeats
    ? "Your edits are kept. Retry sends the same change again, so it cannot be saved twice."
    : "Your edits are kept. Correct what the message describes; Retry then saves your current edits."
}
