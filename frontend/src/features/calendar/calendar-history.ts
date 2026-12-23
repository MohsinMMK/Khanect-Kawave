/**
 * Undo and redo for the shop calendar. kloq keeps its own history only when
 * it owns the events; here the server does, so an undo is a new change saved
 * like any other. No React here; `useCalendarSync` wraps it.
 *
 * - An undo puts back only the fields its change touched. If one of them has
 *   been changed again since (by someone else), it is refused, so undo never
 *   overwrites a colleague's work.
 * - The API keeps a removed event's id, so bringing one back uses a new id,
 *   and the rest of the history follows it.
 */
import type { CalEvent, CalEventPatch, KloqChange } from "@/components/kloq"

import type { CalendarEventInput } from "./calendar-api"
import { calEventToInput, serverEventToCalEvent } from "./calendar-mapping"

/** As many steps back as kloq's own history keeps. */
const LIMIT = 100
/** Keystrokes in one text field closer together than this are one step. */
const TYPING_WINDOW_MS = 1000
const TEXT_FIELDS: ReadonlySet<string> = new Set([
  "title",
  "description",
  "location",
  "meetingUrl",
])

/** One event on each side of a change; null where it did not exist. */
type Side = {
  before: CalendarEventInput | null
  after: CalendarEventInput | null
}

type Entry = {
  sides: Map<string, Side>
  /** Set while a run of typing can still join this step. */
  typing: { id: string; fields: string; at: number } | null
}

export type CalendarHistoryOptions = {
  /** Saves a change; rejects when it could not be saved. */
  commit: (change: KloqChange) => Promise<void>
  /** The event as it stands now, with unsaved changes; undefined when gone. */
  current: (id: string) => CalEvent | undefined
  newEventId: () => string
  /** An undo or redo was refused because the event has changed since. */
  onConflict: () => void
  now?: () => number
}

/**
 * An event as its saved fields, so equal events compare equal. The API trims
 * the text fields; the title is trimmed by the mapping already.
 */
