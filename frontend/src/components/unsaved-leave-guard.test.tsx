import { useState } from "react"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

import { DatabasePeek } from "@/components/database/database-page"
import { FormSheet } from "@/components/form-sheet"
import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { useLeaveGuard } from "@/hooks/use-leave-guard"

const QUESTION = { name: "Discard unsaved changes?" }

function Sheet() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(true)
  const [note, setNote] = useState("")
  return (
    <FormSheet
      open={open}
      onOpenChange={setOpen}
      title="New note"
      footer={null}
      dirty={note !== ""}
    >
      <input
        aria-label="Note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <Link to="/agents/history">Chat history</Link>
      <button
        type="button"
        onClick={() => {
          setOpen(false)
          void navigate({ to: "/agents/history" })
        }}
      >
        Save and go
      </button>
      <button
        type="button"
        onClick={() => void navigate({ to: ".", search: { tab: "held" } })}
      >
        Same page
      </button>
    </FormSheet>
  )
}

/** A new record's page whose Close is itself a move to another page. */
function Peek() {
  const navigate = useNavigate()
  const [note, setNote] = useState("")
  return (
    <DatabasePeek
      label="New customer page"
      noun="customer"
      currentId="new"
      onClose={() => void navigate({ to: "/agents/history" })}
      dirty={note !== ""}
    >
      <input
        aria-label="Note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <Link to="/agents/history">Chat history</Link>
    </DatabasePeek>
  )
}

/** A page with unsaved edits of its own under the open sheet. */
function EditorWithSheet() {
  const guard = useLeaveGuard({ when: true })
  return (
    <>
      <Sheet />
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

async function renderPage(Page: () => React.ReactNode) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/page",
        component: Page,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/agents/history",
        component: () => <h1>Elsewhere page</h1>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/page"] }),
  })
  render(<RouterProvider router={router as never} />)
  const user = userEvent.setup()
  return { user, router, note: await screen.findByLabelText("Note") }
}

const elsewhere = () =>
  screen.findByRole("heading", { name: "Elsewhere page", hidden: true })

describe.each([
  ["an open sheet", Sheet],
  ["a new record's page", Peek],
])("leaving %s with typed values", (_name, Page) => {
  it("asks, keeps the values on Keep editing and leaves on Discard", async () => {
    const { user, router, note } = await renderPage(Page)
    await user.type(note, "Half written")
    await user.click(screen.getByText("Chat history"))
    await screen.findByRole("alertdialog", QUESTION)
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(router.state.location.pathname).toBe("/page")
    expect(screen.getByLabelText("Note")).toHaveValue("Half written")

    await user.click(screen.getByText("Chat history"))
    await user.click(await screen.findByRole("button", { name: "Discard" }))
    expect(await elsewhere()).toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("goes without asking when nothing was typed", async () => {
    const { user } = await renderPage(Page)
    await user.click(screen.getByText("Chat history"))
    expect(await elsewhere()).toBeInTheDocument()
  })
})

it("does not ask after a save that closes the sheet and moves on", async () => {
  const { user, note } = await renderPage(Sheet)
  await user.type(note, "Saved")
  await user.click(screen.getByRole("button", { name: "Save and go" }))
  expect(await elsewhere()).toBeInTheDocument()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("does not ask about a change within the same page", async () => {
  const { user, router, note } = await renderPage(Sheet)
  await user.type(note, "Typing")
  await user.click(screen.getByRole("button", { name: "Same page" }))
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ tab: "held" })
  )
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(screen.getByLabelText("Note")).toHaveValue("Typing")
})

it("asks once when closing a new record's page is itself a move", async () => {
  const { user, note } = await renderPage(Peek)
  await user.type(note, "Half written")
  await user.click(screen.getByRole("button", { name: "Close" }))
  await user.click(await screen.findByRole("button", { name: "Discard" }))
  expect(await elsewhere()).toBeInTheDocument()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("asks once when the page under the sheet is unsaved too", async () => {
  const { user, note } = await renderPage(EditorWithSheet)
  await user.type(note, "Half written")
  await user.click(screen.getByText("Chat history"))
  await screen.findByRole("alertdialog", QUESTION)
  await user.click(screen.getByRole("button", { name: "Discard" }))
  expect(await elsewhere()).toBeInTheDocument()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})
