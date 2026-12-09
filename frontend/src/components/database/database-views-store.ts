import { BusinessScopeChangedError } from "@/lib/business-scope"
import {
  fetchViewSets,
  saveViewSet,
  VIEW_ID_MAX_CHARS,
  VIEW_NAME_MAX_CHARS,
  VIEW_SET_MAX_BYTES,
  VIEW_SET_MAX_VIEWS,
  type ViewSetScope,
} from "@/lib/database-views"
import { ApiRequestError } from "@/lib/http"
import { sessionRuntime } from "@/lib/session-runtime"
import { toast } from "@/lib/toast"

import {
  CALC_LABEL,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  makeView,
  type DatabaseCalc,
  type DatabaseLayout,
  type DatabaseRule,
  type DatabaseRuleValue,
  type DatabaseSort,
  type DatabaseView,
} from "./database-model"

/*
 * Where a register's views are kept (DESIGN.md "Database views").
 *
 * Signed in to a shop, a person's views are kept on the server, so they
 * follow the person to any device, and the views the owner shares show
 * for everyone after the person's own. Every set is read once per
 * sign-in (a read that fails is tried again, waiting longer each time); a
 * change saves the whole set for its register a moment later.
 * Each save names the version it replaces: a set changed elsewhere since
 * is refused, the server's copy is read again, and this screen keeps what
 * the person sees, says so, and holds the change until they save it again.
 *
 * A change is never dropped quietly: a save that cannot reach the server
 * is tried again; one that waits when the session or shop changes is kept
 * for that person and shop (in this browser) and sent when they are back;
 * a change made while the views are still being read is made again once
 * they arrive.
 *
 * With no shop session (the Console, a public page), or until the server
 * can be reached, the views are kept in this browser: under `storageKey`
 * with no session, and for a signed-in person under a key of their own and
 * their shop's, so nobody else on the browser sees or carries them over. Once a read that failed succeeds, a change made in the
 * meantime is made again on the server's views, or, for a register the
 * server has no views for, carried over with this browser's copy.
 *
 * Views this browser kept before they moved to the server are carried
 * over once: sent as the person's own, then cleared from the browser.
 */

const LAYOUTS: readonly DatabaseLayout[] = ["table", "list", "board", "gallery"]
const CALCS = new Set<string>(Object.keys(CALC_LABEL))
const SAVE_DELAY_MS = 500
const RETRY_FIRST_MS = 2_000
const RETRY_MAX_MS = 60_000
/**
 * Browsers refuse keepalive requests once their bodies, all in flight
 * together, pass 64 KB; this leaves room for the request's own headers.
 */
const KEEPALIVE_MAX_BYTES = 60 * 1024
/** Saves that wait for a person and shop not signed in now. */
const PARKED_KEY = "kawave.views.unsaved.v1"
const SAVE_TOAST_ID = "database-views-save"

/** The Console is the product owner's, outside any shop. */
export function browserOnly(storageKey: string) {
  return storageKey.startsWith("kawave.console.")
}

/**
 * Whether the views shown are the person's own: `loading` until the
 * server's sets arrive (the page's defaults show meanwhile), `failed` when
 * the read failed or no shop session is open (this browser's copy shows),
 * `ready` once read, and always for a browser-only register (the Console).
 */
export type ViewsStatus = "loading" | "ready" | "failed"

export type ViewsState = {
  views: DatabaseView[]
  activeId: string
  /** The viewer may share views with the shop and change shared ones. */
  canShare: boolean
  status: ViewsStatus
}

type Patch = (state: ViewsState) => ViewsState

type ViewsStore = {
  state: ViewsState
  defaults: readonly DatabaseView[]
  listeners: Set<() => void>
}

/** What the server holds for the signed-in person. */
type Remote = {
  /** The shop and person the sets belong to; null with no shop session. */
  scope: string | null
  status: "loading" | "ready" | "failed"
  personal: Record<string, unknown>
  shared: Record<string, unknown>
  /** Each set's version as last read or saved; null when there is none. */
  versions: Record<ViewSetScope, Map<string, number | null>>
  canShare: boolean
  /** Failed reads in a row, for the wait before the next one. */
  readFailures: number
  /** The next read after a failed one. */
  readTimer: ReturnType<typeof setTimeout> | null
}

const stores = new Map<string, ViewsStore>()
let remote: Remote | null = null
let watching: (() => void) | null = null
type Edits = Map<
  string,
  { defaults: readonly DatabaseView[]; patches: Patch[] }
>
/** Changes made while the views were being read, made again after. */
const loadingEdits: Edits = new Map()
/**
 * Changes made, and kept in this browser, while the read had failed and
 * waits to be tried again; made again on the server's views once it works.
 */
