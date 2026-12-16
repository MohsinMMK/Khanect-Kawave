import { useState, type ReactNode } from "react"
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useNavigate,
  useSearch,
} from "@tanstack/react-router"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vite-plus/test"

import {
  registerRetainedPosting,
  useRetainedPostingBlocker,
} from "@/components/command-palette/retained-posting-guard"
import { DatabasePeek } from "@/components/database/database-page"
import { FormSheet } from "@/components/form-sheet"
import { HeldByAddress } from "@/components/held-by-address"
import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { useLeaveGuard } from "@/hooks/use-leave-guard"

/**
 * The test's own page at a real address: `/money?task=…` holds a form,
 * `?row=…` is the record a peek shows.
 */
type PageSearch = { task?: string; row?: string; q?: string }

function usePage() {
  return useSearch({ strict: false }) as PageSearch
}

/** Address writes as the app makes them: its own replace, a link pushes. */
function useWrite() {
  const navigate = useNavigate()
  return (search: PageSearch, replace = false) =>
    void navigate({ to: "/money", search: search as never, replace })
}

function Moves() {
  const write = useWrite()
  const { task, row } = usePage()
  return (
    <>
      <button type="button" onClick={() => write({ task: "other" })}>
        Other task
      </button>
      <button type="button" onClick={() => write({ task, row, q: "a" })}>
        Filter
      </button>
      <button type="button" onClick={() => write({ task, row: "r2" }, true)}>
        Row
      </button>
      <button type="button" onClick={() => write({}, true)}>
        Own close
      </button>
      <Link to="/money" search={{} as never}>
        Plain page
      </Link>
    </>
  )
}

/** A sheet over the page, open while `task` is in the address. */
function TaskSheet() {
  const write = useWrite()
  const { task } = usePage()
  const [note, setNote] = useState("")
  return (
    <FormSheet
      open={Boolean(task)}
      onOpenChange={(open) => {
        if (!open) write({}, true)
      }}
      title="Record expense"
      footer={null}
      dirty={note !== ""}
    >
      <input
        aria-label="Note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <button
        type="button"
        onClick={() => {
          setNote("")
          write({}, true)
        }}
      >
        Save
      </button>
      <Moves />
    </FormSheet>
  )
}

const HeldSheet = () => (
  <HeldByAddress keys={["task"]}>
    <TaskSheet />
  </HeldByAddress>
)

/** The same sheet where nothing said what holds it. */
const UntoldSheet = () => <TaskSheet />

/** A new record's page beside a page that still works. */
function HeldPeek() {
  const write = useWrite()
  const { task, row } = usePage()
  const [note, setNote] = useState("")
  return (
    <HeldByAddress keys={["row"]}>
      <HeldByAddress keys={["task", undefined]}>
        {row ? <p>Record {row}</p> : null}
        {task && !row ? (
          <DatabasePeek
            label="New account"
            noun="account"
            currentId="new"
            onClose={() => write({}, true)}
            dirty={note !== ""}
          >
            <input
              aria-label="Note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <button
              type="button"
              onClick={() => {
                setNote("")
                write({ row: "r9" }, true)
              }}
            >
              Save
            </button>
          </DatabasePeek>
        ) : null}
        <Moves />
      </HeldByAddress>
    </HeldByAddress>
  )
}

/** A record under correction, with a half-filled sheet over it. */
function CorrectionUnderSheet() {
  const { row } = usePage()
  const guard = useLeaveGuard({
    when: true,
    allows: (_pathname, next) => next.search.row === row,
  })
  return (
    <HeldByAddress keys={["row", "task"]}>
      <TaskSheet />
      <LeaveGuardDialog guard={guard} />
    </HeldByAddress>
  )
}

/** The app's own blocker around the page, as the shell mounts it. */
function SheetInShell() {
  useRetainedPostingBlocker()
  return <HeldSheet />
}

let history: ReturnType<typeof createBrowserHistory> | undefined
afterEach(() => history?.destroy())

/**
 * Opens each address as its own entry of the browser's history: only the
 * real one can refuse Back.
 */
async function openPage(Page: () => ReactNode, entries: readonly string[]) {
  window.history.pushState(null, "", entries[0])
  history = createBrowserHistory()
  for (const entry of entries.slice(1)) history.push(entry)
  history.flush()
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/money",
        component: Page,
      }),
    ]),
    history,
  })
  render(<RouterProvider router={router as never} />)
  const user = userEvent.setup()
  const note = await screen.findByLabelText("Note")
  // A sheet focuses its first field just after it opens.
  await rest()
  return {
    user,
    note,
    back: () => act(() => window.history.back()),
    address: () => router.state.location.searchStr,
  }
}

const asked = () =>
  screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })
const press = (name: string) =>
  screen.getByText(name, { selector: "button, a" })
const gone = () =>
  waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
/** Long enough for a late question to show. */
const rest = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 60)))

const TASK = ["/money", "/money?task=expense"]

