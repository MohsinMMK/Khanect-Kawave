import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import {
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vite-plus/test"

import { AppFrame } from "@/components/app-frame"
import { registerRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import { FormSheet } from "@/components/form-sheet"
import { ThemeProvider } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DatabasePeekPanel } from "@/components/ui/database"
import { useSidebar } from "@/components/ui/sidebar"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "@/lib/appearance"
import { keys } from "@/lib/query-keys"

import {
  AgentChatAside,
  AgentChatProvider,
  AskAgentProvider,
  useAgentChatController,
} from "./agent-chat-provider"
import type { Agent } from "./agents-api"
import { AgentsPage } from "./agents-page"
import { AskAgentButton } from "./ask-agent-button"

const server = vi.hoisted(() => ({
  agents: [] as Agent[],
  canManage: true,
  /** Lets a first message's save finish; it waits until a test calls it. */
  finishSave: null as (() => void) | null,
  /** How many first messages were sent. */
  sent: 0,
  /** Makes a first message's save fail. */
  failSave: false,
}))
const toast = vi.hoisted(() => ({ info: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast }))

vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>()
  const chat = {
    id: "chat-1",
    agent_id: "helper",
    title: "Who owes us money?",
    last_message_at: "2026-12-16T09:00:00Z",
    message_count: 1,
    favourite: false,
  }
  const CHAT_MESSAGES = [
    {
      id: "m1",
      role: "user",
      text: "Who owes us money?",
      created_at: chat.last_message_at,
    },
  ]
  const STOPPED = { question_id: "m1", state: "failed", code: "ai_empty" }
  return {
    ...actual,
    apiRequest: vi.fn(async (method: string, path: string) => {
      const { pathname } = new URL(path, "http://shop.test")
      if (method === "POST" && pathname === "/api/agent-chats") {
        server.sent += 1
        if (server.failSave)
          throw new actual.ApiRequestError("No", 500, "internal")
        await new Promise<void>((resolve) => (server.finishSave = resolve))
        return { chat, messages: CHAT_MESSAGES, answer: STOPPED, low: null }
      }
      if (pathname === "/api/agents")
        return {
          agents: server.agents,
          settings: { keep_days: 90, allowed_roles: ["owner"], version: 1 },
          can_manage: server.canManage,
        }
      if (pathname === "/api/agent-chats")
        return { chats: [chat], next_cursor: null }
      if (pathname === "/api/agent-chats/chat-1")
        return { chat, messages: CHAT_MESSAGES, answer: STOPPED, low: null }
      throw new actual.ApiRequestError("Not found", 404, "not_found")
    }),
  }
})

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "1", username: "sara", role: "owner" },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: "helper",
    name: "Shop helper",
    job: "Answers questions about the shop",
    colour: "#005f7a",
    model: "balanced",
    tone: "friendly",
    can_read: ["sales"],
    instructions: "",
    always_know: "",
    enabled: true,
    is_default: true,
    position: 0,
    version: 1,
    archived_at: null,
    ...overrides,
  }
}

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  })
}

class QuietResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", QuietResizeObserver)
  window.localStorage.clear()
  setWidth(1440)
  server.canManage = true
  server.finishSave = null
  server.sent = 0
  server.failSave = false
  toast.info.mockClear()
  server.agents = [
    agent(),
    agent({ id: "stock", name: "Stock watcher", is_default: false }),
    agent({ id: "off", name: "Switched off", enabled: false }),
  ]
})

function SideMenu() {
  const { state } = useSidebar()
  return <nav aria-label="Side menu" data-state={state} />
}

function SheetPage() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [saving, setSaving] = useState(false)
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        Add location
      </Button>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title="New location"
        dirty={name !== ""}
        pending={saving}
        footer={null}
      >
        <button type="button" onClick={() => setSaving(true)}>
          Save location
        </button>
        <button
          type="button"
          onClick={() => {
            setSaving(false)
            setOpen(false)
            void navigate({ to: "/agents/history" })
          }}
        >
          Finish save and go on
        </button>
        <Input
          aria-label="Location name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormSheet>
    </>
  )
}