const failedEdits: Edits = new Map()

function sessionScope() {
  const { user, phase } = sessionRuntime.getSnapshot()
  if (!user || phase !== "active") return null
  return `${user.current_business?.business_id ?? "legacy-public"}:${user.id}`
}

function setsOf(server: Remote, scope: ViewSetScope) {
  return scope === "personal" ? server.personal : server.shared
}

/** A saved version, or null for none (0 is what deleting a set answers). */
function versionOf(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null
}

/** One scope's sets as the server sent them: the views and their versions. */
function readSets(value: unknown) {
  const views: Record<string, unknown> = {}
  const versions = new Map<string, number | null>()
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { views, versions }
  for (const [register, entry] of Object.entries(value)) {
    if (register === "__proto__") continue
    if (Array.isArray(entry)) {
      views[register] = entry
      versions.set(register, null)
    } else if (entry && typeof entry === "object") {
      const set = entry as { views?: unknown; version?: unknown }
      views[register] = Array.isArray(set.views) ? set.views : []
      versions.set(register, versionOf(set.version))
    }
  }
  return { views, versions }
}

/** The server's sets for whoever is signed in now, read once. */
function currentRemote(): Remote {
  if (!watching) watching = sessionRuntime.subscribe(sessionChanged)
  // While the session is being checked again, what was read stands: the
  // same person usually comes back.
  if (remote && sessionRuntime.getSnapshot().phase === "checking") return remote
  const scope = sessionScope()
  if (remote && remote.scope === scope) return remote
  const before = remote
  const next: Remote = {
    scope,
    status: scope ? "loading" : "failed",
    personal: {},
    shared: {},
    versions: { personal: new Map(), shared: new Map() },
    canShare: false,
    readFailures: 0,
    readTimer: null,
  }
  remote = next
  failedEdits.clear()
  if (before?.readTimer) clearTimeout(before.readTimer)
  // Changes still waiting belong to who was signed in: kept for them.
  if (before) parkSaves(before)
  if (scope) readRemote(next)
  else loadingEdits.clear()
  return next
}

/**
 * Reads the person's sets. A read that fails leaves the views in this
 * browser and is tried again, waiting longer each time, until it works or
 * someone else signs in.
 */
function readRemote(next: Remote) {
  next.readTimer = null
  fetchViewSets().then(
    (sets) => {
      if (remote !== next) return
      const personal = readSets(sets?.personal)
      const shared = readSets(sets?.shared)
      next.personal = personal.views
      next.shared = shared.views
      next.versions = {
        personal: personal.versions,
        shared: shared.versions,
      }
      next.canShare = sets?.can_share === true
      next.status = "ready"
      next.readFailures = 0
      takeFailedEdits(next)
      unparkSaves(next)
      rebuildStores()
      replayLoadingEdits()
    },
    (error: unknown) => {
      if (remote !== next) return
      const first = next.status === "loading"
      next.status = "failed"
      next.readFailures += 1
      // Signed out, not allowed or not there: reading again would not help.
      const settled =
        error instanceof ApiRequestError &&
        [401, 403, 404].includes(error.status)
      if (!settled)
        next.readTimer = setTimeout(
          () => readRemote(next),
          Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (next.readFailures - 1))
        )
      if (!first) return
      rebuildStores()
      replayLoadingEdits()
    }
  )
}

/**
 * The changes made while the read had failed. A register the server keeps
 * views for has them made again on those views (its browser copy is
 * dropped as it is built); for one it has none for, the browser copy
 * already holds them and is carried over as it is.
 */
function takeFailedEdits(server: Remote) {
  for (const [storageKey, edit] of failedEdits) {
    if (!(storageKey in server.personal)) continue
    const waiting = loadingEdits.get(storageKey)
    loadingEdits.set(storageKey, {
      defaults: edit.defaults,
      patches: [...edit.patches, ...(waiting?.patches ?? [])],
    })
  }
  failedEdits.clear()
}

function sessionChanged() {
  if (remote && currentRemote() !== remote) rebuildStores()
}

function rebuildStores() {
  for (const [storageKey, store] of stores) {
    store.state = build(storageKey, store.defaults)
    store.listeners.forEach((listener) => listener())
  }
}

/** Makes again the changes made while the views were being read. */
function replayLoadingEdits() {
  const edits = [...loadingEdits]
  loadingEdits.clear()
  for (const [storageKey, { defaults, patches }] of edits) {
    const store = viewsStore(storageKey, defaults)
    for (const patch of patches) writeViewsStore(storageKey, store, patch)
  }
}

