import { useCallback, useMemo, useSyncExternalStore } from "react"

import { useOptionalAuthUser } from "@/lib/auth"
import { VIEW_SET_MAX_VIEWS } from "@/lib/database-views"
import { toast } from "@/lib/toast"

import {
  LAYOUT_LABEL,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  freeName,
  makeView,
  patchView,
  startsHidden,
  type DatabaseCalc,
  type DatabaseColumn,
  type DatabaseLayout,
  type DatabaseView,
} from "./database-model"
import { startingViews } from "./database-kinds"
import {
  clipViewName,
  releaseViewsStore,
  viewsStore,
  writeViewsStore,
} from "./database-views-store"

/** Said when a register already keeps as many views as the server allows. */
export const VIEW_LIMIT_MESSAGE = `A register keeps at most ${VIEW_SET_MAX_VIEWS} views. Delete one first.`

/*
 * A register's saved views (DESIGN.md "Database views"). They are the
 * viewer's own and follow them to any device; the owner can share a view
 * with the shop. Where they are kept is `database-views-store.ts`.
 *
 * One store per `storageKey`, so every place that shows a register's views
 * (its table and the side peek's properties) sees the same views and the
 * same open view.
 */

export type DatabaseViews = ReturnType<typeof useDatabaseViews>

export function useDatabaseViews(
  storageKey: string,
  pageDefaults: readonly DatabaseView[],
  /** The grouping a new board starts with. */
  firstGroup: string | null = null
) {
  // A shop set up empty opens its record registers with the name only.
  const startsEmpty = !!useOptionalAuthUser()?.current_business?.starts_empty
  const defaults = startingViews(storageKey, pageDefaults, startsEmpty)
  const subscribe = useCallback(
    (listener: () => void) => {
      const store = viewsStore(storageKey, defaults)
      store.listeners.add(listener)
      return () => {
        store.listeners.delete(listener)
        releaseViewsStore(storageKey, store)
      }
    },
    // The defaults are a page's constant (or its one empty start), so this
    // stays put.
    [storageKey, defaults]
  )
  const { views, activeId, canShare, status } = useSyncExternalStore(
    subscribe,
    () => viewsStore(storageKey, defaults).state
  )
  const active = views.find((view) => view.id === activeId) ?? views[0]
  // A shared view is the owner's to rename, share or delete; anyone else
  // may arrange it for now, and their changes are not kept.
  const locked = !!active.shared && !canShare
  // The server keeps at most 30 views in each set (the person's own, the
  // shop's shared), so adding past that is stopped here with a reason.
  const ownCount = views.filter((view) => !view.shared).length
  const sharedCount = views.length - ownCount
  const canAddView = ownCount < VIEW_SET_MAX_VIEWS
  const canShareMore = sharedCount < VIEW_SET_MAX_VIEWS

  const setViews = useCallback(
    (patch: (all: DatabaseView[]) => DatabaseView[]) =>
      writeViewsStore(
        storageKey,
        viewsStore(storageKey, defaults),
        (state) => ({
          ...state,
          views: patch(state.views),
        })
      ),
    [storageKey, defaults]
  )
  const setActiveId = useCallback(
    (id: string) =>
      writeViewsStore(storageKey, viewsStore(storageKey, defaults), (state) =>
        state.activeId === id ? state : { ...state, activeId: id }
      ),
    [storageKey, defaults]
  )

  const update = useCallback(
    (patch: Partial<DatabaseView>) =>
      setViews((all) =>
        all.map((view) =>
          view.id === active.id ? patchView(view, patch) : view
        )
      ),
    [active.id, setViews]
  )

  return useMemo(() => {
    const toggled = (list: readonly string[], value: string) =>
      list.includes(value)
        ? list.filter((item) => item !== value)
        : [...list, value]
    return {
      views,
      active,
      /**
       * Whether the views are the person's own yet: `loading` shows the
       * page's defaults, `failed` this browser's copy.
       */
      status,
      /** The viewer may share views with the shop. */
      canShare,
      /** The open view is shared and not the viewer's to change for good. */
      locked,
      /** Another view of the viewer's own fits within the server's limit. */
      canAddView,
      /** Another view can be shared with the shop within the limit. */
      canShareMore,
      /**
       * The open view as the page first set it up (its `defaults` entry),
       * so the bar can show what was changed since; null for a view the
       * person added or a shared one.
       */
      starting: defaults.find((view) => view.id === active.id) ?? null,
      select: setActiveId,
      update,
      setFilter: (id: string, values: string[]) => {
        const filters = { ...active.filters }
        if (values.length) filters[id] = values
        else delete filters[id]
        update({ filters })
      },
      /**
       * Clears the filters, the filter rules and every sort key. Sort keys
       * and rules change through `update` (`sortsPatch`, `{ rules }`), so a
       * wrapper that narrows `update` (a fixed-shape report) narrows them.
       */
      clearRules: () => update({ filters: {}, rules: [], sorts: [] }),

      toggleCollapsed: (key: string) =>
        update({ collapsed: toggled(active.collapsed, key) }),
      // A column that starts hidden is shown by name instead (`shown`).
      toggleHidden: (column: string) =>
        update(
          startsHidden(column)
            ? { shown: toggled(active.shown ?? [], column) }
            : { hidden: toggled(active.hidden, column) }
        ),
      setCalc: (column: string, calc: DatabaseCalc) =>
        update({ calcs: { ...active.calcs, [column]: calc } }),
      setWidth: (column: string, width: number) =>
        update({
          widths: {
            ...active.widths,
            [column]: Math.round(
              Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width))
            ),
          },
        }),
      setFrozen: (column: string | null) => update({ frozen: column }),
      toggleWrap: (column: string) =>
        update({ wrap: toggled(active.wrap, column) }),
      /**
       * Moves a column among the shown ones (`shown`, the title first);
       * hidden columns keep their place after them.
       */
      moveColumn: (column: string, step: number, shown: readonly string[]) => {
        const next = [...shown]
        const from = next.indexOf(column)
        const to = from + step
        if (from < 1 || to < 1 || to >= next.length) return
        next.splice(from, 1)
        next.splice(to, 0, column)
        const rest = active.order.filter((id) => !next.includes(id))
        update({ order: [...next.slice(1), ...rest] })
      },
      /** Puts `shown` (the title first) in this order, as a drag leaves it. */
      setOrder: (shown: readonly string[]) => {
        const rest = active.order.filter((id) => !shown.includes(id))
        update({ order: [...shown.slice(1), ...rest] })
      },
      /**
       * Moves a row to `to` among `within` (the row ids in their shown
       * order) and keeps that as the view's own row order.
       */
      moveRow: (row: string, to: number, within: readonly string[]) => {
        const next = within.filter((id) => id !== row)
        next.splice(to, 0, row)
        const rest = active.rows.filter((id) => !next.includes(id))
        update({ rows: [...next, ...rest] })
      },
      /**
       * Puts column `to` in `from`'s place in every view: shown right after
       * it, with `from` hidden. `ids` is the page's columns in their own
       * order, which places columns a view has not ordered yet.
       */
      replaceColumn: (from: string, to: string, ids: readonly string[]) =>
        setViews((all) =>
          all.map((view) => {
            const ordered = [
              ...view.order,
              ...ids.filter((id) => !view.order.includes(id)),
            ].filter((id) => id !== to)
            const at = ordered.indexOf(from)
            if (at >= 0) ordered.splice(at + 1, 0, to)
            else ordered.push(to)
            return patchView(view, {
              order: ordered,
              hidden: [
                ...view.hidden.filter((id) => id !== to && id !== from),
                from,
              ],
            })
          })
        ),
      renameColumn: (column: string, name: string) =>
        update({ labels: { ...active.labels, [column]: name.trim() } }),
      addView: (layout: DatabaseLayout) => {
        if (!canAddView) {
          toast.error(VIEW_LIMIT_MESSAGE)
          return
        }
        const view = makeView({
          id: crypto.randomUUID(),
          name: clipViewName(freeName(views, LAYOUT_LABEL[layout])),
          layout,
          group: layout === "board" ? firstGroup : null,
        })
        setViews((all) => [...all, view])
        setActiveId(view.id)
      },
      duplicate: () => {
        if (!canAddView) {
          toast.error(VIEW_LIMIT_MESSAGE)
          return
        }
        const view = {
          ...active,
          id: crypto.randomUUID(),
          name: clipViewName(freeName(views, `${active.name} copy`)),
          collapsed: [],
          // A copy is the viewer's own, whoever the view belongs to.
          shared: false,
        }
        setViews((all) => [...all, view])
        setActiveId(view.id)
      },
      rename: (name: string) => {
        // A name is 1 to 60 characters, as the server keeps it.
        const next = clipViewName(name)
        if (next && !locked && next !== active.name) update({ name: next })
      },
      /** The viewer's own first view; a shared view is nobody's default. */
      setDefault: () => {
        if (active.shared) return
        setViews((all) => [active, ...all.filter((v) => v.id !== active.id)])
      },
      /**
       * Shares the open view with the shop, or takes it back as the
       * owner's own. A shared view gets a new id, so it never clashes
       * with anyone's own views.
       */
      setShared: (shared: boolean) => {
        if (!canShare || !!active.shared === shared) return
        if (shared ? !canShareMore : !canAddView) {
          toast.error(VIEW_LIMIT_MESSAGE)
          return
        }
        const view = { ...active, id: crypto.randomUUID(), shared }
        setViews((all) => [...all.filter((v) => v.id !== active.id), view])
        setActiveId(view.id)
      },
      remove: () => {
        if (views.length < 2 || locked) return
        const index = views.findIndex((view) => view.id === active.id)
        const next = views[index + 1] ?? views[index - 1]
        setViews((all) => all.filter((view) => view.id !== active.id))
        setActiveId(next.id)
      },
    }
  }, [
    views,
    active,
    status,
    canShare,
    locked,
    canAddView,
    canShareMore,
    update,
    firstGroup,
    setViews,
    setActiveId,
    defaults,
  ])
}

/**
 * Renames a column from its menu. A shop's own property renames itself,
 * for every record and view (a view's own name for it is dropped); a
 * built-in column's name is the view's.
 */
export function renameColumn<R>(
  views: DatabaseViews,
  column: DatabaseColumn<R>,
  name: string
) {
  const next = name.trim()
  if (!column.rename) {
    views.renameColumn(column.id, name)
    return
  }
  if (next) column.rename(next)
  if (views.active.labels[column.id]) views.renameColumn(column.id, "")
}