/** The shell in miniature: the real frame, the Ask button and the agent. */
function renderFrame(path = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  function Shell() {
    const [shop, setShop] = useState(1)
    const control = useAgentChatController(`shop-${shop}:1`, false)
    return (
      <AgentChatProvider value={control}>
        <AskAgentProvider value={control.target ? null : "helper"}>
          <AppFrame
            width="19rem"
            sidebar={<SideMenu />}
            asideOpen={Boolean(control.target)}
            aside={<AgentChatAside control={control} />}
          >
            <AskAgentButton />
            <button
              type="button"
              onClick={() =>
                control.open({ agentId: "helper", chatId: "chat-1" })
              }
            >
              Open saved chat
            </button>
            <button type="button" onClick={() => setShop(shop + 1)}>
              Change shop
            </button>
            <Outlet />
          </AppFrame>
        </AskAgentProvider>
      </AgentChatProvider>
    )
  }
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <Shell />
        </ThemeProvider>
      </QueryClientProvider>
    ),
  })
  const page = (path: string, body: string) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: () => <p>{body}</p>,
    })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/",
        component: SheetPage,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/invoices",
        component: SheetPage,
      }),
      page("/customers", "Customers body"),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/agents",
        component: () => (
          <>
            <p>Agents body</p>
            <AgentsPage agentId="helper" onOpen={() => undefined} />
          </>
        ),
      }),
      page("/agents/history", "History body"),
      page("/settings/$section", "Settings body"),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(<RouterProvider router={router} />)
  return {
    router,
    /** The server's list of agents is read again. */
    readAgents: () =>
      act(() => queryClient.invalidateQueries({ queryKey: keys.agents })),
  }
}

type User = ReturnType<typeof userEvent.setup>

/** Opens the agent with Ask and waits for its message box. */
async function ask(user: User) {
  await user.click(await screen.findByRole("button", { name: "Ask" }))
  const box = await screen.findByRole(
    "textbox",
    { name: /Message/ },
    { timeout: 5000 }
  )
  await waitFor(() => expect(box).toHaveFocus())
  return box
}

/** Closes the agent and waits until the cursor is back in the page. */
async function close(user: User) {
  await user.click(screen.getByRole("button", { name: "Close chat" }))
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Ask" })).toHaveFocus()
  )
}

const dockedCard = () =>
  document.querySelector<HTMLElement>("[data-docked-agent]")
const frame = () => new Promise((done) => requestAnimationFrame(done))

describe("the agent beside the page", () => {
  it("is its own card after the page's, with the page giving up its room", async () => {
    const user = userEvent.setup()
    renderFrame()
    await ask(user)

    const card = await screen.findByRole("complementary", {
      name: "Shop helper",
    })
    const main = screen.getByRole("main")
    expect(main).not.toContainElement(card)
    expect(main.closest('[data-slot="sidebar-inset"]')).not.toContainElement(
      card
    )
    expect(
      document.querySelector('[data-slot="app-aside-space"]')
    ).toBeInTheDocument()
    expect(document.documentElement).toHaveAttribute(
      "data-docked-aside",
      "right"
    )
    expect(card).toHaveClass("no-print")
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("docks on the left in a right-to-left language", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, language: "ar" })
    )
    renderFrame()
    await user.click(await screen.findByRole("button", { name: "اسأل" }))
    expect(document.documentElement).toHaveAttribute(
      "data-docked-aside",
      "left"
    )
  })

  it("folds the side menu to its icons only where both do not fit", async () => {
    const user = userEvent.setup()
    setWidth(1100)
    renderFrame()
    const menu = await screen.findByRole("navigation", { name: "Side menu" })
    expect(menu).toHaveAttribute("data-state", "expanded")
    await ask(user)
    expect(menu).toHaveAttribute("data-state", "collapsed")
    await user.click(screen.getByRole("button", { name: "Close chat" }))
    expect(menu).toHaveAttribute("data-state", "expanded")

    cleanup()
    setWidth(1280)
    renderFrame()
    await ask(user)
    expect(
      screen.getByRole("navigation", { name: "Side menu" })
    ).toHaveAttribute("data-state", "expanded")
  })

  it("is a full-screen drawer below 1024px and leaves the page its width", async () => {
    const user = userEvent.setup()
    setWidth(1023)
    renderFrame()
    await ask(user)

    const drawer = screen.getByRole("dialog", { name: "Shop helper" })
    expect(dockedCard()).toBeNull()
    expect(document.querySelector('[data-slot="app-aside-space"]')).toBeNull()
    expect(document.documentElement).not.toHaveAttribute("data-docked-aside")

    await user.click(within(drawer).getByRole("button", { name: "Close chat" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ask" })).toHaveFocus()
    )
  })

  it("closes back to the Ask button", async () => {
    const user = userEvent.setup()
    renderFrame()
    await ask(user)
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Close chat" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ask" })).toHaveFocus()
    )
    expect(dockedCard()).toBeNull()
    expect(document.documentElement).not.toHaveAttribute("data-docked-aside")
  })
})

