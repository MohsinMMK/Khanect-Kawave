import { useContext, useState } from "react"
import {
  QueryClient,
  QueryClientContext,
  useQueries,
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
} from "@tanstack/react-query"

import type {
  DatabaseBranchState,
  DatabaseChildrenPage,
  DatabaseOption,
  DatabaseRowDetail,
  DatabaseTree,
} from "./database-model"

/*
 * Nesting in the shared table (13 Nov 2026 owner decision; contract in
 * `database-model.ts` and `.local/db-tree-contract`): which lazy branches
 * load, and the flat list of lines the table draws, so a long table can
 * draw only the lines on screen.
 */

/** How long a loaded branch stays fresh, so folding and unfolding is free. */
const BRANCH_STALE_MS = 60_000

/** A lazy branch as the table shows it, with its retry and Load more. */
export type DatabaseBranch<R> = DatabaseBranchState<R> & {
  /** Asks again for the page that failed. */
  retry: () => void
  /** Asks for the next page of children. */
  loadMore: () => void
}

/** Looks up an unfolded lazy branch by its parent's id. */
export type DatabaseBranches<R> = (id: string) => DatabaseBranch<R> | undefined

type BranchSpec = {
  /** Where this branch's page queries start among all of them. */
  from: number
  count: number
}

/**
 * Loads the children of every unfolded row whose children come page by
 * page (`DatabaseChildren.load`), `DATABASE_BRANCH_PAGE_SIZE` at a time.
 * Each page is its own cached query, so a branch folded and opened again
 * shows at once, and Load more asks only for the next page. Deeper levels
 * load as their parents' pages arrive. Outside a `QueryClientProvider`
 * (component tests) the table keeps a client of its own.
 */
export function useDatabaseBranches<R>({
  rows,
  rowId,
  tree,
  unfolded,
}: {
  rows: readonly R[]
  rowId: (row: R) => string
  /** Undefined when the view shows its rows flat. */
  tree: DatabaseTree<R> | undefined
  unfolded: readonly string[]
}): DatabaseBranches<R> {
  const context = useContext(QueryClientContext)
  const [ownClient] = useState<QueryClient | null>(() =>
    context
      ? null
      : new QueryClient({ defaultOptions: { queries: { retry: false } } })
  )
  const client = context ?? (ownClient as QueryClient)
  /** Pages asked for per branch, beyond the first. */
  const [wanted, setWanted] = useState<Record<string, number>>({})

  const queries: UseQueryOptions<DatabaseChildrenPage<R>, Error>[] = []
  const specs = new Map<string, BranchSpec>()
  if (tree) {
    const open = new Set(unfolded)
    const walked = new Set<string>()
    const walk = (level: readonly R[], depth: number) => {
      for (const row of level) {
        const id = rowId(row)
        if (!open.has(id) || walked.has(id)) continue
        walked.add(id)
        const children = tree.childrenOf(row, depth)
        if (!children) continue
        if (children.rows) {
          walk(children.rows, depth + 1)
          continue
        }
        const load = children.load
        if (!load) continue
        const from = queries.length
        const pages = Math.max(1, wanted[id] ?? 1)
        const loaded: R[] = []
        let cursor: string | null = null
        for (let page = 0; page < pages; page += 1) {
          const at: string | null = cursor
          const queryKey: QueryKey = [...load.queryKey, "page", at]
          queries.push({
            queryKey,
            queryFn: ({ signal }) => load.fetchPage(at, signal),
            staleTime: BRANCH_STALE_MS,
          })
          // The next page's cursor is only known once this page is in.
          const data = client.getQueryData<DatabaseChildrenPage<R>>(queryKey)
          if (!data) break
          loaded.push(...data.rows)
          if (data.next === null) break
          cursor = data.next
        }
        specs.set(id, { from, count: queries.length - from })
        walk(loaded, depth + 1)
      }
    }
    walk(rows, 0)
  }

  const results: UseQueryResult<DatabaseChildrenPage<R>, Error>[] = useQueries(
    { queries },
    client
  )

  return (id) => {
    const spec = specs.get(id)
    if (!spec) return undefined
    const pages = results.slice(spec.from, spec.from + spec.count)
    return branchState(pages, () =>
      setWanted((all) => ({ ...all, [id]: spec.count + 1 }))
    )
  }
}

/** One branch's state from its page queries, first page first. */
function branchState<R>(
  pages: readonly UseQueryResult<DatabaseChildrenPage<R>, Error>[],
  loadMore: () => void
): DatabaseBranch<R> {
  const rows: R[] = []
  let failed: UseQueryResult<DatabaseChildrenPage<R>, Error> | null = null
  let loadingMore = false
  let hasMore = false
  pages.forEach((page, index) => {
    if (page.data) {
      rows.push(...page.data.rows)
      hasMore = index === pages.length - 1 && page.data.next !== null
    } else if (page.isError) {
      failed = page
    } else if (index > 0) {
      loadingMore = true
    }
  })
  const first = pages[0]
  const retry = () => {
    void (
      failed as UseQueryResult<DatabaseChildrenPage<R>, Error> | null
    )?.refetch()
  }
  return {
    status: failed ? "error" : first?.data ? "success" : "pending",
    rows,
    total: first?.data?.total,
    hasMore,
    loadingMore,
    retry,
    loadMore,
  }
}

// ---------------------------------------------------------------------------
// Lines: everything the table body draws, in order, one entry per line.

/** A row's fold button: its open state, what it holds and how many. */
export type DatabaseFold = {
  open: boolean
  /** Unknown until a lazy branch loads, unless the page says. */
  count?: number
  noun: readonly [string, string]
}

