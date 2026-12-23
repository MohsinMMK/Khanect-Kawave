import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { CalEvent, KloqChange } from "@/components/kloq"
import { ApiRequestError } from "@/lib/http"

import type { CalendarEventInput, CalendarEventView } from "./calendar-api"
import { CalendarHistory } from "./calendar-history"
import { CalendarSync, type CalendarTransport } from "./calendar-sync"

/** The server's rules that matter here: versions, trimmed text, ids used once. */
function fakeServer() {
  const events = new Map<string, CalendarEventView>()
  const usedIds = new Set<string>()
  const view = (id: string, input: CalendarEventInput, version: number) =>
    ({
      ...input,
      description: input.description?.trim() || null,
      id,
      version,
    }) as CalendarEventView
  const existing = (id: string, version: number) => {
    const event = events.get(id)
    if (!event) throw new ApiRequestError("Not found", 404, "not_found")
    if (event.version !== version)
      throw new ApiRequestError("Changed", 409, "version_conflict")
    return event
  }
  const transport: CalendarTransport = {
    async create(id, input) {
      if (usedIds.has(id)) throw new ApiRequestError("Used", 409, "conflict")
      usedIds.add(id)
      events.set(id, view(id, input, 1))
      return view(id, input, 1)
    },
    async update(id, input, version) {
      existing(id, version)
      events.set(id, view(id, input, version + 1))
      return view(id, input, version + 1)
    },
    async remove(id, version) {
      existing(id, version)
      events.delete(id)
    },
  }
  return { events, transport }
}

const NINE = "2026-11-03T09:00:00+03:00"
const TEN = "2026-11-03T10:00:00+03:00"
const ELEVEN = "2026-11-03T11:00:00+03:00"
const COUNT: CalEvent = {
  id: "ev-0001aaaa",
  title: "Stock count",
  start: NINE,
  end: TEN,
}

let server: ReturnType<typeof fakeServer>
let sync: CalendarSync
let history: CalendarHistory
let clock: number
const onFailure = vi.fn()
const onConflict = vi.fn()

beforeEach(() => {
  server = fakeServer()
  clock = 0
  onFailure.mockReset()
  onConflict.mockReset()
  let nextId = 0
  sync = new CalendarSync({
    transport: server.transport,
    untitled: () => "Untitled",
    newIdempotencyKey: () => "key",
    onFailure,
    reload: async () => sync.noteServerEvents([...server.events.values()]),
  })
  history = new CalendarHistory({
    commit: sync.commit,
    current: sync.current,
    newEventId: () => `ev-new0000${++nextId}`,
    onConflict,
    now: () => clock,
  })
})

const settled = () => vi.waitFor(() => expect(sync.getPending()).toEqual([]))
const onServer = () => [...server.events.values()]

function update(patch: Partial<CalEvent>): KloqChange {
  const prev = sync.current(COUNT.id)
  if (!prev) throw new Error("The event is missing.")
  return { type: "update", id: COUNT.id, patch, prev } as KloqChange
}

async function added() {
  await history.commit({ type: "add", event: COUNT })
  await settled()
}