/* ---- Reading views safely ---------------------------------------------- */

function isText(value: unknown): value is string {
  return typeof value === "string"
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

/** The distinct strings in a list; anything else is left out. */
function texts(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter(isText))] : []
}

/** The entries whose value reads; the rest are left out. */
function entries<T>(
  value: unknown,
  read: (item: unknown) => T | undefined
): Record<string, T> {
  const out: Record<string, T> = {}
  if (!isPlainObject(value)) return out
  for (const [key, item] of Object.entries(value)) {
    if (key === "__proto__") continue
    const parsed = read(item)
    if (parsed !== undefined) out[key] = parsed
  }
  return out
}

/** A view name as the server keeps it: trimmed, at most 60 characters. */
export function clipViewName(name: string) {
  return Array.from(name.trim()).slice(0, VIEW_NAME_MAX_CHARS).join("")
}

function readSort(value: unknown): DatabaseSort | null {
  if (!isPlainObject(value) || !isText(value.column) || !value.column)
    return null
  return value.dir === "asc" || value.dir === "desc"
    ? { column: value.column, dir: value.dir }
    : null
}

/** The most sort keys and filter rules a view keeps. */
export const VIEW_MAX_SORTS = 8
export const VIEW_MAX_RULES = 40

/**
 * A view's sort keys: each readable one, a column once, at most
 * `VIEW_MAX_SORTS`. Empty when the view saved none (older views keep their
 * single `sort`, which `viewSorts` reads as a one-item list).
 */
function readSorts(value: unknown): DatabaseSort[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const sorts: DatabaseSort[] = []
  for (const item of value) {
    const sort = readSort(item)
    if (!sort || seen.has(sort.column)) continue
    seen.add(sort.column)
    sorts.push(sort)
    if (sorts.length >= VIEW_MAX_SORTS) break
  }
  return sorts
}

/** A rule's value: text, a finite figure, a list of texts or none. */
function readRuleValue(value: unknown): DatabaseRuleValue | undefined {
  if (value === null || isText(value)) return value
  if (typeof value === "number")
    return Number.isFinite(value) ? value : undefined
  if (Array.isArray(value)) return texts(value)
  return undefined
}

/**
 * A view's filter rules: each with an id, a column and an operator, ids
 * once, at most `VIEW_MAX_RULES`. Whether the column and operator still
 * exist is the engine's question (a removed property's rule is skipped,
 * not lost).
 */
function readRules(value: unknown): DatabaseRule[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const rules: DatabaseRule[] = []
  for (const item of value) {
    if (!isPlainObject(item)) continue
    const { id, column, op } = item
    if (!isText(id) || !id || seen.has(id)) continue
    if (!isText(column) || !column || !isText(op) || !op) continue
    const rule: DatabaseRule = { id, column, op }
    const ruleValue = readRuleValue(item.value)
    if (ruleValue !== undefined) rule.value = ruleValue
    if (item.or === true) rule.or = true
    seen.add(id)
    rules.push(rule)
    if (rules.length >= VIEW_MAX_RULES) break
  }
  return rules
}

/**
 * One view as read back from the server or this browser, every field
 * checked: a part that does not read is dropped and the rest kept. A view
 * without a usable id is left out.
 */
function readView(item: unknown): DatabaseView | null {
  if (!isPlainObject(item)) return null
  const { id } = item
  if (!isText(id) || !id || Array.from(id).length > VIEW_ID_MAX_CHARS)
    return null
  const layout = LAYOUTS.includes(item.layout as DatabaseLayout)
    ? (item.layout as DatabaseLayout)
    : "table"
  const name = isText(item.name) ? clipViewName(item.name) : ""
  const view = makeView({
    id,
    name: name || "Untitled",
    layout,
    filters: entries(item.filters, (values) => {
      const list = texts(values)
      return list.length ? list : undefined
    }),
    sort: readSort(item.sort),
    group: isText(item.group) ? item.group : null,
    hidden: texts(item.hidden),
    calcs: entries(item.calcs, (calc) =>
      isText(calc) && CALCS.has(calc) ? (calc as DatabaseCalc) : undefined
    ),
    collapsed: texts(item.collapsed),
    widths: entries(item.widths, (width) =>
      typeof width === "number" && Number.isFinite(width)
        ? Math.round(
            Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width))
          )
        : undefined
    ),
    frozen: isText(item.frozen) ? item.frozen : null,
    wrap: texts(item.wrap),
    order: texts(item.order),
    labels: entries(item.labels, (label) =>
      isText(label) ? label : undefined
    ),
    rows: texts(item.rows),
  })
  const shown = texts(item.shown)
  if (shown.length) view.shown = shown
  if (typeof item.subItems === "boolean") view.subItems = item.subItems
  // Several sort keys: the first is the single `sort` older readers use.
  // A list that disagrees with a readable `sort` is stale (saved by code
  // that only knew `sort`): the single sort wins.
  const sorts = readSorts(item.sorts)
  const agrees =
    !view.sort ||
    (sorts[0]?.column === view.sort.column && sorts[0]?.dir === view.sort.dir)
  if (sorts.length && agrees) {
    view.sort = sorts[0]
    if (sorts.length > 1) view.sorts = sorts
  }
  const rules = readRules(item.rules)
  if (rules.length) view.rules = rules
  return view
}