describe("the agent's header", () => {
  it("switches agent, offering only the ones switched on", async () => {
    const user = userEvent.setup()
    renderFrame()
    await ask(user)

    await user.click(screen.getByRole("button", { name: "Shop helper" }))
    expect(
      (await screen.findAllByRole("menuitemradio")).map(
        (item) => item.textContent
      )
    ).toEqual(["Shop helper", "Stock watcher"])
    expect(
      screen.getByRole("menuitemradio", { name: "Shop helper" })
    ).toBeChecked()
    expect(
      screen.getByRole("menuitem", { name: "All agent settings" })
    ).toHaveAttribute("href", "/settings/agents")

    await user.click(
      screen.getByRole("menuitemradio", { name: "Stock watcher" })
    )
    expect(
      await screen.findByRole("complementary", { name: "Stock watcher" })
    ).toBeInTheDocument()
  })

  it("keeps agent settings from people who cannot change them", async () => {
    server.canManage = false
    const user = userEvent.setup()
    renderFrame()
    await ask(user)
    await user.click(screen.getByRole("button", { name: "Shop helper" }))
    await screen.findByRole("menuitem", { name: "Open full width" })
    expect(
      screen.queryByRole("menuitem", { name: "All agent settings" })
    ).toBeNull()
  })

  it("starts a new chat, and offers Favourite only on a saved one", async () => {
    const user = userEvent.setup()
    renderFrame()
    await user.click(
      await screen.findByRole("button", { name: "Open saved chat" })
    )
    const card = await screen.findByRole(
      "complementary",
      { name: "Shop helper" },
      { timeout: 5000 }
    )
    expect(
      await within(card).findByRole("button", { name: /favourite/i })
    ).toBeInTheDocument()

    await user.click(within(card).getByRole("button", { name: "New chat" }))
    await waitFor(() =>
      expect(
        within(card).queryByRole("button", { name: /favourite/i })
      ).toBeNull()
    )
    await waitFor(() =>
      expect(
        within(card).getByRole("textbox", { name: /Message/ })
      ).toHaveFocus()
    )
  })

  it("opens the history beside the open agent, and full width instead of it", async () => {
    const user = userEvent.setup()
    const { router } = renderFrame()
    await ask(user)
    await user.click(
      within(dockedCard()!).getByRole("link", { name: "Chat history" })
    )
    expect(await screen.findByText("History body")).toBeInTheDocument()
    expect(dockedCard()).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Shop helper" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Open full width" })
    )
    expect(await screen.findByText("Agents body")).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ agent: "helper" })
    await waitFor(() => expect(dockedCard()).toBeNull())
  })
})

