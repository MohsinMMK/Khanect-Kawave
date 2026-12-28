import { useState } from "react"
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import {
  act,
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

import type { AuthUser } from "@/lib/types"

import { AgentConversation } from "./agent-chat"
import type { AgentChatLayout } from "./agent-chat-view"
import type { Agent, AgentMessage } from "./agents-api"

const REPLY = "Two customers owe you money."
/** In the messages, not where it is said to a screen reader. */
const SEEN = { ignore: '[role="status"]' }

/** The chat and customer endpoints, kept in memory. */
const server = vi.hoisted(() => ({
  messages: [] as AgentMessage[],
  /** The questions an answer is being written for. */
  asked: new Set<string>(),
  /** How many sends fail before one works. */
  failures: 0,
  /** The message is saved, but the answer gets lost on the way back. */
  losesAnswer: false,
  /** Every send is refused with this. */
  refusal: null as { status: number; message: string; code?: string } | null,
  /** Reading a chat fails with this status; 0 reads it. */
  readFails: 0,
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
  const save = (role: "user" | "assistant", text: string) => {
    const message: AgentMessage = {
      id: `m${server.messages.length}`,
      role,
      text,
      created_at: new Date().toISOString(),
    }
    server.messages.push(message)
    return message
  }
  /** Saving a question is what starts its answer. */
  const answer = () => {
    const last = server.messages.at(-1)
    return last?.role === "user" && server.asked.has(last.id)
      ? { question_id: last.id, state: "writing" }
      : null
  }
  const ask = (text: string) => server.asked.add(save("user", text).id)
  return {
    ...actual,
    // The whole answer at once; `agent-answer.test.tsx` sends it in pieces.
    apiStream: vi.fn(async () => {
      const message = save("assistant", REPLY)
      const chunk = new TextEncoder().encode(
        `event: ready\ndata: {}\n\nevent: done\ndata: ${JSON.stringify({ message, chat: summary(), low: null })}\n\n`
      )
      const rest = [chunk]
      return {
        getReader: () => ({
          read: async () => {
            const value = rest.shift()
            return { done: value === undefined, value }
          },
        }),
      }
    }),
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
          if (server.refusal)
            throw new actual.ApiRequestError(
              server.refusal.message,
              server.refusal.status,
              server.refusal.code ?? "refused"
            )
          if (server.failures > 0) {
            server.failures -= 1
            if (server.losesAnswer) ask(String(body.text))
            throw new actual.ApiRequestError("offline", 503, "unavailable")
          }
          // The same key answers again without saving a second message.
          if (!(again && server.losesAnswer)) ask(String(body.text))
          return {
            chat: summary(),
            messages: server.messages.slice(-1),
            answer: answer(),
            low: null,
          }
        }
        server.gets.push(path)
        if (server.readFails && url.pathname === "/api/agent-chats/chat-1")
          throw new actual.ApiRequestError("Broken", server.readFails, "broken")
        if (url.pathname === "/api/agent-chats")
          return {
            chats: server.messages.length > 0 ? [summary()] : [],
            next_cursor: null,
          }
        if (url.pathname === "/api/agent-chats/chat-1")
          return {
            chat: summary(),
            messages: [...server.messages],
            answer: answer(),
            low: null,
          }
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
  can_read: ["sales", "money"],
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
  server.asked.clear()
  server.failures = 0
  server.losesAnswer = false
  server.refusal = null
  server.readFails = 0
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
    await screen.findByText(REPLY, SEEN)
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
    await screen.findByText(REPLY, SEEN)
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
    await screen.findByText(REPLY, SEEN)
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
    await screen.findByText(REPLY, SEEN)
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
    await screen.findByText(REPLY, SEEN)
    await waitFor(() => expect(box).toBeEmptyDOMElement())
    await user.type(box, "Hello{Enter}")
    await waitFor(() => expect(server.posts).toHaveLength(2))
    expect(server.posts[1]!.path).toBe("/api/agent-chats/chat-1/messages")
    expect(server.posts[1]!.body.idempotency_key).toMatch(/^agent-message/)
    expect(server.posts[0]!.body.idempotency_key).toMatch(/^agent-chat/)
    expect(box).toBeInTheDocument()
  })

  it("keeps both messages when the chat cannot be read again", async () => {
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "Hello{Enter}")
    await screen.findByText(REPLY, SEEN)
    server.readFails = 500
    await user.type(await findBox(), "And who pays late?{Enter}")
    await waitFor(() =>
      expect(screen.getAllByText(REPLY, SEEN)).toHaveLength(2)
    )
    await waitFor(() =>
      expect(server.gets).toContain("/api/agent-chats/chat-1")
    )
    await act(async () => undefined)
    const log = screen.getByRole("log", { name: "Messages" })
    expect(within(log).getByText("And who pays late?")).toBeInTheDocument()
    expect(within(log).getAllByText(REPLY, SEEN)).toHaveLength(2)
    expect(screen.queryByText("Not sent")).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it.each([
    [409, "This agent is switched off.", false],
    [400, "The message is too long.", false],
    [429, "Too many requests.", true],
    [500, "Internal error.", true],
  ])(
    "says why a message was refused with %i and offers Retry only when it helps",
    async (status, message, again) => {
      server.refusal = { status, message }
      const user = userEvent.setup()
      renderChat(null)
      await user.type(await findBox(), "Hello{Enter}")
      expect(await screen.findByText("Not sent")).toBeInTheDocument()
      expect(screen.getByRole("alert")).toHaveTextContent(
        again
          ? "Your message was not sent. Try again."
          : `Your message was not sent. ${message}`
      )
      const log = within(screen.getByRole("log", { name: "Messages" }))
      expect(log.queryAllByRole("button", { name: "Retry" })).toHaveLength(
        again ? 1 : 0
      )
      expect(log.queryAllByText(message)).toHaveLength(again ? 0 : 1)
      expect(await findBox()).toHaveTextContent("Hello")
    }
  )

  it("carries the words of a chat that was cleared into a new one", async () => {
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "Hello{Enter}")
    await screen.findByText(REPLY, SEEN)
    server.refusal = { status: 404, message: "Chat not found." }
    server.readFails = 404
    await user.type(await findBox(), "Who pays late?{Enter}")
    const start = await screen.findByRole("button", {
      name: "Start a new chat",
    })
    // The box went away with the cursor in it.
    expect(start).toHaveFocus()
    expect(screen.getByRole("status")).toHaveTextContent(
      "This chat is no longer saved."
    )
    await user.keyboard("{Enter}")
    expect(await findBox()).toHaveTextContent(/^Who pays late\?$/)
    expect(screen.queryByText("Not sent")).toBeNull()
  })

  it("offers a new chat when this one is full, and takes the message along", async () => {
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "Hello{Enter}")
    await screen.findByText(REPLY, SEEN)
    server.refusal = {
      status: 409,
      message: "This chat is full. Start a new chat to go on.",
      code: "chat_full",
    }
    await user.type(await findBox(), "Who pays late?{Enter}")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This chat is full. Start a new chat to go on. Your message moves with you."
    )
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    server.refusal = null
    // Emptying the box does not lose the message the note speaks of.
    await user.clear(await findBox())
    await user.click(screen.getByRole("button", { name: "Start a new chat" }))
    expect(await findBox()).toHaveTextContent(/^Who pays late\?$/)
    expect(screen.queryByText("This chat is full")).toBeNull()
  })

  it("waits for the internet and says so", async () => {
    const user = userEvent.setup()
    renderChat(null)
    const box = await findBox()
    onlineManager.setOnline(false)
    onTestFinished(() => onlineManager.setOnline(true))
    await user.type(box, "Hello{Enter}")
    const log = await screen.findByRole("log", { name: "Messages" })
    expect(
      await within(log).findByText("No internet. Your message will wait here.")
    ).toBeInTheDocument()
    expect(within(log).queryByText("Sending…")).toBeNull()
    expect(server.posts).toHaveLength(0)

    await act(async () => onlineManager.setOnline(true))
    await screen.findByText(REPLY, SEEN)
    expect(screen.queryByText(/No internet/)).toBeNull()
    expect(server.posts).toHaveLength(1)
  })

  it("puts the person's words in the list once, and a failure only in the alert", async () => {
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "Hello{Enter}")
    await screen.findByText(REPLY, SEEN)
    const log = screen.getByRole("log", { name: "Messages" })
    const added: string[] = []
    const watch = new MutationObserver((changes) => {
      for (const { addedNodes } of changes)
        for (const node of addedNodes) added.push(node.textContent ?? "")
    })
    watch.observe(log, { childList: true, subtree: true })
    onTestFinished(() => watch.disconnect())

    server.failures = 1
    await user.type(await findBox(), "Who pays late?{Enter}")
    await screen.findByText("Not sent")
    expect(log).not.toContainElement(screen.getByRole("alert"))
    expect(
      screen.getByText("Not sent").closest('[aria-live="off"]')
    ).not.toBeNull()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() =>
      expect(within(log).getAllByText(REPLY, SEEN)).toHaveLength(2)
    )
    await act(async () => undefined)
    expect(
      added.filter((words) => words.includes("Who pays late?"))
    ).toHaveLength(1)
  })

  it("adds a suggestion after the words already typed", async () => {
    const user = userEvent.setup()
    renderChat(null)
    await user.type(await findBox(), "First:")
    await user.click(screen.getByRole("button", { name: "Who owes us money?" }))
    const box = await findBox()
    expect(box).toHaveTextContent(/^First: Who owes us money\?$/)
    await waitFor(() => expect(box).toHaveFocus())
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