/**
 * The views in something read back, each one checked (`readView`), with
 * repeated ids and anything past the server's limit left out, so a
 * malformed set never breaks a register.
 */
export function parseViews(value: unknown, shared: boolean): DatabaseView[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const views: DatabaseView[] = []
  for (const item of value) {
    const view = readView(item)
    if (!view || seen.has(view.id)) continue
    seen.add(view.id)
    views.push(shared ? { ...view, shared: true } : view)
    if (views.length >= VIEW_SET_MAX_VIEWS) break
  }
  return views
}

/* ---- This browser's copies --------------------------------------------- */

/**
 * Where this browser keeps a register's views for one person and shop, so
 * two people on one browser never see or carry over each other's. The bare
 * `storageKey` is for the Console, for no session, and what was kept before
 * views followed people.
 */
function browserKey(storageKey: string, scope: string | null) {
  return scope && !browserOnly(storageKey)
    ? `${storageKey}@${scope}`
    : storageKey
}

function readBrowserViews(key: string): DatabaseView[] {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? parseViews(JSON.parse(raw), false) : []
  } catch {
    return []
  }
}

function clearBrowserViews(key: string) {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Storage can be unavailable (private window); nothing to clear.
  }
}

/*
 * The open view tab is kept for this browser tab (sessionStorage), so
 * leaving the register for a record's full page and coming back shows the
 * same view. A view that no longer exists falls back to the default view.
 */
function activeKey(storageKey: string) {
  return `${storageKey}.active`
}

function readActiveId(storageKey: string, views: readonly DatabaseView[]) {
  const fallback = views[0]?.id ?? ""
  try {
    const saved = window.sessionStorage.getItem(activeKey(storageKey))
    return saved && views.some((view) => view.id === saved) ? saved : fallback
  } catch {
    return fallback
  }
}

function writeActiveId(storageKey: string, activeId: string) {
  try {
    window.sessionStorage.setItem(activeKey(storageKey), activeId)
  } catch {
    // Storage can be unavailable (private window); the tab still opens.
  }
}

/* ---- Building a register's views --------------------------------------- */

/** Whether this register's views are kept on the server right now. */
function onServer(storageKey: string): Remote | null {
  if (browserOnly(storageKey)) return null
  const current = currentRemote()
  return current.status === "ready" ? current : null
}

/**
 * The person's own views first, the shop's shared ones after. Someone
 * with no views of their own has the page's defaults.
 */
function arrange(
  views: readonly DatabaseView[],
  defaults: readonly DatabaseView[]
): DatabaseView[] {
  const shared = views.filter((view) => view.shared)
  const own = views.filter(
    (view) => !view.shared && !shared.some((other) => other.id === view.id)
  )
  return [...(own.length ? own : defaults), ...shared]
}

function build(
  storageKey: string,
  defaults: readonly DatabaseView[]
): ViewsState {
  const server = onServer(storageKey)
  let views: DatabaseView[]
  let status: ViewsStatus = "ready"
  if (server) {
    let own = parseViews(server.personal[storageKey], false)
    const mine = browserKey(storageKey, server.scope)
    if (storageKey in server.personal) {
      // The server's copy is the person's; an old browser copy is stale.
      clearBrowserViews(mine)
      clearBrowserViews(storageKey)
    } else {
      own = readBrowserViews(mine)
      if (!own.length) {
        // Kept before views followed people: carried over once, by the
        // first person to sign in here, and gone for anyone after.
        own = readBrowserViews(storageKey)
        clearBrowserViews(storageKey)
      }
      // Carried over once: sent as the person's own, then cleared here.
      if (own.length) {
        server.personal[storageKey] = own.map(stored)
        scheduleSave(server, storageKey, "personal", true)
      }
    }
    views = arrange(
      [...own, ...parseViews(server.shared[storageKey], true)],
      defaults
    )
  } else if (!browserOnly(storageKey) && currentRemote().status === "loading") {
    // Until the person's views arrive, the page's defaults show.
    views = [...defaults]
    status = "loading"
  } else {
    if (!browserOnly(storageKey)) status = "failed"
    const kept = readBrowserViews(browserKey(storageKey, currentRemote().scope))
    views = kept.length ? kept : [...defaults]
  }
  return {
    views,
    activeId: readActiveId(storageKey, views),
    canShare: server?.canShare ?? false,
    status,
  }
}