describe("a side sheet beside the docked agent", () => {
  it("asks once before a chat link leaves what is typed in the sheet", async () => {
    const user = userEvent.setup()
    const { router } = renderFrame()
    await ask(user)
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await user.type(await screen.findByLabelText("Location name"), "Souq")
    const history = within(dockedCard()!).getByRole("link", {
      name: "Chat history",
    })
    await user.click(history)
    const question = { name: "Discard unsaved changes?" }
    await screen.findByRole("alertdialog", question)
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(router.state.location.pathname).toBe("/")
    expect(screen.getByLabelText("Location name")).toHaveValue("Souq")

    await user.click(history)
    await screen.findByRole("alertdialog", question)
    await user.click(screen.getByRole("button", { name: "Discard" }))
    expect(await screen.findByText("History body")).toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("closes for Open full width only once the move happens", async () => {
    const user = userEvent.setup()
    const { router } = renderFrame()
    await user.type(await ask(user), "Half a question")
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await user.type(await screen.findByLabelText("Location name"), "Souq")
    const openFull = async () => {
      await user.click(
        within(dockedCard()!).getByRole("button", { name: "Shop helper" })
      )
      await user.click(
        await screen.findByRole("menuitem", { name: "Open full width" })
      )
      await screen.findByRole("alertdialog", {
        name: "Discard unsaved changes?",
      })
    }
    await openFull()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(router.state.location.pathname).toBe("/")
    expect(
      within(dockedCard()!).getByRole("textbox", { name: /Message/ })
    ).toHaveTextContent("Half a question")

    await openFull()
    await user.click(screen.getByRole("button", { name: "Discard" }))
    expect(await screen.findByText("Agents body")).toBeInTheDocument()
    await waitFor(() => expect(dockedCard()).toBeNull())
    // The unsent words moved to the page's own box.
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: /Message/ })
      ).toHaveTextContent("Half a question")
    )
  })

  it("clears a message that was not sent for New chat and keeps its words", async () => {
    const user = userEvent.setup()
    server.failSave = true
    renderFrame()
    await user.type(await ask(user), "Hello{Enter}")
    const card = within(dockedCard()!)
    expect(await card.findByText("Not sent")).toBeInTheDocument()
    await user.click(card.getByRole("button", { name: "New chat" }))
    await waitFor(() => expect(card.queryByText("Not sent")).toBeNull())
    expect(card.getByRole("textbox", { name: /Message/ })).toHaveTextContent(
      /^Hello$/
    )
  })

  it("stays for a later move to the same page that the agent did not start", async () => {
    const user = userEvent.setup()
    const { router } = renderFrame()
    await ask(user)
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await user.type(await screen.findByLabelText("Location name"), "Souq")
    await user.click(
      within(dockedCard()!).getByRole("button", { name: "Shop helper" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Open full width" })
    )
    await screen.findByRole("alertdialog")
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await user.clear(screen.getByLabelText("Location name"))
    await act(async () => void router.navigate({ to: "/agents" as never }))
    expect(await screen.findByText("Agents body")).toBeInTheDocument()
    expect(dockedCard()).toBeInTheDocument()
  })

  it("stays put with a word why while the sheet is saving", async () => {
    const user = userEvent.setup()
    const { router } = renderFrame()
    const box = await ask(user)
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await user.type(await screen.findByLabelText("Location name"), "Souq")
    await user.click(screen.getByRole("button", { name: "Save location" }))
    const still = "Still saving. Try again in a moment."

    await user.click(
      within(dockedCard()!).getByRole("link", { name: "Chat history" })
    )
    expect(toast.info).toHaveBeenLastCalledWith(still, expect.anything())
    await user.click(box)
    await user.type(box, "/")
    await user.click(await screen.findByRole("option", { name: "Customers" }))
    expect(toast.info).toHaveBeenCalledTimes(2)
    await act(frame)
    expect(router.state.location.pathname).toBe("/")
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByLabelText("Location name")).toHaveValue("Souq")

    // The form's own move after its save goes ahead, and so do links then.
    await user.click(
      screen.getByRole("button", { name: "Finish save and go on" })
    )
    expect(await screen.findByText("History body")).toBeInTheDocument()
    await user.click(box)
    await user.type(box, "/")
    await user.click(await screen.findByRole("option", { name: "Customers" }))
    expect(await screen.findByText("Customers body")).toBeInTheDocument()
    expect(toast.info).toHaveBeenCalledTimes(2)
  })

  it("leaves a save that could not be confirmed to its own words", async () => {
    const user = userEvent.setup()
    const { router } = renderFrame()
    await ask(user)
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await user.click(
      await screen.findByRole("button", { name: "Save location" })
    )
    onTestFinished(registerRetainedPosting(() => true))
    await user.click(
      within(dockedCard()!).getByRole("link", { name: "Chat history" })
    )
    // The shell's blocker (`useRetainedPostingBlocker`) stops and explains
    // this move; here, without it, the move goes on.
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/agents/history")
    )
    expect(toast.info).not.toHaveBeenCalled()
  })

  it("keeps the sheet when the page picked in the list is already open", async () => {
    const user = userEvent.setup()
    const { router } = renderFrame("/invoices?status=open")
    const box = await ask(user)
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await user.type(await screen.findByLabelText("Location name"), "Souq")
    await user.click(box)
    await user.type(box, "/")
    await user.click(await screen.findByRole("option", { name: "Invoices" }))
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull())
    expect(router.state.location.search).toEqual({ status: "open" })
    expect(screen.getByLabelText("Location name")).toHaveValue("Souq")
    expect(dockedCard()).toBeInTheDocument()
  })

  async function openBoth(user: User) {
    renderFrame()
    const box = await ask(user)
    const opener = screen.getByRole("button", { name: "Add location" })
    await user.click(opener)
    const sheet = await screen.findByRole("dialog", { name: "New location" })
    await act(frame)
    return { box, opener, sheet }
  }

  it("leaves the agent in reach and the page out of it", async () => {
    const user = userEvent.setup()
    const { box, sheet } = await openBoth(user)

    expect(sheet.contains(document.activeElement)).toBe(true)
    const card = dockedCard()!
    expect(card.closest("[inert]")).toBeNull()
    expect(card.closest('[aria-hidden="true"]')).toBeNull()
    expect(
      screen.getByRole("main", { hidden: true }).closest("[inert]")
    ).not.toBeNull()
    expect(screen.getByLabelText("Side menu").closest("[inert]")).not.toBeNull()

    await user.type(screen.getByLabelText("Location name"), "Pearl")
    await user.click(box)
    await user.type(box, "Who owes us?")
    expect(box).toHaveTextContent("Who owes us?")
    expect(sheet).toBeInTheDocument()
    expect(screen.getByLabelText("Location name")).toHaveValue("Pearl")
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("keeps Escape in the agent from closing the sheet", async () => {
    const user = userEvent.setup()
    const { box, opener, sheet } = await openBoth(user)
    box.focus()
    fireEvent.keyDown(box, { key: "Escape" })
    await act(frame)
    expect(sheet).toBeInTheDocument()
    expect(sheet).not.toHaveAttribute("data-closed")

    // From the sheet, Escape closes it and gives the page back.
    screen.getByLabelText("Location name").focus()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(sheet).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    expect(document.querySelector("[inert]")).toBeNull()
    expect(dockedCard()).toBeInTheDocument()
  })

  it("gives focus to the sheet when the agent closes over it", async () => {
    const user = userEvent.setup()
    const { sheet } = await openBoth(user)
    await user.click(screen.getByRole("button", { name: "Close chat" }))
    await waitFor(() =>
      expect(sheet.contains(document.activeElement)).toBe(true)
    )
    expect(sheet).toBeInTheDocument()
    expect(document.querySelector("[inert]")).toBeNull()
  })

  it("behaves as before with no agent docked", async () => {
    const user = userEvent.setup()
    renderFrame()
    const opener = await screen.findByRole("button", { name: "Add location" })
    await user.click(opener)
    const sheet = await screen.findByRole("dialog", { name: "New location" })
    await act(frame)
    expect(document.querySelector("[inert]")).toBeNull()
    expect(document.documentElement).not.toHaveAttribute("data-docked-aside")
    expect(
      screen.getByRole("main", { hidden: true }).closest('[aria-hidden="true"]')
    ).not.toBeNull()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(sheet).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
  })
})

