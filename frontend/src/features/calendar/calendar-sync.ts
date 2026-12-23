/**
 * Saving the shop calendar: kloq's changes go to the API one at a time, in
 * the order staff made them, and show on top of the server's events until
 * the range has reloaded. No React here; `useCalendarSync` wraps it.
 */
import type { CalEvent, KloqChange } from "@/components/kloq"
import { isDefiniteRejection } from "@/lib/http"

import type { CalendarEventInput, CalendarEventView } from "./calendar-api"
import {
  calEventToInput,
  CalendarPlanError,
  planChange,
  type PlannedRequest,
  serverEventToCalEvent,
} from "./calendar-mapping"

/** One saved-or-saving kloq change, shown on top of the server's events. */
export type PendingChange = {
  readonly key: number
  readonly requests: readonly PlannedRequest[]
}

/**
 * The server's events with pending changes applied per id, oldest first:
 * creates and updates replace (or add) the event, removals hide it. A range
 * change therefore shows the new range's events plus any edit still saving.
 */
export function applyPending(
  serverEvents: readonly CalEvent[],
  pending: readonly PendingChange[]
): CalEvent[] {
  if (pending.length === 0) return serverEvents as CalEvent[]
  const latest = new Map<string, CalEvent | null>()
  for (const change of pending)
    for (const request of change.requests)
      latest.set(request.id, request.kind === "remove" ? null : request.event)
  const shown: CalEvent[] = []
  const seen = new Set<string>()
  for (const event of serverEvents) {
    seen.add(event.id)
    if (!latest.has(event.id)) {
      shown.push(event)
      continue
    }
    const local = latest.get(event.id)
    if (local) shown.push(local)
  }
  for (const [id, local] of latest)
    if (local && !seen.has(id)) shown.push(local)
  return shown
}

/** The calendar API calls a save needs (`calendar-api.ts`). */
export type CalendarTransport = {
  create(
    id: string,
    input: CalendarEventInput,
    idempotencyKey: string
  ): Promise<CalendarEventView>
  update(
    id: string,
    input: CalendarEventInput,
    expectedVersion: number
  ): Promise<CalendarEventView>
  remove(id: string, expectedVersion: number): Promise<void>
}

export type CalendarSyncOptions = {
  transport: CalendarTransport
  /** The title a blank event is saved with. */
  untitled: () => string
  newIdempotencyKey: () => string
  /** One failed change; `request` is the one that failed, when it was sent. */
  onFailure: (error: unknown, request: PlannedRequest | undefined) => void
  /** Reloads the calendar from the server (resolves once it has). */
  reload: () => Promise<void>
}

type Job = {
  change: PendingChange
  resolve: () => void
  reject: (error: unknown) => void
}

export class CalendarSync {
  private readonly options: CalendarSyncOptions
  /** The version each staff event was last seen at, for `expected_version`. */
  private readonly versions = new Map<string, number>()
  /** Each staff event as last seen or saved, including ones off this range. */
  private readonly saved = new Map<string, CalendarEventView>()
  private queue: Job[] = []
  private running = false
  /** Bumped by every change, so a reload started earlier never clears a newer one. */
  private generation = 0
  private nextKey = 1
  private pending: readonly PendingChange[] = []
  private readonly listeners = new Set<() => void>()

