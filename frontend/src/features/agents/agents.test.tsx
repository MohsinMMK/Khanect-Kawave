import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useNavigate,
  useSearch,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"

import {
  AgentChatAside,
  AgentChatProvider,
  useAgentChatController,
} from "./agent-chat-provider"
import { AgentComposer } from "./agent-composer"
import type { Agent, AgentChatSummary, AgentMessage } from "./agents-api"
import { AgentsPage } from "./agents-page"
import { ChatHistoryPage } from "./chat-history-page"
import { CreateAgentDialog } from "./create-agent-dialog"

const FIXED_REPLY =
  "The Shop helper isn't connected yet. Your message is saved."

/** A small stand-in for the agents endpoints, kept in memory. */
const server = vi.hoisted(() => ({
  agents: [] as Agent[],
  chats: [] as Array<AgentChatSummary & { messages: AgentMessage[] }>,
  canManage: true,
  missing: false,
  requests: [] as Array<{ method: string; path: string; body: unknown }>,
}))

vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>()
  const reply = (text: string, at: string): AgentMessage[] => [
    { id: `m-${at}-u`, role: "user", text, created_at: at },
    { id: `m-${at}-a`, role: "assistant", text: FIXED_REPLY, created_at: at },
  ]
  const summary = ({ messages, ...chat }: (typeof server.chats)[number]) => ({
    ...chat,
    message_count: messages.length,
  })
  return {
    ...actual,
    apiRequest: vi.fn(
      async (
        method: string,
        path: string,
        options: { body?: Record<string, unknown> } = {}
      ) => {
        server.requests.push({ method, path, body: options.body })
        if (server.missing)
          throw new actual.ApiRequestError("Not found", 404, "not_found")
        const url = new URL(path, "http://shop.test")
        if (method === "GET" && url.pathname === "/api/agents") {
          return {
            agents: server.agents,
            settings: { keep_days: 90, allowed_roles: ["owner"], version: 1 },
            can_manage: server.canManage,
          }
        }
        if (method === "POST" && url.pathname === "/api/agents") {
          const agent: Agent = {
            ...(options.body as unknown as Agent),
            id: `agent-${server.agents.length + 1}`,
            is_default: false,
            position: server.agents.length,
            version: 1,
            archived_at: null,
          }
          server.agents.push(agent)
          return agent
        }
        if (method === "GET" && url.pathname === "/api/agent-chats") {
          const agent = url.searchParams.get("agent")
          const q = url.searchParams.get("q")?.toLowerCase()
          return {
            chats: server.chats
              .filter((chat) => !agent || chat.agent_id === agent)
              .filter((chat) => !q || chat.title.toLowerCase().includes(q))
              .map(summary),
            next_cursor: null,
          }
        }
        if (method === "POST" && url.pathname === "/api/agent-chats") {
          const at = new Date().toISOString()
          const text = String(options.body?.text)
          const chat = {
            id: `chat-${server.chats.length + 1}`,
            agent_id: String(options.body?.agent_id),
            title: text,
            last_message_at: at,
            message_count: 2,
            favourite: false,
            messages: reply(text, at),
          }
          server.chats.unshift(chat)
          return { chat: summary(chat), messages: chat.messages }
        }
        const one = /^\/api\/agent-chats\/([^/]+)(\/messages)?$/.exec(
          url.pathname
        )
        const chat = one && server.chats.find((entry) => entry.id === one[1])
        if (chat && method === "GET" && !one?.[2])
          return { chat: summary(chat), messages: chat.messages }
        if (chat && method === "POST" && one?.[2]) {
          chat.messages.push(
            ...reply(String(options.body?.text), new Date().toISOString())
          )
          return undefined
        }
        throw new actual.ApiRequestError("Not found", 404, "not_found")
      }
    ),
  }
})

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: {
      id: "1",
      username: "sara",
      role: "owner",
      identity: {
        kind: "managed",
        email: "owner@example.test",
        email_verified: true,
        display_name: "Sara Ali",
      },
    } as AuthUser,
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
    can_read: ["sales", "stock"],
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

// The tone's segmented control measures itself; jsdom has no ResizeObserver.
class QuietResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", QuietResizeObserver)
  server.agents = [agent()]
  server.chats = []
  server.canManage = true
  server.missing = false
  server.requests = []
})