/** A view as it is saved: where it came from is not part of it. */
function stored(view: DatabaseView): Omit<DatabaseView, "shared"> {
  const { shared: _shared, ...rest } = view
  return rest
}

function sameViews(a: readonly DatabaseView[], b: readonly DatabaseView[]) {
  return a.length === b.length && a.every((view, index) => view === b[index])
}

/* ---- The server's limits ----------------------------------------------- */

/**
 * Why the server would refuse this set, or null when it fits: at most 30
 * views, each name 1 to 60 characters, 256 KB in all.
 */
export function viewSetRefusal(views: readonly unknown[]): string | null {
  if (views.length > VIEW_SET_MAX_VIEWS)
    return `A register keeps at most ${VIEW_SET_MAX_VIEWS} views. Delete one first.`
  for (const view of views) {
    const name = isPlainObject(view) && isText(view.name) ? view.name : ""
    const length = Array.from(name.trim()).length
    if (!length || length > VIEW_NAME_MAX_CHARS)
      return `A view's name has 1 to ${VIEW_NAME_MAX_CHARS} characters.`
  }
  if (
    new TextEncoder().encode(JSON.stringify(views)).length > VIEW_SET_MAX_BYTES
  )
    return "These views are too large to save. Delete a view or show fewer changes."
  return null
}

/* ---- Saving ------------------------------------------------------------ */

/** The bytes of one save's request body, as `saveViewSet` sends it. */
function requestBytes(
  register: string,
  scope: ViewSetScope,
  views: readonly unknown[],
  expected: number | null
) {
  return new TextEncoder().encode(
    JSON.stringify({ register, scope, views, expected_version: expected })
  ).length
}

type Save = {
  remote: Remote
  register: string
  scope: ViewSetScope
  /** Clear the browser's old copy once the server has it. */
  carried: boolean
  timer: ReturnType<typeof setTimeout> | null
  inFlight: boolean
  /** Changed again while a save was on its way: send the latest after. */
  dirty: boolean
  /** Refused by the server: waits for the next change or "Save mine". */
  held: boolean
  /** Failed tries in a row, for the wait before the next one. */
  failures: number
  /**
   * The body kept in this browser when the tab was left with a set too
   * large for keepalive, until the server answers it.
   */
  parkedOnLeave: string | null
}

const saves = new Map<string, Save>()
/** The keepalive request bodies still in flight, in bytes. */
let keepaliveBytes = 0
let lastFailureToast = 0
let flushOnLeave = false

function saveKey(scope: ViewSetScope, register: string) {
  return `${scope}:${register}`
}

function scheduleSave(
  server: Remote,
  register: string,
  scope: ViewSetScope,
  carried = false
) {
  const key = saveKey(scope, register)
  let save = saves.get(key)
  if (save && save.remote !== server) {
    if (save.timer) clearTimeout(save.timer)
    save = undefined
  }
  if (!save) {
    save = {
      remote: server,
      register,
      scope,
      carried,
      timer: null,
      inFlight: false,
      dirty: false,
      held: false,
      failures: 0,
      parkedOnLeave: null,
    }
    saves.set(key, save)
  }
  save.carried ||= carried
  save.held = false
  save.failures = 0
  listenForLeave()
  if (save.inFlight) save.dirty = true
  else arm(save, SAVE_DELAY_MS)
}

function arm(save: Save, delay: number) {
  if (save.timer) clearTimeout(save.timer)
  save.timer = setTimeout(() => send(save), delay)
}

function listenForLeave() {
  if (flushOnLeave || typeof window === "undefined") return
  flushOnLeave = true
  // The last change must reach the server when the tab is hidden or left;
  // keepalive lets the request finish after the page has gone.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushAll(true)
  })
  window.addEventListener("pagehide", () => flushAll(true))
}