function stateOf(event: CalEvent): CalendarEventInput {
  const input = calEventToInput(event, "")
  return {
    ...input,
    description: input.description?.trim() || null,
    location: input.location?.trim() || null,
    meeting_url: input.meeting_url?.trim() || null,
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

function changedFields(
  a: CalendarEventInput,
  b: CalendarEventInput
): (keyof CalendarEventInput)[] {
  return (Object.keys(a) as (keyof CalendarEventInput)[]).filter(
    (key) => !sameValue(a[key], b[key])
  )
}

function collectSides(change: KloqChange, sides: Map<string, Side>): void {
  const note = (
    id: string,
    before: CalEvent | null,
    after: CalEvent | null
  ): void => {
    sides.set(id, {
      // Two edits to one event in a batch keep the first "before".
      before: sides.has(id)
        ? (sides.get(id)?.before ?? null)
        : before && stateOf(before),
      after: after && stateOf(after),
    })
  }
  switch (change.type) {
    case "add":
      return note(change.event.id, null, change.event)
    case "remove":
      return note(change.event.id, change.event, null)
    case "update":
      return note(change.id, change.prev, {
        ...change.prev,
        ...change.patch,
      } as CalEvent)
    case "batch":
      return change.changes.forEach((single) => collectSides(single, sides))
    case "reset":
      return
  }
}

function typingOf(change: KloqChange, at: number): Entry["typing"] {
  if (change.type !== "update") return null
  const fields = Object.keys(change.patch)
  if (fields.length === 0 || !fields.every((field) => TEXT_FIELDS.has(field)))
    return null
  return { id: change.id, fields: fields.sort().join(), at }
}

export class CalendarHistory {
  private readonly options: CalendarHistoryOptions
  private past: Entry[] = []
  private future: Entry[] = []

  constructor(options: CalendarHistoryOptions) {
    this.options = options
  }

  /** kloq's `onCommit`: saves the change and remembers how to take it back. */
  commit = (change: KloqChange): Promise<void> => {
    const saving = this.options.commit(change)
    const entry = this.remember(change)
    // A change that was not saved has nothing to undo.
    if (entry) saving.catch(() => this.forget(entry))
    return saving
  }

  undo = (): void => this.step(this.past, this.future, "before")

  redo = (): void => this.step(this.future, this.past, "after")

  private remember(change: KloqChange): Entry | null {
    const sides = new Map<string, Side>()
    collectSides(change, sides)
    // Nothing that is saved changed, such as a space at the end of a word.
    if ([...sides.values()].every((side) => sameValue(side.before, side.after)))
      return null
    this.future = []
    const typing = typingOf(change, (this.options.now ?? Date.now)())
    const last = this.past.at(-1)
    // Typing goes on in the same step only from where it stopped: a change by
    // someone else in between starts a new one, so undo never takes it back.
    const continues = [...sides].every(([id, side]) =>
      sameValue(last?.sides.get(id)?.after, side.before)
    )
    if (
      typing &&
      continues &&
      last?.typing?.id === typing.id &&
      last.typing.fields === typing.fields &&
      typing.at - last.typing.at <= TYPING_WINDOW_MS
    ) {
      for (const [id, side] of sides)
        last.sides.set(id, {
          before: last.sides.get(id)?.before ?? side.before,
          after: side.after,
        })
      last.typing = typing
      return last
    }
    const entry: Entry = { sides, typing }
    this.past.push(entry)
    if (this.past.length > LIMIT) this.past.shift()
    return entry
  }

  private forget(entry: Entry): void {
    this.past = this.past.filter((kept) => kept !== entry)
    this.future = this.future.filter((kept) => kept !== entry)
  }

  private step(from: Entry[], to: Entry[], side: "before" | "after"): void {
    const entry = from.pop()
    if (!entry) return
    entry.typing = null
    const changes = this.plan(entry, side)
    if (changes === null) {
      this.options.onConflict()
      return
    }
    // Typed and taken back within one step: go on to the next.
    if (changes.length === 0) return this.step(from, to, side)
    to.push(entry)
    const change: KloqChange =
      changes.length === 1 && changes[0]
        ? changes[0]
        : { type: "batch", changes }
    this.options.commit(change).catch(() => this.forget(entry))
  }

  /** The changes that bring every event to `side`, or null when refused. */
  private plan(entry: Entry, side: "before" | "after"): KloqChange[] | null {
    const other = side === "before" ? "after" : "before"
    const changes: KloqChange[] = []
    const renamed: [string, string][] = []
    for (const [id, states] of entry.sides) {
      const target = states[side]
      const expected = states[other]
      if (!expected) {
        if (!target) continue
        const newId = this.options.newEventId()
        renamed.push([id, newId])
        changes.push({
          type: "add",
          event: serverEventToCalEvent({ ...target, id: newId }),
        })
        continue
      }
      const event = this.options.current(id)
      if (!event) return null
      const now = stateOf(event)
      if (!target) {
        if (changedFields(now, expected).length > 0) return null
        changes.push({ type: "remove", event })
        continue
      }
      const fields = changedFields(expected, target)
      if (fields.length === 0) continue
      if (fields.some((field) => !sameValue(now[field], expected[field])))
        return null
      const next = { ...now, id }
      for (const field of fields)
        Object.assign(next, { [field]: target[field] })
      // `prev` keeps the saved fields only, so a cleared one does not linger.
      changes.push({
        type: "update",
        id,
        patch: serverEventToCalEvent(next) as CalEventPatch,
        prev: { id, title: "", start: event.start, end: event.end } as CalEvent,
      })
    }
    for (const [oldId, newId] of renamed) this.rename(entry, oldId, newId)
    return changes
  }

  private rename(entry: Entry, oldId: string, newId: string): void {
    for (const each of [entry, ...this.past, ...this.future]) {
      const side = each.sides.get(oldId)
      if (!side) continue
      each.sides.delete(oldId)
      each.sides.set(newId, side)
    }
  }
}