describe.each([
  ["a sheet over the page", HeldSheet],
  ["a new record's page", HeldPeek],
])("%s held by the address", (_name, Page) => {
  it("asks when Back would close it, and Keep editing puts it back", async () => {
    const { user, note, back, address } = await openPage(Page, TASK)
    await user.type(note, "125")
    back()
    await asked()
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    await gone()
    expect(address()).toBe("?task=expense")
    expect(screen.getByLabelText("Note")).toHaveValue("125")
    await waitFor(() => expect(screen.getByLabelText("Note")).toHaveFocus())

    back()
    await asked()
    await user.keyboard("{Escape}")
    await gone()
    expect(address()).toBe("?task=expense")
    await waitFor(() => expect(screen.getByLabelText("Note")).toHaveFocus())

    back()
    await asked()
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await waitFor(() => expect(address()).toBe(""))
    await rest()
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("asks when a link opens another one in its place", async () => {
    const { user, note, address } = await openPage(Page, TASK)
    await user.type(note, "125")
    await user.click(press("Other task"))
    await asked()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    await gone()
    expect(address()).toBe("?task=expense")
    await waitFor(() => expect(press("Other task")).toHaveFocus())

    await user.click(press("Other task"))
    await asked()
    await user.keyboard("{Escape}")
    await gone()
    expect(address()).toBe("?task=expense")
    expect(screen.getByLabelText("Note")).toHaveValue("125")
    await waitFor(() => expect(press("Other task")).toHaveFocus())
  })

  it("does not ask about a search, filter or tab", async () => {
    const { user, note, back, address } = await openPage(Page, TASK)
    await user.type(note, "125")
    await user.click(press("Filter"))
    await waitFor(() => expect(address()).toContain("q=a"))
    back()
    await waitFor(() => expect(address()).toBe("?task=expense"))
    await rest()
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByLabelText("Note")).toHaveValue("125")
  })

  it("goes back without asking when nothing was typed", async () => {
    const { back, address } = await openPage(Page, TASK)
    back()
    await waitFor(() => expect(address()).toBe(""))
    await rest()
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })
})

it("takes the app's own replace of a covering sheet as its close or save", async () => {
  const { user, note, address } = await openPage(HeldSheet, TASK)
  await user.type(note, "125")
  await user.click(press("Own close"))
  await waitFor(() => expect(address()).toBe(""))
  await rest()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("does not ask when a save clears the values and drops the address value", async () => {
  const { user, note, address } = await openPage(HeldSheet, TASK)
  await user.type(note, "125")
  await user.click(press("Save"))
  await waitFor(() => expect(address()).toBe(""))
  await rest()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("asks once when a row takes the place of a half-filled new record", async () => {
  const { user, note, address } = await openPage(HeldPeek, TASK)
  await user.type(note, "Petty cash")
  await user.click(press("Row"))
  await asked()
  await user.click(screen.getByRole("button", { name: "Discard" }))
  expect(await screen.findByText("Record r2")).toBeInTheDocument()
  expect(address()).toContain("row=r2")
  await rest()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("does not ask when a new record's save opens the saved record", async () => {
  const { user, note, address } = await openPage(HeldPeek, TASK)
  await user.type(note, "Petty cash")
  await user.click(press("Save"))
  expect(await screen.findByText("Record r9")).toBeInTheDocument()
  expect(address()).toBe("?row=r9")
  await rest()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("asks once when a new record's page is closed, not again for its address", async () => {
  const { user, note, address } = await openPage(HeldPeek, TASK)
  await user.type(note, "Petty cash")
  await user.click(screen.getByRole("button", { name: "Close" }))
  await asked()
  await user.click(screen.getByRole("button", { name: "Discard" }))
  await waitFor(() => expect(address()).toBe(""))
  await rest()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("asks once when the record under the sheet is unsaved too", async () => {
  const { user, note, back, address } = await openPage(CorrectionUnderSheet, [
    "/money",
    "/money?row=r1&task=return",
  ])
  await user.type(note, "1")
  back()
  await asked()
  expect(screen.getAllByRole("alertdialog")).toHaveLength(1)
  await user.click(screen.getByRole("button", { name: "Discard" }))
  await waitFor(() => expect(address()).toBe(""))
  await rest()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("never offers Discard while a posting is kept for its retry", async () => {
  const { user, note, back, address } = await openPage(SheetInShell, TASK)
  await user.type(note, "125")
  const release = registerRetainedPosting(() => true)
  back()
  await rest()
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(address()).toBe("?task=expense")
  release()
  back()
  await asked()
  expect(screen.getAllByRole("alertdialog")).toHaveLength(1)
})

it("does not ask on the same page where no address value is named", async () => {
  const { user, note, back, address } = await openPage(UntoldSheet, TASK)
  await user.type(note, "125")
  back()
  await waitFor(() => expect(address()).toBe(""))
  await rest()
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it("gives the keyboard to the open sheet when what held it is gone", async () => {
  const { user, note } = await openPage(HeldPeek, TASK)
  await user.type(note, "125")
  const palette = document.createElement("input")
  document.body.append(palette)
  palette.focus()
  act(() => press("Plain page").click())
  await asked()
  palette.remove()
  await user.click(screen.getByRole("button", { name: "Keep editing" }))
  await gone()
  await waitFor(() =>
    expect(screen.getByLabelText("New account")).toContainElement(
      document.activeElement as HTMLElement
    )
  )
})