describe("saving the first message of a new chat", () => {
  const messageBox = () => screen.getByRole("textbox", { name: /Message/ })
  async function send(user: User) {
    const box = await ask(user)
    await user.type(box, "Who owes us money?{Enter}")
    await waitFor(() => expect(server.finishSave).not.toBeNull())
    return box
  }
  const finishSave = () => act(async () => server.finishSave?.())

  it("keeps the box, the words typed meanwhile and the cursor", async () => {
    const user = userEvent.setup()
    renderFrame()
    const box = await send(user)
    await user.type(box, " And who pays late?")
    await finishSave()
    // Saved: the chat now has a favourite to give.
    expect(
      await within(dockedCard()!).findByRole("button", { name: /favourite/i })
    ).toBeInTheDocument()
    expect(messageBox()).toBe(box)
    expect(box).toHaveTextContent(/^And who pays late\?$/)
    expect(box).toHaveFocus()
  })

  it("leaves the cursor in a field of the page", async () => {
    const user = userEvent.setup()
    renderFrame()
    await send(user)
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await screen.findByRole("dialog", { name: "New location" })
    await act(frame)
    const field = screen.getByLabelText("Location name")
    await user.type(field, "Pea")
    await finishSave()
    await within(dockedCard()!).findByRole("button", { name: /favourite/i })
    expect(field).toHaveFocus()
    await user.keyboard("rl")
    expect(field).toHaveValue("Pearl")
  })

  it("does not take over another agent the person went on to", async () => {
    const user = userEvent.setup()
    renderFrame()
    await send(user)
    await user.click(screen.getByRole("button", { name: "Shop helper" }))
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Stock watcher" })
    )
    const box = await screen.findByRole("textbox", {
      name: "Message Stock watcher",
    })
    await user.type(box, "Draft for stock")
    await finishSave()
    await act(frame)
    expect(box).toBeInTheDocument()
    expect(box).toHaveTextContent("Draft for stock")
    expect(within(dockedCard()!).queryByRole("log")).toBeNull()
  })

  it("goes on in a panel closed and opened again meanwhile", async () => {
    const user = userEvent.setup()
    renderFrame()
    const typed = await send(user)
    await user.type(typed, " And who pays late?")
    await close(user)
    const box = await ask(user)
    // Still on its way, so it cannot be sent a second time.
    expect(within(dockedCard()!).getByRole("log")).toHaveTextContent("Sending")
    await user.keyboard("{Enter}")
    expect(server.sent).toBe(1)
    await finishSave()
    expect(
      await within(dockedCard()!).findByRole("button", { name: /favourite/i })
    ).toBeInTheDocument()
    expect(box).toHaveTextContent(/^And who pays late\?$/)
    expect(box).toHaveFocus()
  })

  it("stays closed once the person closed it", async () => {
    const user = userEvent.setup()
    renderFrame()
    await send(user)
    await user.click(screen.getByRole("button", { name: "Close chat" }))
    await finishSave()
    await act(frame)
    expect(dockedCard()).toBeNull()
    const box = await ask(user)
    expect(within(dockedCard()!).queryByRole("log")).toBeNull()
    expect(box).toBeEmptyDOMElement()
  })
})