/** The shop app in miniature: the chat provider around the pages. */
function renderApp(path = "/agents") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  function Shell() {
    const control = useAgentChatController("shop-1:1", false)
    return (
      <AgentChatProvider value={control}>
        <main>
          <Outlet />
        </main>
        <AgentChatAside control={control} />
      </AgentChatProvider>
    )
  }
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Shell />
      </QueryClientProvider>
    ),
  })
  const agentsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/agents",
    validateSearch: (search: Record<string, unknown>) => ({
      agent: typeof search.agent === "string" ? search.agent : undefined,
      chat: typeof search.chat === "string" ? search.chat : undefined,
    }),
    component: function AgentsRoute() {
      const search = useSearch({ strict: false }) as {
        agent?: string
        chat?: string
      }
      const navigate = useNavigate()
      return (
        <>
          <AgentsPage
            agentId={search.agent}
            chatId={search.chat}
            onOpen={(next) =>
              void navigate({
                to: "/agents",
                search: { agent: next.agent, chat: next.chat },
              })
            }
          />
          <Link to={"/sales" as never}>Go to sales</Link>
        </>
      )
    },
  })
  const historyRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/agents/history",
    validateSearch: (search: Record<string, unknown>) => ({
      agent: typeof search.agent === "string" ? search.agent : undefined,
      q: typeof search.q === "string" ? search.q : undefined,
    }),
    component: function HistoryRoute() {
      const search = useSearch({ strict: false }) as {
        agent?: string
        q?: string
      }
      const navigate = useNavigate()
      return (
        <ChatHistoryPage
          agentId={search.agent ?? ""}
          query={search.q ?? ""}
          onFilterChange={(next) =>
            void navigate({
              to: "/agents/history",
              search: (previous: { agent?: string; q?: string }) => ({
                agent:
                  next.agent === undefined
                    ? previous.agent
                    : next.agent || undefined,
                q: next.q === undefined ? previous.q : next.q || undefined,
              }),
              replace: true,
            })
          }
        />
      )
    },
  })
  const salesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/sales",
    component: () => <p>Sales body</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([agentsRoute, historyRoute, salesRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(<RouterProvider router={router} />)
  return { router }
}

describe("AgentComposer", () => {
  it("sends on Enter, keeps Shift+Enter as a new line, and clears after", async () => {
    const user = userEvent.setup()
    const onSend = vi.fn(async () => undefined)
    render(<AgentComposer agentName="Shop helper" onSend={onSend} />)
    const box = screen.getByRole("textbox", { name: "Message Shop helper" })
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled()
    await user.type(box, "Who owes us{Shift>}{Enter}{/Shift}money?")
    expect(onSend).not.toHaveBeenCalled()
    expect(box).toHaveValue("Who owes us\nmoney?")
    await user.keyboard("{Enter}")
    expect(onSend).toHaveBeenCalledWith("Who owes us\nmoney?")
    await waitFor(() => expect(box).toHaveValue(""))
  })
})

describe("Agents page", () => {
  it("shows a calm empty state while agents are not on this server", async () => {
    server.missing = true
    renderApp()
    expect(
      await screen.findByText("Agents will appear here")
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("greets the person and sends a message that opens beside the page with the saved reply", async () => {
    const user = userEvent.setup()
    renderApp()
    expect(
      await screen.findByRole("heading", { level: 2, name: /Sara/ })
    ).toBeInTheDocument()
    const box = screen.getByRole("textbox", { name: "Message Shop helper" })
    expect(box).toHaveAttribute("aria-keyshortcuts", "/")
    await user.type(box, "Best sellers this week{Enter}")

    const panel = await screen.findByRole("complementary", {
      name: /Shop helper/,
    })
    const log = await within(panel).findByRole("log")
    expect(within(log).getByText("Best sellers this week")).toBeInTheDocument()
    expect(within(log).getByText(FIXED_REPLY)).toBeInTheDocument()
    expect(server.requests).toContainEqual(
      expect.objectContaining({
        method: "POST",
        path: "/api/agent-chats",
        body: expect.objectContaining({
          agent_id: "helper",
          text: "Best sellers this week",
          idempotency_key: expect.any(String),
        }),
      })
    )
  })

  it("keeps the side chat open while moving to another page", async () => {
    const user = userEvent.setup()
    const { router } = renderApp()
    const box = await screen.findByRole("textbox", {
      name: "Message Shop helper",
    })
    await user.type(box, "Hello{Enter}")
    await screen.findByRole("complementary", { name: /Shop helper/ })

    await user.click(screen.getByRole("link", { name: "Go to sales" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/sales"))
    expect(screen.getByText("Sales body")).toBeInTheDocument()
    const panel = screen.getByRole("complementary", { name: /Shop helper/ })
    expect(within(panel).getByText(FIXED_REPLY)).toBeInTheDocument()

    await user.click(within(panel).getByRole("button", { name: "Close chat" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: /Shop helper/ })
      ).toBeNull()
    )
  })

  it("hides Add agent and Settings from people who cannot manage agents", async () => {
    server.canManage = false
    const user = userEvent.setup()
    renderApp()
    await screen.findByRole("textbox", { name: "Message Shop helper" })
    expect(screen.queryByRole("button", { name: "Add agent" })).toBeNull()
    // The agent's settings live in More, beside Chat history.
    await user.click(screen.getByRole("button", { name: "More for Agents" }))
    await screen.findByRole("menuitem", { name: "Chat history" })
    expect(
      screen.queryByRole("menuitem", { name: "Settings for Shop helper" })
    ).toBeNull()
  })
})

describe("Create agent", () => {
  it("walks five steps, checks the name and what it reads, then creates it", async () => {
    const user = userEvent.setup()
    const onCreated = vi.fn()
    const queryClient = new QueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <CreateAgentDialog
          open
          onOpenChange={() => undefined}
          agents={server.agents}
          onCreated={onCreated}
        />
      </QueryClientProvider>
    )
    const progress = await screen.findByRole("progressbar", {
      name: "Create agent steps",
    })
    expect(progress).toHaveAttribute("aria-valuetext", "Step 1 of 5")

    await user.click(screen.getByRole("button", { name: "Next: what it does" }))
    expect(
      await screen.findByText("Give the agent a name.")
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Name"), "shop HELPER")
    await user.click(screen.getByRole("button", { name: "Next: what it does" }))
    expect(
      screen.getByText("Another agent already has this name.")
    ).toBeInTheDocument()
    await user.clear(screen.getByLabelText("Name"))
    await user.type(screen.getByLabelText("Name"), "Stock helper")
    await user.click(screen.getByRole("button", { name: "Next: what it does" }))
    expect(progress).toHaveAttribute("aria-valuetext", "Step 2 of 5")

    await user.type(
      screen.getByLabelText("Instructions"),
      "Suggest what to reorder."
    )
    await user.click(screen.getByRole("button", { name: "Next: model" }))
    await user.click(screen.getByRole("radio", { name: /Thorough/ }))
    await user.click(
      screen.getByRole("button", { name: "Next: what it reads" })
    )

    // Nothing ticked: the step does not move on.
    await user.click(
      screen.getByRole("button", { name: "Next: how it writes" })
    )
    expect(
      screen.getByText("Tick at least one thing it can read.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("checkbox", { name: /Stock and items/ }))
    await user.click(
      screen.getByRole("button", { name: "Next: how it writes" })
    )
    expect(progress).toHaveAttribute("aria-valuetext", "Step 5 of 5")

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(progress).toHaveAttribute("aria-valuetext", "Step 4 of 5")
    await user.click(
      screen.getByRole("button", { name: "Next: how it writes" })
    )
    await user.click(screen.getByRole("button", { name: "Create agent" }))

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Stock helper" })
      )
    )
    expect(server.requests).toContainEqual(
      expect.objectContaining({
        method: "POST",
        path: "/api/agents",
        body: expect.objectContaining({
          name: "Stock helper",
          instructions: "Suggest what to reorder.",
          model: "thorough",
          can_read: ["stock"],
          idempotency_key: expect.any(String),
        }),
      })
    )
  })
})

describe("Chat history", () => {
  it("filters by agent and search, grouped by day", async () => {
    const user = userEvent.setup()
    const now = new Date().toISOString()
    server.agents = [
      agent(),
      agent({
        id: "stock",
        name: "Stock helper",
        is_default: false,
        position: 1,
      }),
    ]
    server.chats = [
      {
        id: "c1",
        agent_id: "helper",
        title: "Who owes us money",
        last_message_at: now,
        message_count: 2,
        favourite: false,
        messages: [],
      },
      {
        id: "c2",
        agent_id: "stock",
        title: "What should I reorder",
        last_message_at: now,
        message_count: 2,
        favourite: true,
        messages: [],
      },
    ]
    renderApp("/agents/history")
    expect(await screen.findByText("Who owes us money")).toBeInTheDocument()
    expect(screen.getByText("What should I reorder")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Today" })).toBeInTheDocument()

    await user.type(
      screen.getByRole("searchbox", { name: "Search chats" }),
      "reorder"
    )
    await waitFor(() =>
      expect(screen.queryByText("Who owes us money")).toBeNull()
    )
    expect(await screen.findByText("What should I reorder")).toBeInTheDocument()
    expect(server.requests).toContainEqual(
      expect.objectContaining({ path: "/api/agent-chats?q=reorder" })
    )
  })

  it("asks only for the chosen agent's chats", async () => {
    server.chats = [
      {
        id: "c1",
        agent_id: "helper",
        title: "Who owes us money",
        last_message_at: new Date().toISOString(),
        message_count: 2,
        favourite: false,
        messages: [],
      },
    ]
    renderApp("/agents/history?agent=stock")
    expect(await screen.findByText("No chats match.")).toBeInTheDocument()
    expect(server.requests).toContainEqual(
      expect.objectContaining({ path: "/api/agent-chats?agent=stock" })
    )
  })
})