function send(save: Save, leaving = false) {
  const key = saveKey(save.scope, save.register)
  if (saves.get(key) !== save || save.inFlight) return
  if (save.timer) clearTimeout(save.timer)
  save.timer = null
  // Someone else has signed in since: kept for whoever made the change.
  if (save.remote !== remote) {
    parkSave(save)
    saves.delete(key)
    return
  }
  // A request now would be refused while the session is checked again.
  if (sessionRuntime.getSnapshot().phase === "checking") {
    if (!leaving) arm(save, RETRY_FIRST_MS)
    return
  }
  const sets = setsOf(save.remote, save.scope)
  const value = sets[save.register]
  const views = Array.isArray(value) ? (value as unknown[]) : []
  const refusal = viewSetRefusal(views)
  if (refusal) {
    hold(save, refusal)
    return
  }
  const body = JSON.stringify(views)
  const expected = save.remote.versions[save.scope].get(save.register) ?? null
  // Leaving, the save goes with keepalive while every keepalive body in
  // flight fits the browser's limit. One that does not fit is sent as a
  // plain request, which may not finish once the page is gone, so it is
  // also kept in this browser and sent on the next visit if it did not.
  let keepalive = 0
  if (leaving) {
    const bytes = requestBytes(save.register, save.scope, views, expected)
    if (keepaliveBytes + bytes <= KEEPALIVE_MAX_BYTES) {
      keepalive = bytes
      keepaliveBytes += bytes
    } else {
      parkSave(save)
      save.parkedOnLeave = body
    }
  }
  save.inFlight = true
  save.dirty = false
  let request: Promise<{ version: number }>
  try {
    request = Promise.resolve(
      saveViewSet(save.register, save.scope, views, expected, {
        keepalive: keepalive > 0,
      })
    )
  } catch (error) {
    request = Promise.reject(error)
  }
  request.then(
    (answer) => {
      keepaliveBytes -= keepalive
      saved(save, body, answer)
    },
    (error: unknown) => {
      keepaliveBytes -= keepalive
      refused(save, body, error)
    }
  )
}

function saved(save: Save, body: string, answer: unknown) {
  save.inFlight = false
  save.parkedOnLeave = null
  const version = versionOf(
    isPlainObject(answer) ? (answer as { version?: unknown }).version : null
  )
  save.remote.versions[save.scope].set(save.register, version)
  // What is kept in this browser for the set is older than what was just
  // saved, whatever it holds (a save that failed on the way out, say), so
  // it is never sent over this one. A save someone else's sign-in already
  // set aside keeps what was set aside after it.
  if (save.remote.scope)
    forgetParked(
      save.remote.scope,
      save.scope,
      save.register,
      saves.get(saveKey(save.scope, save.register)) === save ? undefined : body
    )
  if (save.carried)
    clearBrowserViews(browserKey(save.register, save.remote.scope))
  const key = saveKey(save.scope, save.register)
  if (saves.get(key) !== save) return
  save.failures = 0
  if (save.dirty) arm(save, SAVE_DELAY_MS)
  else saves.delete(key)
}

function refused(save: Save, body: string, error: unknown) {
  save.inFlight = false
  const key = saveKey(save.scope, save.register)
  // Already kept for its person and shop when the session changed.
  if (saves.get(key) !== save) return
  // The server answered a save kept here on leaving: a refused one is held
  // below, not sent again on the next visit over a newer set.
  // Kept on a failure of the connection or the server, which is tried again.
  if (
    save.parkedOnLeave === body &&
    save.remote.scope &&
    error instanceof ApiRequestError &&
    [400, 403, 409, 413, 422].includes(error.status)
  ) {
    save.parkedOnLeave = null
    forgetParked(save.remote.scope, save.scope, save.register, body)
  }
  if (error instanceof BusinessScopeChangedError) {
    // The session is changing: send again once it settles, or keep it.
    arm(save, RETRY_FIRST_MS)
    return
  }
  if (error instanceof ApiRequestError && error.status === 409) {
    // Changed elsewhere: read the server's copy, keep what this screen
    // shows, and hold the change until the person saves it again.
    hold(save, error.message, true)
    refreshAfterConflict(save.remote)
    return
  }
  if (
    error instanceof ApiRequestError &&
    [400, 403, 413, 422].includes(error.status)
  ) {
    hold(save, error.message)
    return
  }
  // The connection or the server: the latest change stays queued and is
  // tried again, waiting longer each time.
  save.failures += 1
  arm(save, Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (save.failures - 1)))
  if (Date.now() - lastFailureToast < 10_000) return
  lastFailureToast = Date.now()
  toast.error("Could not save your views. Check the connection.", {
    id: SAVE_TOAST_ID,
    description: "Your changes are kept here and saved when it is back.",
  })
}

/** Holds a refused change and says why; the next change sends it again. */
function hold(save: Save, message: string, conflict = false) {
  save.held = true
  if (save.timer) clearTimeout(save.timer)
  save.timer = null
  toast.error(message.trim() || "Your views could not be saved.", {
    id: SAVE_TOAST_ID,
    description: conflict
      ? "Your views were changed elsewhere. What you see here is not saved yet."
      : "What you see here is not saved yet.",
    ...(conflict
      ? { action: { label: "Save mine", onClick: () => retryHeld(save) } }
      : {}),
  })
}

