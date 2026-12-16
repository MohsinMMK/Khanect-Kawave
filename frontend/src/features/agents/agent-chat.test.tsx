import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"

import { AgentConversation } from "./agent-chat"
import type { AgentChatLayout } from "./agent-chat-view"
import type { Agent, AgentMessage } from "./agents-api"

const REPLY = "The Shop helper isn't connected yet. Your message is saved."

/** The chat and customer endpoints, kept in memory. */
const server = vi.hoisted(() => ({
  messages: [] as AgentMessage[],
  /** How many sends fail before one works. */
  failures: 0,
  /** The message is saved, but the answer gets lost on the way back. */
  losesAnswer: false,
  posts: [] as Array<{ path: string; body: Record<string, unknown> }>,
  gets: [] as string[],
  /** A job with only its own page sees no customers. */
  job: undefined as string | undefined,
}))

vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>()
  const summary = () => ({
    id: "chat-1",
    agent_id: "helper",
    title: server.messages[0]?.text ?? "",
    last_message_at: server.messages.at(-1)?.created_at ?? "",
    message_count: server.messages.length,
    favourite: false,
  })
  const save = (text: string) => {
    const at = new Date().toISOString()
    const id = server.messages.length
    server.messages.push(
      { id: `m${id}`, role: "user", text, created_at: at },
      { id: `m${id + 1}`, role: "assistant", text: REPLY, created_at: at }
    )
  }
  return {
    ...actual,
    apiRequest: vi.fn(
      async (
        method: string,
        path: string,
        options: { body?: Record<string, unknown> } = {}
      ) => {
        const url = new URL(path, "http://shop.test")
        if (method === "POST") {
          const body = options.body ?? {}
          const again = server.posts.some(
            (post) => post.body.idempotency_key === body.idempotency_key
          )
          server.posts.push({ path, body })
          if (server.failures > 0) {
            server.failures -= 1
            if (server.losesAnswer) save(String(body.text))
            throw new actual.ApiRequestError("offline", 503, "unavailable")
          }
          // The same key answers again without saving a second message.
          if (!(again && server.losesAnswer)) save(String(body.text))
          return { chat: summary(), messages: [...server.messages] }
        }
        server.gets.push(path)
        if (url.pathname === "/api/agent-chats")
          return {
            chats: server.messages.length > 0 ? [summary()] : [],
            next_cursor: null,
          }
        if (url.pathname === "/api/agent-chats/chat-1")
          return { chat: summary(), messages: [...server.messages] }
        if (url.pathname.startsWith("/api/parties/customers"))
          return {
            rows: [{ id: "c1", display_name: "Adil Mirza" }],
            next_cursor: null,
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
      job: server.job,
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

const AGENT: Agent = {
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
}

class QuietResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", QuietResizeObserver)
  server.messages = []
  server.failures = 0
  server.losesAnswer = false
  server.posts = []
  server.gets = []
  server.job = undefined
})

function renderChat(start: string | null, layout: AgentChatLayout = "panel") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  function Chat() {
    const [chatId, setChatId] = useState(start)
    return (
      <AgentConversation
        agent={AGENT}
        chatId={chatId}
        onChatChange={setChatId}
        layout={layout}
      />
    )
  }
  const rootRoute = createRootRoute()
  const home = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Chat />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
}

const findBox = () =>
  screen.findByRole("textbox", { name: "Message Shop helper" })

describe("AgentConversation", () => {
  it("greets in the panel and fills the box from a suggestion", async () => {
    const user = userEvent.setup()
    renderChat(null)
    expect(
      await screen.findByText("Ask about this page or anything in the shop.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("log")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Who owes us money?" }))
    expect(await findBox()).toHaveTextContent("Who owes us money?")
    expect(server.posts).toHaveLength(0)
  })

  it("opens a previous chat from the welcome, under its day", async () => {
    server.messages = [
      {
        id: "m0",
        role: "user",
        text: "Hello",
        created_at: new Date().toISOString(),
      },
    ]
    const user = userEvent.setup()
    renderChat(null)
    await user.click(
      await screen.findByRole("button", { name: /Hello/ }, { timeout: 3000 })
    )
    const log = await screen.findByRole("log", { name: "Messages" })
    expect(within(log).getByText("Hello")).toBeInTheDocument()
    expect(within(log).getByText("Today")).toBeInTheDocument()
  })

  it("offers nothing that does nothing yet", async () => {
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "Hello{Enter}")
    await screen.findByText(REPLY)
    for (const name of [
      "Add a photo or file",
      "Stop",
      "Copy",
      "Ask again",
      "Good answer",
      /^Stop looking at/,
      "Edit the next message",
    ])
      expect(screen.queryByRole("button", { name })).toBeNull()
  })

  it("keeps a message that was not sent and tries again with the same key", async () => {
    server.failures = 1
    server.losesAnswer = true
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "Hello{Enter}")
    expect(await screen.findByText("Not sent")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your message was not sent. Try again."
    )
    expect(await findBox()).toHaveTextContent("Hello")

    await user.click(screen.getByRole("button", { name: "Retry" }))
    await screen.findByText(REPLY)
    expect(screen.queryByText("Not sent")).toBeNull()
    expect(server.posts).toHaveLength(2)
    expect(server.posts[1]!.body).toEqual(server.posts[0]!.body)
    expect(server.messages.filter(({ role }) => role === "user")).toHaveLength(
      1
    )
    await waitFor(async () => expect(await findBox()).toBeEmptyDOMElement())
  })

  it("sends changed words as a new message", async () => {
    server.failures = 1
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "Hello{Enter}")
    await screen.findByText("Not sent")
    await user.type(await findBox(), " there{Enter}")
    await screen.findByText(REPLY)
    expect(server.posts).toHaveLength(2)
    expect(server.posts[1]!.body.idempotency_key).not.toBe(
      server.posts[0]!.body.idempotency_key
    )
  })

  it("mentions a customer the person may see", async () => {
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "What did @ad")
    await user.click(await screen.findByRole("option", { name: /Adil Mirza/ }))
    await user.type(await findBox(), "buy?{Enter}")
    await screen.findByText(REPLY)
    expect(server.posts[0]!.body.text).toBe("What did @Adil Mirza buy?")
    // One look at the open list and one after the typing paused.
    expect(
      server.gets.filter((path) => path.startsWith("/api/parties/customers"))
        .length
    ).toBeLessThanOrEqual(2)
  })

  it("offers no customers to a person who may not see them", async () => {
    server.job = "kitchen"
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "@ad")
    expect(
      screen.getByRole("button", { name: "Questions and pages" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Mention a customer" })
    ).toBeNull()
    expect(screen.queryByRole("option")).toBeNull()
    expect(server.gets.join()).not.toContain("/api/parties/customers")
  })

  it("brings the person's own message into view when they send or retry", async () => {
    const said = (id: string, role: "user" | "assistant") => ({
      id,
      role,
      text: `Words ${id}`,
      created_at: new Date().toISOString(),
    })
    server.messages = [said("m0", "user"), said("m1", "assistant")]
    const user = userEvent.setup()
    renderChat("chat-1")
    const log = await screen.findByRole("log", { name: "Messages" })
    const viewport =
      log.closest<HTMLElement>('[data-slot="chat-viewport"]') ?? log
    Object.defineProperties(viewport, {
      scrollHeight: { configurable: true, value: 2000 },
      clientHeight: { configurable: true, value: 300 },
    })
    const readUp = () => {
      viewport.scrollTop = 100
      fireEvent.scroll(viewport)
    }

    readUp()
    expect(viewport.scrollTop).toBe(100)
    server.failures = 1
    await user.type(await findBox(), "Hello{Enter}")
    await screen.findByText("Not sent")
    await waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(1000))

    readUp()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.queryByText("Not sent")).toBeNull())
    await waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(1000))
  })

  it("adds the next message to a chat that was just started, in place", async () => {
    const user = userEvent.setup()
    renderChat(null)
    const box = await findBox()
    await user.type(box, "Hello{Enter}")
    await screen.findByText(REPLY)
    await waitFor(() => expect(box).toBeEmptyDOMElement())
    await user.type(box, "Hello{Enter}")
    await waitFor(() => expect(server.posts).toHaveLength(2))
    expect(server.posts[1]!.path).toBe("/api/agent-chats/chat-1/messages")
    expect(server.posts[1]!.body.idempotency_key).toMatch(/^agent-message/)
    expect(server.posts[0]!.body.idempotency_key).toMatch(/^agent-chat/)
    expect(box).toBeInTheDocument()
  })

  it("says when a chat is gone and starts a new one", async () => {
    const user = userEvent.setup()
    renderChat("missing")
    expect(
      await screen.findByText("This chat is no longer saved.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("textbox")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Start a new chat" }))
    expect(await findBox()).toBeInTheDocument()
  })
})