  constructor(options: CalendarSyncOptions) {
    this.options = options
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Changes saving, queued, or saved but not yet reloaded; oldest first. */
  getPending = (): readonly PendingChange[] => this.pending

  /** Remembers versions from a server payload; an older payload never lowers one. */
  noteServerEvents(events: readonly CalendarEventView[]): void {
    for (const event of events) {
      const known = this.versions.get(event.id) ?? 0
      if (event.version > known) this.versions.set(event.id, event.version)
      if (event.version >= known) this.saved.set(event.id, event)
    }
  }

  /** The event as it stands now, changes still saving included. */
  current = (id: string): CalEvent | undefined => {
    for (const change of [...this.pending].reverse()) {
      const request = change.requests.findLast((entry) => entry.id === id)
      if (request) return request.kind === "remove" ? undefined : request.event
    }
    const saved = this.saved.get(id)
    return saved && serverEventToCalEvent(saved)
  }

  /**
   * kloq's `onCommit`. The returned promise rejects when the change (or one
   * saved before it) fails; kloq then reverts it.
   */
  commit = (change: KloqChange): Promise<void> => {
    this.generation += 1
    let requests: PlannedRequest[]
    try {
      requests = planChange(change)
    } catch (error) {
      this.options.onFailure(error, undefined)
      void this.settle()
      return Promise.reject(error)
    }
    const pendingChange: PendingChange = { key: this.nextKey++, requests }
    this.setPending([...this.pending, pendingChange])
    return new Promise<void>((resolve, reject) => {
      this.queue.push({ change: pendingChange, resolve, reject })
      void this.drain()
    })
  }

  private setPending(next: readonly PendingChange[]): void {
    this.pending = next
    for (const listener of this.listeners) listener()
  }

  /** Sends one request; a create returns the saved event. */
  private async send(
    request: PlannedRequest
  ): Promise<CalendarEventView | undefined> {
    const { transport, untitled, newIdempotencyKey } = this.options
    const remember = (view: CalendarEventView) => {
      this.versions.set(view.id, view.version)
      this.saved.set(view.id, view)
    }
    if (request.kind === "create") {
      const created = await transport.create(
        request.id,
        calEventToInput(request.event, untitled()),
        newIdempotencyKey()
      )
      remember(created)
      return created
    }
    const expectedVersion = this.versions.get(request.id)
    if (expectedVersion === undefined)
      throw new CalendarPlanError(
        "unknown_version",
        `No known version for event ${request.id}`
      )
    if (request.kind === "update") {
      remember(
        await transport.update(
          request.id,
          calEventToInput(request.event, untitled()),
          expectedVersion
        )
      )
      return undefined
    }
    await transport.remove(request.id, expectedVersion)
    this.versions.delete(request.id)
    this.saved.delete(request.id)
    return undefined
  }

  /**
   * Removes the events a failed change had already created, newest first, so
   * a half-saved change does not come back on reload. Only after a request
   * that surely did not save: one that may have saved (a dropped connection)
   * could leave the change whole, and removing its new events would lose
   * them. Best effort: the author may always remove their own event, and a
   * failure here leaves it showing.
   */
  private async removeCreated(
    created: readonly CalendarEventView[]
  ): Promise<void> {
    for (const view of [...created].reverse()) {
      try {
        await this.options.transport.remove(view.id, view.version)
        this.versions.delete(view.id)
        this.saved.delete(view.id)
      } catch {
        // The reload shows whatever stayed.
      }
    }
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      for (let job = this.queue.shift(); job; job = this.queue.shift()) {
        let failed: PlannedRequest | undefined
        const created: CalendarEventView[] = []
        try {
          for (const request of job.change.requests) {
            failed = request
            const view = await this.send(request)
            if (view) created.push(view)
          }
          job.resolve()
        } catch (error) {
          // Later changes were made on top of this one: undo them too,
          // newest first, so the list before this change is what shows.
          const undone = [job, ...this.queue.splice(0)]
          for (const later of [...undone].reverse()) later.reject(error)
          // kloq reacts to each rejection first (it records where the bars
          // were, for its revert animation); the list changes after that.
          const keys = new Set(undone.map((entry) => entry.change.key))
          queueMicrotask(() =>
            this.setPending(
              this.pending.filter((change) => !keys.has(change.key))
            )
          )
          this.options.onFailure(error, failed)
          if (error instanceof CalendarPlanError || isDefiniteRejection(error))
            await this.removeCreated(created)
        }
      }
    } finally {
      this.running = false
    }
    await this.settle()
  }

  /** Reloads, then shows the server's events alone if nothing new is saving. */
  private async settle(): Promise<void> {
    const settling = this.generation
    // A failed reload keeps the last list; the calendar query shows its own error.
    await this.options.reload().catch(() => undefined)
    if (
      settling === this.generation &&
      !this.running &&
      this.queue.length === 0 &&
      this.pending.length > 0
    )
      this.setPending([])
  }
}