/** Shared by lines that belong to a top row's block (they move with it). */
type InBlock = {
  key: string
  /** The top row this line belongs to; its drag moves the whole block. */
  rootId: string
  /** That top row's line key (unique across groups). */
  rootKey: string
  /** 0 for a top row; a branch line's depth is its children's. */
  depth: number
}

export type DatabaseLine<R> =
  | {
      kind: "heading"
      key: string
      option: DatabaseOption
      count: number
      groupKey: string
      collapsed: boolean
    }
  | (InBlock & {
      kind: "row"
      row: R
      id: string
      parentId: string | null
      fold: DatabaseFold | null
    })
  | (InBlock & { kind: "detail"; row: R; id: string })
  | (InBlock & { kind: "loading"; noun: string; first: boolean })
  | (InBlock & { kind: "error"; noun: string; retry: () => void })
  | (InBlock & {
      kind: "more"
      noun: string
      loading: boolean
      onLoad: () => void
    })
  | (InBlock & { kind: "empty"; noun: string })
  | (InBlock & { kind: "add"; label: string; onSelect: () => void })
  | { kind: "new"; key: string; groupValue: string | null }
  | { kind: "footer"; key: string; rows: readonly R[] }
  | { kind: "gap"; key: string }

/** Skeleton lines while a branch's first page loads. */
const LOADING_LINES = 3

/**
 * The lines for some top rows and, under each unfolded row, its children
 * (to any depth) or its inner area. `prefix` keeps keys apart between
 * groups.
 */
export function rowLines<R>({
  rows,
  rowId,
  tree,
  detail,
  unfolded,
  branches,
  prefix = "",
}: {
  rows: readonly R[]
  rowId: (row: R) => string
  tree: DatabaseTree<R> | undefined
  detail: DatabaseRowDetail<R> | undefined
  unfolded: readonly string[]
  branches: DatabaseBranches<R>
  prefix?: string
}): DatabaseLine<R>[] {
  const open = new Set(unfolded)
  const out: DatabaseLine<R>[] = []
  const walked = new Set<string>()
  const walk = (
    level: readonly R[],
    depth: number,
    parentId: string | null,
    rootId: string | null
  ) => {
    for (const row of level) {
      const id = rowId(row)
      const root = rootId ?? id
      const rootKey = `${prefix}${root}`
      const key = `${prefix}${id}`
      // A row met twice (bad data) is drawn once and never opened again.
      const repeated = walked.has(id)
      walked.add(id)
      const children = repeated ? null : (tree?.childrenOf(row, depth) ?? null)
      const opensDetail =
        !repeated && !children && detail ? (detail.has?.(row) ?? true) : false
      const isOpen = open.has(id)
      const branch = children?.load && isOpen ? branches(id) : undefined
      let fold: DatabaseFold | null = null
      if (children) {
        fold = {
          open: isOpen,
          count:
            children.rows?.length ??
            branch?.total ??
            (branch?.status === "success" && !branch.hasMore
              ? branch.rows.length
              : children.count),
          noun: children.noun,
        }
      } else if (opensDetail && detail) {
        fold = { open: isOpen, count: detail.count?.(row), noun: detail.noun }
      }
      out.push({
        kind: "row",
        key,
        row,
        id,
        rootId: root,
        rootKey,
        depth,
        parentId,
        fold,
      })
      if (!isOpen || !fold) continue
      if (!children) {
        out.push({
          kind: "detail",
          key: `${key}|detail`,
          row,
          id,
          rootId: root,
          rootKey,
          depth,
        })
        continue
      }
      const block = { rootId: root, rootKey, depth: depth + 1 }
      const plural = children.noun[1]
      if (children.rows) {
        walk(children.rows, depth + 1, id, root)
        if (!children.rows.length) {
          out.push({
            ...block,
            kind: "empty",
            key: `${key}|empty`,
            noun: plural,
          })
        }
      } else if (branch) {
        if (branch.status === "pending") {
          for (let line = 0; line < LOADING_LINES; line += 1) {
            out.push({
              ...block,
              kind: "loading",
              key: `${key}|loading${line}`,
              noun: plural,
              first: line === 0,
            })
          }
        } else {
          walk(branch.rows, depth + 1, id, root)
          if (branch.status === "error") {
            out.push({
              ...block,
              kind: "error",
              key: `${key}|error`,
              noun: plural,
              retry: branch.retry,
            })
          } else if (branch.loadingMore || branch.hasMore) {
            out.push({
              ...block,
              kind: "more",
              key: `${key}|more`,
              noun: plural,
              loading: branch.loadingMore,
              onLoad: branch.loadMore,
            })
          } else if (!branch.rows.length) {
            out.push({
              ...block,
              kind: "empty",
              key: `${key}|empty`,
              noun: plural,
            })
          }
        }
      }
      if (branch?.status === "pending") continue
      children.add?.forEach((add, index) =>
        out.push({
          ...block,
          kind: "add",
          key: `${key}|add${index}`,
          label: add.label,
          onSelect: add.onSelect,
        })
      )
    }
  }
  walk(rows, 0, null, null)
  return out
}

/**
 * A table row's drawn height, measured live: its cell (h-9 on phones, h-8
 * from md) plus a 1px border.
 */
export function databaseRowHeight() {
  const wide =
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function" ||
    window.matchMedia("(min-width: 48rem)").matches
  return wide ? 33 : 37
}

/** A first guess at a line's height before it is measured. */
export function estimateLine<R>(line: DatabaseLine<R> | undefined) {
  switch (line?.kind) {
    case "heading":
      return 56
    case "detail":
      return 240
    case "gap":
      return 16
    default:
      return databaseRowHeight()
  }
}