function retryHeld(save: Save) {
  const key = saveKey(save.scope, save.register)
  if (saves.get(key) !== save || !save.held) return
  save.held = false
  send(save)
}

/**
 * After a refused save: the server's versions for every set, and its
 * views for every register with no change waiting here.
 */
function refreshAfterConflict(server: Remote) {
  fetchViewSets().then(
    (sets) => {
      if (remote !== server) return
      const read = {
        personal: readSets(sets?.personal),
        shared: readSets(sets?.shared),
      }
      server.canShare = sets?.can_share === true
      for (const scope of ["personal", "shared"] as const) {
        const target = setsOf(server, scope)
        const fresh = read[scope]
        const registers = new Set([
          ...Object.keys(target),
          ...Object.keys(fresh.views),
        ])
        for (const register of registers) {
          server.versions[scope].set(
            register,
            fresh.versions.get(register) ?? null
          )
          if (saves.has(saveKey(scope, register))) continue
          if (register in fresh.views) target[register] = fresh.views[register]
          else delete target[register]
        }
      }
      rebuildStores()
    },
    () => {
      // The held change stays; the next save tries again.
    }
  )
}

function flushAll(leaving = false) {
  for (const save of Array.from(saves.values()))
    if (!save.held && !save.inFlight) send(save, leaving)
}

/* ---- Changes kept for another session ---------------------------------- */

type ParkedSet = { views: unknown[]; carried: boolean }
/** By person and shop (`Remote.scope`), then by `saveKey`. */
type Parked = Record<string, Record<string, ParkedSet>>

let parkedMemory: Parked | null = null

function readParked(): Parked {
  if (parkedMemory) return parkedMemory
  parkedMemory = {}
  try {
    const raw = window.localStorage.getItem(PARKED_KEY)
    const value: unknown = raw ? JSON.parse(raw) : null
    if (isPlainObject(value)) {
      for (const [owner, sets] of Object.entries(value)) {
        if (owner === "__proto__" || !isPlainObject(sets)) continue
        parkedMemory[owner] = entries(sets, (set) =>
          isPlainObject(set) && Array.isArray(set.views)
            ? { views: set.views, carried: set.carried === true }
            : undefined
        )
      }
    }
  } catch {
    // Storage can be unavailable; what is parked stays in memory.
  }
  return parkedMemory
}

function writeParked(parked: Parked) {
  parkedMemory = parked
  try {
    if (Object.keys(parked).length)
      window.localStorage.setItem(PARKED_KEY, JSON.stringify(parked))
    else window.localStorage.removeItem(PARKED_KEY)
  } catch {
    // Storage can be unavailable; what is parked stays in memory.
  }
}

function parkSave(save: Save) {
  const owner = save.remote.scope
  if (!owner) return
  const value = setsOf(save.remote, save.scope)[save.register]
  const parked = readParked()
  writeParked({
    ...parked,
    [owner]: {
      ...parked[owner],
      [saveKey(save.scope, save.register)]: {
        views: Array.isArray(value) ? value : [],
        carried: save.carried,
      },
    },
  })
}

/** Keeps every change still waiting for `server`'s person and shop. */
function parkSaves(server: Remote) {
  for (const [key, save] of Array.from(saves)) {
    if (save.remote !== server) continue
    if (save.timer) clearTimeout(save.timer)
    parkSave(save)
    saves.delete(key)
  }
}

/**
 * A parked set the server now has is no longer waiting: the one parked as
 * `body`, or with no `body` whatever is parked for the set.
 */
function forgetParked(
  owner: string,
  scope: ViewSetScope,
  register: string,
  body?: string
) {
  const parked = readParked()
  const key = saveKey(scope, register)
  const set = parked[owner]?.[key]
  if (!set || (body !== undefined && JSON.stringify(set.views) !== body)) return
  const { [key]: _done, ...rest } = parked[owner]
  const next = { ...parked }
  if (Object.keys(rest).length) next[owner] = rest
  else delete next[owner]
  writeParked(next)
}

/** Puts back the changes kept for this person and shop, and sends them. */
function unparkSaves(server: Remote) {
  const owner = server.scope
  if (!owner) return
  const parked = readParked()
  const mine = parked[owner]
  if (!mine) return
  for (const [key, set] of Object.entries(mine)) {
    const split = key.indexOf(":")
    const scope = key.slice(0, split)
    const register = key.slice(split + 1)
    // Not this person's to save any more (sharing was taken away).
    if (
      (scope !== "personal" && scope !== "shared") ||
      (scope === "shared" && !server.canShare)
    ) {
      forgetParked(owner, "shared", register, JSON.stringify(set.views))
      continue
    }
    const target = setsOf(server, scope)
    if (set.views.length) target[register] = set.views
    else delete target[register]
    scheduleSave(server, register, scope, set.carried)
  }
  // Each stays kept until the server has it (`forgetParked`).
}