describe("words that were not sent", () => {
  const messageBox = () =>
    within(dockedCard()!).getByRole("textbox", { name: /Message/ })
  const pick = async (user: User, from: string, to: string) => {
    await user.click(screen.getByRole("button", { name: from }))
    await user.click(await screen.findByRole("menuitemradio", { name: to }))
    await screen.findByRole("textbox", { name: `Message ${to}` })
  }

  it("are back after Close", async () => {
    const user = userEvent.setup()
    renderFrame()
    await user.type(await ask(user), "Who owes us?")
    await close(user)
    expect(await ask(user)).toHaveTextContent(/^Who owes us\?$/)
  })

  it("stay with their agent and their chat", async () => {
    const user = userEvent.setup()
    renderFrame()
    await user.type(await ask(user), "For the helper")
    await pick(user, "Shop helper", "Stock watcher")
    expect(messageBox()).toBeEmptyDOMElement()
    await user.type(messageBox(), "For stock")
    await pick(user, "Stock watcher", "Shop helper")
    expect(messageBox()).toHaveTextContent(/^For the helper$/)

    await user.click(screen.getByRole("button", { name: "Open saved chat" }))
    await within(dockedCard()!).findByRole("log")
    expect(messageBox()).toBeEmptyDOMElement()
    await user.type(messageBox(), "For the saved chat")
    await user.click(screen.getByRole("button", { name: "New chat" }))
    await waitFor(() =>
      expect(messageBox()).toHaveTextContent(/^For the helper$/)
    )
    await user.click(screen.getByRole("button", { name: "Open saved chat" }))
    await waitFor(() =>
      expect(messageBox()).toHaveTextContent(/^For the saved chat$/)
    )
  })

  it("are back with the message that failed", async () => {
    const user = userEvent.setup()
    server.failSave = true
    renderFrame()
    await user.type(await ask(user), "Hello{Enter}")
    await screen.findByText("Not sent")
    await close(user)
    expect(await ask(user)).toHaveTextContent(/^Hello$/)
    expect(screen.getByText("Not sent")).toBeInTheDocument()
  })

  it("are forgotten when the shop or the person changes", async () => {
    const user = userEvent.setup()
    renderFrame()
    await user.type(await ask(user), "Who owes us?")
    await user.click(screen.getByRole("button", { name: "Change shop" }))
    expect(dockedCard()).toBeNull()
    expect(await ask(user)).toBeEmptyDOMElement()
  })
})

