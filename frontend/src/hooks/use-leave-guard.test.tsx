import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"
import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { autosaveNeedsLeaveGuard, useLeaveGuard } from "./use-leave-guard"

function Editor({ dirty, go }: { dirty: boolean; go: (href: string) => void }) {
  const guard = useLeaveGuard({
    when: dirty,
    // Like a peek kept open by `?invoice=`: same page and record go freely.
    allows: (pathname, next) =>
      pathname === "/catalog" && next.search.invoice === "inv-1",
  })
  return (
    <>
      <h1>Editor</h1>
      <Link to="/login">Elsewhere</Link>
      <button
        type="button"
        onClick={() => go("/catalog?invoice=inv-1&tab=items")}
      >
        Same record
      </button>
      <button type="button" onClick={() => go("/catalog")}>
        Record closed
      </button>
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

function renderEditor(dirty: boolean) {
  const history = createMemoryHistory({
    initialEntries: ["/catalog?invoice=inv-1"],
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const editorRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/catalog",
    component: () => <Editor dirty={dirty} go={(href) => history.push(href)} />,
  })
  const elsewhereRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    component: () => <h1>Elsewhere page</h1>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([editorRoute, elsewhereRoute]),
    history,
  })
  return render(<RouterProvider router={router} />)
}

describe("useLeaveGuard", () => {
  it("guards every status except saved", () => {
    expect(autosaveNeedsLeaveGuard("saved")).toBe(false)
    for (const status of [
      "unsaved",
      "saving",
      "failed",
      "conflict",
      "incomplete",
    ] as const)
      expect(autosaveNeedsLeaveGuard(status)).toBe(true)
  })

  it("asks before leaving unsaved work and can stay or leave", async () => {
    const user = userEvent.setup()
    renderEditor(true)
    await user.click(await screen.findByRole("link", { name: "Elsewhere" }))
    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    expect(dialog).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByRole("heading", { name: "Editor" })).toBeInTheDocument()

    await user.click(screen.getByRole("link", { name: "Elsewhere" }))
    await user.click(await screen.findByRole("button", { name: "Discard" }))
    expect(
      await screen.findByRole("heading", { name: "Elsewhere page" })
    ).toBeInTheDocument()
  })

  it("navigates freely when everything is saved", async () => {
    const user = userEvent.setup()
    renderEditor(false)
    await user.click(await screen.findByRole("link", { name: "Elsewhere" }))
    expect(
      await screen.findByRole("heading", { name: "Elsewhere page" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })

  it("passes the destination's search to allows", async () => {
    const user = userEvent.setup()
    renderEditor(true)
    await user.click(await screen.findByRole("button", { name: "Same record" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()

    // Dropping only the search value that keeps the record open asks.
    await user.click(screen.getByRole("button", { name: "Record closed" }))
    expect(
      await screen.findByRole("alertdialog", {
        name: "Discard unsaved changes?",
      })
    ).toBeInTheDocument()
  })
})