/* ---- The stores -------------------------------------------------------- */

export function viewsStore(
  storageKey: string,
  defaults: readonly DatabaseView[]
): ViewsStore {
  let store = stores.get(storageKey)
  if (!store) {
    store = {
      state: build(storageKey, defaults),
      defaults,
      listeners: new Set(),
    }
    stores.set(storageKey, store)
  }
  return store
}

/** Drops a store nothing shows any more; what it held is already kept. */
export function releaseViewsStore(storageKey: string, store: ViewsStore) {
  if (!store.listeners.size && stores.get(storageKey) === store) {
    stores.delete(storageKey)
  }
}

/**
 * Why this register's views could not be saved as they are, checked
 * before the change is made; null when they fit.
 */
function limitRefusal(
  server: Remote,
  views: readonly DatabaseView[]
): string | null {
  const own = views.filter((view) => !view.shared).map(stored)
  const refusal = viewSetRefusal(own)
  if (refusal || !server.canShare) return refusal
  return viewSetRefusal(views.filter((view) => view.shared).map(stored))
}

export function writeViewsStore(
  storageKey: string,
  store: ViewsStore,
  patch: Patch
) {
  let next = patch(store.state)
  if (next === store.state) return
  if (next.views !== store.state.views) {
    const server = onServer(storageKey)
    if (server) {
      next = { ...next, views: arrange(next.views, store.defaults) }
      // A change the server would refuse is not made; the person is told.
      const refusal = limitRefusal(server, next.views)
      if (refusal) {
        toast.error(refusal, { id: SAVE_TOAST_ID })
        return
      }
      const before = store.state.views
      keep(server, storageKey, "personal", before, next.views, store.defaults)
      // Only the owner's changes to a shared view are kept; anyone else's
      // last until the page is left.
      if (server.canShare)
        keep(server, storageKey, "shared", before, next.views, [])
    } else if (browserOnly(storageKey) || currentRemote().status === "failed") {
      try {
        window.localStorage.setItem(
          browserKey(storageKey, currentRemote().scope),
          JSON.stringify(next.views.map(stored))
        )
      } catch {
        // Storage can be unavailable (private window); the views still work.
      }
    }
  }
  if (!browserOnly(storageKey) && remote?.scope && remote.status !== "ready") {
    // Shown now and made again once the person's views arrive.
    const edits = remote.status === "loading" ? loadingEdits : failedEdits
    const edit = edits.get(storageKey) ?? {
      defaults: store.defaults,
      patches: [],
    }
    edit.patches.push(patch)
    edits.set(storageKey, edit)
  }
  if (next.activeId !== store.state.activeId)
    writeActiveId(storageKey, next.activeId)
  store.state = next
  store.listeners.forEach((listener) => listener())
}

/** Saves one of the register's two sets when the change touched it. */
function keep(
  server: Remote,
  register: string,
  scope: ViewSetScope,
  before: readonly DatabaseView[],
  after: readonly DatabaseView[],
  /** What the set is when nothing is kept: saved as no set at all. */
  defaults: readonly DatabaseView[]
) {
  const mine = (view: DatabaseView) => (scope === "shared") === !!view.shared
  const next = after.filter(mine)
  if (sameViews(before.filter(mine), next)) return
  const sets = setsOf(server, scope)
  if (next.length && !sameViews(next, defaults))
    sets[register] = next.map(stored)
  else delete sets[register]
  scheduleSave(server, register, scope)
}

/** For tests: forgets every store and what was read from the server. */
export function resetDatabaseViewsForTests() {
  for (const save of saves.values()) if (save.timer) clearTimeout(save.timer)
  if (remote?.readTimer) clearTimeout(remote.readTimer)
  saves.clear()
  stores.clear()
  loadingEdits.clear()
  failedEdits.clear()
  keepaliveBytes = 0
  remote = null
  parkedMemory = null
  lastFailureToast = 0
}

/** For tests: sends every waiting save now. */
export function flushDatabaseViewsForTests() {
  flushAll()
}

/** For tests: sends again a save the server refused as changed elsewhere. */
export function retryHeldDatabaseViewsForTests() {
  for (const save of Array.from(saves.values())) if (save.held) retryHeld(save)
}