describe("an agent that is gone while its chat is open", () => {
  const switchOff = () => {
    server.agents = server.agents.map((entry) =>
      entry.id === "helper" ? { ...entry, enabled: false } : entry
    )
  }

  it("says so and gives the cursor back to the Ask button", async () => {
    const user = userEvent.setup()
    const { readAgents } = renderFrame()
    await ask(user)
    switchOff()
    await readAgents()
    await waitFor(() => expect(dockedCard()).toBeNull())
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(
      "Shop helper was switched off.",
      expect.anything()
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ask" })).toHaveFocus()
    )
  })

  it("waits for the Ask button when the browser draws before the chat closes", async () => {
    const user = userEvent.setup()
    const { readAgents } = renderFrame()
    await ask(user)
    // The next frame comes at once, ahead of the close being drawn.
    const frames = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        queueMicrotask(() => callback(performance.now()))
        return 0
      })
    switchOff()
    await readAgents()
    await waitFor(() => expect(dockedCard()).toBeNull())
    frames.mockRestore()
    expect(screen.getByRole("button", { name: "Ask" })).toHaveFocus()
  })

  it("gives the cursor to the sheet open beside it", async () => {
    const user = userEvent.setup()
    const { readAgents } = renderFrame()
    const box = await ask(user)
    await user.click(screen.getByRole("button", { name: "Add location" }))
    const sheet = await screen.findByRole("dialog", { name: "New location" })
    await act(frame)
    await user.click(box)
    server.agents = server.agents.filter(({ id }) => id !== "helper")
    await readAgents()
    await waitFor(() => expect(dockedCard()).toBeNull())
    expect(toast.info).toHaveBeenCalledWith(
      "Shop helper was removed.",
      expect.anything()
    )
    await waitFor(() =>
      expect(sheet.contains(document.activeElement)).toBe(true)
    )
  })

  it("leaves the cursor in the page where the person types", async () => {
    const user = userEvent.setup()
    server.canManage = false
    const { readAgents } = renderFrame()
    await ask(user)
    await user.click(screen.getByRole("button", { name: "Add location" }))
    const field = await screen.findByLabelText("Location name")
    await user.type(field, "Pearl")
    server.agents = server.agents.filter(({ id }) => id !== "helper")
    await readAgents()
    await waitFor(() => expect(dockedCard()).toBeNull())
    await act(frame)
    expect(field).toHaveFocus()
    expect(toast.info).toHaveBeenCalledWith(
      "Shop helper is no longer available.",
      expect.anything()
    )
  })
})