describe("undo and redo", () => {
  it("saves a move back, then forward again", async () => {
    await added()
    await history.commit(update({ start: TEN, end: ELEVEN }))
    history.undo()
    // It shows at once, before the save comes back.
    expect(sync.current(COUNT.id)?.start).toBe(NINE)
    await settled()
    expect(onServer()).toMatchObject([{ start: NINE, end: TEN }])
    history.redo()
    await settled()
    expect(onServer()).toMatchObject([{ start: TEN, end: ELEVEN }])
  })

  it("undoes typing that stopped after a space", async () => {
    await added()
    await history.commit(update({ description: "Bring " }))
    await settled()
    clock += 5000
    await history.commit(update({ description: "Bring list" }))
    await settled()
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ description: "Bring" }])
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ description: null }])
    expect(onConflict).not.toHaveBeenCalled()
  })

  it("keeps a colleague's move that arrived while typing", async () => {
    await added()
    await history.commit(update({ description: "B" }))
    await settled()
    const event = onServer()[0]
    if (!event) throw new Error("The event is missing.")
    const moved = {
      ...event,
      start: "2026-11-03T08:00:00+03:00",
    } as CalendarEventInput
    await server.transport.update(COUNT.id, moved, event.version)
    sync.noteServerEvents(onServer())
    await history.commit(update({ description: "Br" }))
    await settled()
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([
      { description: "B", start: "2026-11-03T08:00:00+03:00" },
    ])
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([
      { description: null, start: "2026-11-03T08:00:00+03:00" },
    ])
  })

  it("skips a step that ended where it began", async () => {
    await added()
    await history.commit(update({ start: TEN, end: ELEVEN }))
    await history.commit(update({ description: "B" }))
    await history.commit(update({ description: "" }))
    await settled()
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ start: NINE, end: TEN }])
  })

  it("clears a field that the change had filled", async () => {
    await added()
    await history.commit(update({ location: "Back room" }))
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ location: null, title: "Stock count" }])
  })

  it("brings a removed event back under a new id the history follows", async () => {
    await added()
    await history.commit(update({ start: TEN, end: ELEVEN }))
    const event = sync.current(COUNT.id)
    if (!event) throw new Error("The event is missing.")
    await history.commit({ type: "remove", event })
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ id: "ev-new00001", start: TEN }])
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ id: "ev-new00001", start: NINE }])
    history.undo()
    await settled()
    expect(onServer()).toEqual([])
    history.redo()
    history.redo()
    history.redo()
    await settled()
    expect(onServer()).toEqual([])
    expect(onFailure).not.toHaveBeenCalled()
  })

  it("takes a whole batch back in one step", async () => {
    await added()
    const tail = { ...COUNT, id: "ev-0002bbbb", start: TEN, end: ELEVEN }
    await history.commit({
      type: "batch",
      changes: [update({ title: "Count A" }), { type: "add", event: tail }],
    })
    expect(onServer()).toHaveLength(2)
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ id: COUNT.id, title: "Stock count" }])
    expect(onServer()).toHaveLength(1)
  })

  it("undoes a run of typing in one step", async () => {
    await added()
    for (const title of ["Stock count A", "Stock count AB"]) {
      clock += 200
      await history.commit(update({ title }))
    }
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ title: "Stock count" }])
  })

  it("keeps what a colleague changed since, and refuses to overwrite it", async () => {
    await added()
    await history.commit(update({ start: TEN, end: ELEVEN }))
    await settled()
    const theirs = (patch: Partial<CalendarEventView>) => {
      const event = onServer()[0]
      if (!event) throw new Error("The event is missing.")
      server.events.set(event.id, {
        ...event,
        ...patch,
        version: event.version + 1,
      })
      sync.noteServerEvents(onServer())
    }
    theirs({ title: "Full count" })
    history.undo()
    await settled()
    expect(onServer()).toMatchObject([{ title: "Full count", start: NINE }])

    history.redo()
    await settled()
    theirs({ start: "2026-11-03T08:00:00+03:00" })
    history.undo()
    expect(onConflict).toHaveBeenCalledOnce()
    expect(sync.getPending()).toEqual([])
    expect(onServer()).toMatchObject([{ start: "2026-11-03T08:00:00+03:00" }])
  })

  it("forgets a change that was never saved, and does nothing when empty", async () => {
    await added()
    server.events.clear()
    await expect(
      history.commit(update({ start: TEN, end: ELEVEN }))
    ).rejects.toBeInstanceOf(ApiRequestError)
    await settled()
    // The add is still there to undo; the failed move is not.
    onFailure.mockReset()
    history.undo()
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce())
    history.undo()
    history.redo()
    expect(sync.getPending()).toEqual([])
    expect(onConflict).not.toHaveBeenCalled()
  })
})
