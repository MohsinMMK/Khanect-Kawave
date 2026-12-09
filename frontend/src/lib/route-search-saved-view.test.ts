import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router"
import { describe, expect, it } from "vite-plus/test"

import { validateInvoicesSearch } from "@/features/invoices/invoice-search"

import { SAVED_VIEW_PARAM, withSavedView } from "./route-search"

describe("withSavedView", () => {
  it("adds the pinned view to a route's own search and drops blanks", () => {
    const validate = withSavedView(validateInvoicesSearch)
    expect(validate({ q: "ali", savedView: "overdue" })).toMatchObject({
      q: "ali",
      savedView: "overdue",
    })
    expect(validate({ savedView: "  " }).savedView).toBeUndefined()
    expect(validate({ savedView: { id: 1 } }).savedView).toBeUndefined()
    expect(validate({ savedView: 12 }).savedView).toBe("12")
    expect(SAVED_VIEW_PARAM).toBe("savedView")
  })

  it("reads through the router as the page's search, normalised, and survives a strict router", async () => {
    const root = createRootRoute()
    const plain = createRoute({
      getParentRoute: () => root,
      path: "plain",
      validateSearch: validateInvoicesSearch,
    })
    const wrapped = createRoute({
      getParentRoute: () => root,
      path: "wrapped",
      validateSearch: withSavedView(validateInvoicesSearch),
    })
    // `strict` makes the router keep only what a route's validator names.
    const open = async (path: string) => {
      const router = createRouter({
        routeTree: root.addChildren([plain, wrapped]),
        history: createMemoryHistory({ initialEntries: [path] }),
        search: { strict: true },
      })
      await router.load()
      await router.navigate({
        to: path.split("?")[0],
        search: (previous: Record<string, unknown>) => ({ ...previous }),
        replace: true,
      } as never)
      return router
    }

    const kept = await open("/wrapped?savedView=overdue&q=ali")
    expect(kept.state.matches.at(-1)?.search).toMatchObject({
      savedView: "overdue",
      q: "ali",
    })
    expect(kept.history.location.search).toContain("savedView=overdue")

    const dropped = await open("/plain?savedView=overdue&q=ali")
    expect(dropped.history.location.search).not.toContain("savedView")
    expect(dropped.history.location.search).toContain("q=ali")
  })
})