it("gives the cursor to a record open beside the table when it closes", async () => {
  const user = userEvent.setup()
  renderFrame()
  await ask(user)
  const peek = render(<DatabasePeekPanel aria-label="Adil Mirza" />)
  await user.click(screen.getByRole("button", { name: "Close chat" }))
  await waitFor(() =>
    expect(
      screen.getByRole("complementary", { name: "Adil Mirza" })
    ).toHaveFocus()
  )
  // One on its way out is no place for the cursor.
  await ask(user)
  peek.rerender(<DatabasePeekPanel aria-label="Adil Mirza" closing />)
  await user.click(screen.getByRole("button", { name: "Close chat" }))
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Ask" })).toHaveFocus()
  )
})

/** Lets a test resize the window; the app hears it as a browser would tell. */
function resizable() {
  const listeners = new Set<() => void>()
  const media = vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: false,
        media: query,
        addEventListener: (_type: string, listener: () => void) =>
          listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) =>
          listeners.delete(listener),
      }) as unknown as MediaQueryList
  )
  onTestFinished(() => media.mockRestore())
  return (width: number) =>
    act(async () => {
      setWidth(width)
      for (const listener of listeners) listener()
    })
}

it("closes the phone's drawer for the page picked in the list, open or not", async () => {
  const user = userEvent.setup()
  setWidth(390)
  const { router } = renderFrame("/invoices?status=open")
  const pick = async (name: string) => {
    const box = await ask(user)
    await user.type(box, "/")
    await user.click(await screen.findByRole("option", { name }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Shop helper" })).toBeNull()
    )
  }
  await pick("Invoices")
  expect(router.state.location.search).toEqual({ status: "open" })
  await pick("Customers")
  expect(screen.getByText("Customers body")).toBeInTheDocument()
})

it("cannot send a message twice by crossing 1024px while it is saved", async () => {
  const resize = resizable()
  const user = userEvent.setup()
  renderFrame()
  await user.type(await ask(user), "Who owes us money?{Enter}")
  await waitFor(() => expect(server.finishSave).not.toBeNull())
  await resize(900)
  const drawer = await screen.findByRole("dialog", { name: "Shop helper" })
  const box = within(drawer).getByRole("textbox", { name: /Message/ })
  await user.click(box)
  await user.keyboard("{Enter}")
  await act(frame)
  expect(server.sent).toBe(1)
  await user.type(box, " And who pays late?")
  await act(async () => server.finishSave?.())
  await within(drawer).findByRole("button", { name: /favourite/i })
  // The sent words go and the new ones stay, whichever box sent them.
  await waitFor(() => expect(box).toHaveTextContent(/^And who pays late\?$/))
  expect(server.sent).toBe(1)
})

it("keeps unsent words when the window crosses 1024px", async () => {
  const resize = resizable()
  const user = userEvent.setup()
  renderFrame()
  await user.type(await ask(user), "Who owes us?")
  await resize(900)
  const drawer = await screen.findByRole("dialog", { name: "Shop helper" })
  expect(
    within(drawer).getByRole("textbox", { name: /Message/ })
  ).toHaveTextContent("Who owes us?")
  await resize(1440)
  await waitFor(() => expect(dockedCard()).toBeInTheDocument())
  expect(
    within(dockedCard()!).getByRole("textbox", { name: /Message/ })
  ).toHaveTextContent("Who owes us?")
  // A new chat starts empty.
  await user.click(screen.getByRole("button", { name: "Open saved chat" }))
  await waitFor(() =>
    expect(
      within(dockedCard()!).getByRole("textbox", { name: /Message/ })
    ).toBeEmptyDOMElement()
  )
})
