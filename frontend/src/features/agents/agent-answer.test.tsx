import { useEffect, useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useParams,
} from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { aiPageKey } from "@/features/ai/ai-api"
import { apiRequest, ApiRequestError, apiStream } from "@/lib/http"
import { sessionRuntime } from "@/lib/session-runtime"
import type { AuthUser } from "@/lib/types"

import { AgentConversation } from "./agent-chat"
import type {
  Agent,
  AgentAnswerState,
  AgentMessage,
  AgentQuestionsLow,
} from "./agents-api"

/** One open answer stream: the test says what the server sends and when. */
type Wire = {
  signal: AbortSignal
  send: (name: string, data: unknown) => Promise<void>
  /** The line drops, as when the server is restarted. */
  drop: () => Promise<void>
}

const server = vi.hoisted(() => ({
  role: "owner",
  messages: [] as unknown[],
  answer: null as unknown,
  low: null as unknown,
  /** What the next POST is refused with. */
  refusal: null as Error | null,
  posts: [] as string[],
  reads: 0,
}))
const wires: Wire[] = []

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  apiStream: vi.fn(),
  apiRequest: vi.fn(),
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: {
      id: "1",
      username: "sara",
      role: server.role,
    } as AuthUser,
  }),
}))

const message = (
  id: string,
  role: AgentMessage["role"],
  text: string,
  lookups?: string[]
): AgentMessage => ({
  id,
  role,
  text,
  created_at: new Date().toISOString(),
  ...(lookups ? { lookups } : {}),
})
const QUESTION = message("q1", "user", "How much did we sell today?")
const WRITING: AgentAnswerState = { question_id: "q1", state: "writing" }
const chat = () => ({
  id: "chat-1",
  agent_id: "helper",
  title: "Sales",
  last_message_at: QUESTION.created_at,
  message_count: server.messages.length,
  favourite: false,
})
const detail = () => ({
  chat: chat(),
  messages: [...server.messages],
  answer: server.answer,
  low: server.low,
})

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
  server.role = "owner"
  server.messages = [QUESTION]
  server.answer = WRITING
  server.low = null
  server.refusal = null
  server.posts = []
  server.reads = 0
  wires.length = 0
  vi.mocked(apiStream)
    .mockReset()
    .mockImplementation(async (_path, options) => {
      const signal = options!.signal!
      const waiting: ((chunk: {
        done: boolean
        value?: Uint8Array
      }) => void)[] = []
      const pieces: { done: boolean; value?: Uint8Array }[] = []
      const give = (piece: { done: boolean; value?: Uint8Array }) =>
        act(async () => {
          const next = waiting.shift()
          if (next) next(piece)
          else pieces.push(piece)
        })
      wires.push({
        signal,
        send: (name, data) =>
          give({
            done: false,
            value: new TextEncoder().encode(
              `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
            ),
          }),
        drop: () => give({ done: true }),
      })
      return {
        getReader: () => ({
          read: () => {
            const piece = pieces.shift()
            return piece
              ? Promise.resolve(piece)
              : new Promise((resolve, reject) => {
                  waiting.push(resolve)
                  signal.addEventListener("abort", () =>
                    reject(new DOMException("Aborted", "AbortError"))
                  )
                })
          },
        }),
      } as unknown as ReadableStream<Uint8Array>
    })
  vi.mocked(apiRequest)
    .mockReset()
    .mockImplementation((async (method: string, path: string) => {
      if (method === "POST") {
        server.posts.push(path)
        if (server.refusal) throw server.refusal
        if (path.endsWith("/retry")) server.answer = WRITING
        if (path.endsWith("/stop"))
          server.answer = {
            question_id: "q1",
            state: "failed",
            code: "ai_stopped",
          }
        return { answer: server.answer }
      }
      if (path === "/api/agent-chats/chat-1") {
        server.reads += 1
        return detail()
      }
      if (path.startsWith("/api/agent-chats"))
        return { chats: [chat()], next_cursor: null }
      throw new ApiRequestError("Not found", 404, "not_found")
    }) as typeof apiRequest)
})

function SettingsPage() {
  const { section } = useParams({ strict: false })
  return <h1>{section} settings</h1>
}

function renderChat() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  function Chat() {
    const [shown, setShown] = useState(true)
    useEffect(() => {
      const listen = () => setShown((now) => !now)
      window.addEventListener("test-toggle-chat", listen)
      return () => window.removeEventListener("test-toggle-chat", listen)
    }, [])
    return shown ? (
      <AgentConversation
        agent={AGENT}
        chatId="chat-1"
        onChatChange={() => {}}
        layout="panel"
      />
    ) : null
  }
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Chat />
      </QueryClientProvider>
    ),
  })
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/settings/$section",
    component: SettingsPage,
  })
  const router = createRouter({
    routeTree: root.addChildren([home, settings]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
  const toggle = () =>
    act(() => {
      window.dispatchEvent(new Event("test-toggle-chat"))
    })
  return { queryClient, toggle }
}

const wire = async (count = 1) => {
  await waitFor(() => expect(wires).toHaveLength(count), { timeout: 4_000 })
  return wires[count - 1]!
}
const log = () => screen.findByRole("log", { name: "Messages" })
const said = () => document.querySelector('p[role="status"]')!.textContent
const DONE = (low: AgentQuestionsLow | null = null) => {
  const saved = message("a1", "assistant", "QAR 900.00 so far.", [
    "sales_today",
  ])
  server.messages = [QUESTION, saved]
  server.answer = null
  server.low = low
  return { message: saved, chat: chat(), low }
}
const failed = (code: string) => {
  server.answer = { question_id: "q1", state: "failed", code }
}

describe("an answer as it is written", () => {
  it("shows each look-up and the text, then keeps the saved answer", async () => {
    renderChat()
    const line = await wire()
    expect(vi.mocked(apiStream).mock.calls[0]![0]).toBe(
      "/api/agent-chats/chat-1/answer/q1"
    )
    const messages = within(await log())
    expect(messages.getByText("Working on it")).toBeInTheDocument()

    await line.send("ready", {})
    const step = { id: "1", name: "sales_today" }
    await line.send("lookup", { ...step, state: "running" })
    expect(messages.getByText("Looking at today's sales")).toBeInTheDocument()
    await line.send("lookup", { ...step, state: "done" })
    expect(messages.getByText("Looked at today's sales")).toBeInTheDocument()
    await line.send("text", { text: "QAR 900.00 " })
    await line.send("text", { text: "so" })
    expect(messages.getByText(/QAR 900\.00 so$/)).toBeInTheDocument()
    // Pieces are never read out.
    expect(said()).toBe("")
    expect(
      messages.getByText(/QAR 900\.00 so$/).closest("[aria-live]")
    ).toHaveAttribute("aria-live", "off")

    await line.send("done", DONE())
    expect(await messages.findByText("QAR 900.00 so far.")).toBeInTheDocument()
    expect(said()).toBe("QAR 900.00 so far.")
    // What it looked up closes to one line.
    const looked = messages.getByRole("button", {
      name: "Looked at your records",
    })
    expect(looked).toHaveAttribute("aria-expanded", "false")
    expect(wires).toHaveLength(1)
  })

  it("does not read an old answer out when a chat opens", async () => {
    DONE()
    renderChat()
    expect(
      await within(await log()).findByText("QAR 900.00 so far.")
    ).toBeInTheDocument()
    expect(said()).toBe("")
    expect(wires).toHaveLength(0)
  })

  it("goes on after a dropped line without saying things twice", async () => {
    renderChat()
    const first = await wire()
    const messages = within(await log())
    await first.send("ready", {})
    await first.send("text", { text: "QAR 900" })
    await first.drop()
    // The words stay on screen while it connects again.
    expect(messages.getByText("QAR 900")).toBeInTheDocument()
    const second = await wire(2)
    await second.send("ready", {})
    await second.send("text", { text: "QAR 900.00 so" })
    expect(messages.getByText("QAR 900.00 so")).toBeInTheDocument()
    expect(messages.queryByText(/QAR 900QAR/)).toBeNull()
  })

  it("reads the chat again when it may not follow the answer", async () => {
    vi.mocked(apiStream).mockRejectedValue(
      new ApiRequestError("Not found", 404, "not_found")
    )
    renderChat()
    await log()
    await waitFor(() => expect(server.reads).toBe(2))
    expect(within(await log()).getByText("Working on it")).toBeInTheDocument()
    expect(apiStream).toHaveBeenCalledTimes(1)
  })

  it("shows an answer that another tab already finished", async () => {
    vi.mocked(apiStream).mockImplementation(async () => {
      DONE()
      throw new ApiRequestError("Not found", 404, "not_found")
    })
    renderChat()
    expect(
      await within(await log()).findByText("QAR 900.00 so far.")
    ).toBeInTheDocument()
    expect(said()).toBe("QAR 900.00 so far.")
  })

  it("picks up a question asked in another tab", async () => {
    DONE()
    renderChat()
    const messages = within(await log())
    expect(wires).toHaveLength(0)
    server.messages = [
      ...server.messages,
      message("q2", "user", "And yesterday?"),
    ]
    server.answer = { question_id: "q2", state: "writing" }
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"))
    })
    expect(await messages.findByText("And yesterday?")).toBeInTheDocument()
    await wire()
    expect(vi.mocked(apiStream).mock.calls[0]![0]).toBe(
      "/api/agent-chats/chat-1/answer/q2"
    )
  })

  it("closes the stream when the chat closes and goes on when it is back", async () => {
    const { toggle, queryClient } = renderChat()
    const first = await wire()
    await first.send("text", { text: "QAR" })
    toggle()
    expect(first.signal.aborted).toBe(true)
    const written = vi.spyOn(queryClient, "setQueryData")
    await first.send("done", { message: message("x", "assistant", "Late") })
    expect(written).not.toHaveBeenCalled()
    toggle()
    const second = await wire(2)
    await second.send("ready", {})
    await second.send("text", { text: "QAR 900.00" })
    expect(within(await log()).getByText("QAR 900.00")).toBeInTheDocument()
  })

  it("closes the stream when the shop changes or the person signs out", async () => {
    renderChat()
    const line = await wire()
    act(() => sessionRuntime.adopt(null, true))
    expect(line.signal.aborted).toBe(true)
    await line.send("text", { text: "Of the other shop" })
    expect(screen.queryByText("Of the other shop")).toBeNull()
    expect(wires).toHaveLength(1)
  })

  it("stops an answer", async () => {
    const user = userEvent.setup()
    renderChat()
    const line = await wire()
    await user.click(await screen.findByRole("button", { name: /Stop/ }))
    expect(server.posts).toEqual(["/api/agent-chats/chat-1/answer/q1/stop"])
    const messages = within(await log())
    expect(
      await messages.findByText("You stopped this answer")
    ).toBeInTheDocument()
    expect(messages.getByText("This question was not counted.")).toBeVisible()
    expect(line.signal.aborted).toBe(true)
    // The box takes the next question again.
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull()
  })

  it("leaves a newer question alone when an old stop answers late", async () => {
    const user = userEvent.setup()
    const { queryClient } = renderChat()
    await wire()
    let answer = () => {}
    vi.mocked(apiRequest).mockImplementationOnce(
      (() =>
        new Promise<unknown>((resolve) => {
          answer = () =>
            resolve({
              answer: {
                question_id: "q1",
                state: "failed",
                code: "ai_stopped",
              },
            })
        })) as typeof apiRequest
    )
    await user.click(await screen.findByRole("button", { name: /Stop/ }))
    DONE()
    server.messages = [
      ...server.messages,
      message("q2", "user", "And yesterday?"),
    ]
    server.answer = { question_id: "q2", state: "writing" }
    await act(() => queryClient.refetchQueries())
    const second = await wire(2)
    await act(async () => answer())
    expect(second.signal.aborted).toBe(false)
    const messages = within(await log())
    expect(messages.getByText("Working on it")).toBeInTheDocument()
    expect(messages.queryByText("You stopped this answer")).toBeNull()
  })

  it("starts a question asked again in another tab with no old words", async () => {
    const { queryClient } = renderChat()
    const first = await wire()
    await first.send("text", { text: "QAR 100 so" })
    failed("ai_interrupted")
    await act(() => queryClient.refetchQueries())
    const messages = within(await log())
    expect(messages.getByText("The answer was cut off")).toBeInTheDocument()
    server.answer = WRITING
    await act(() => queryClient.refetchQueries())
    await wire(2)
    expect(messages.getByText("Working on it")).toBeInTheDocument()
    expect(messages.queryByText("QAR 100 so")).toBeNull()
  })

  it("has the owner's AI settings read again after an answer", async () => {
    const { queryClient } = renderChat()
    const line = await wire()
    queryClient.setQueryData(aiPageKey(), { left: 5 })
    await line.send("done", DONE())
    expect(queryClient.getQueryState(aiPageKey())?.isInvalidated).toBe(true)
  })

  it("says why there is no answer once, and asks again", async () => {
    const user = userEvent.setup()
    renderChat()
    const line = await wire()
    failed("ai_too_slow")
    await line.send("failed", { code: "ai_too_slow" })
    const messages = within(await log())
    expect(messages.getByText("The answer took too long")).toBeInTheDocument()
    expect(said()).toBe(
      "The answer took too long. This question was not counted."
    )
    await user.click(messages.getByRole("button", { name: "Try again" }))
    expect(server.posts).toEqual(["/api/agent-chats/chat-1/answer/q1/retry"])
    const second = await wire(2)
    expect(messages.queryByText("The answer took too long")).toBeNull()
    expect(said()).toBe("")
    await second.send("done", DONE())
    expect(await messages.findByText("QAR 900.00 so far.")).toBeInTheDocument()
    expect(messages.getAllByText(QUESTION.text)).toHaveLength(1)
  })

  it("shows why asking again was refused", async () => {
    const user = userEvent.setup()
    failed("ai_service_down")
    server.refusal = new ApiRequestError("No", 409, "ai_plan_ended", {
      details: { owner: true },
    })
    renderChat()
    const messages = within(await log())
    // An old failure is not read out when the chat opens.
    expect(said()).toBe("")
    await user.click(await messages.findByRole("button", { name: "Try again" }))
    expect(
      await messages.findByText("Your AI plan has ended")
    ).toBeInTheDocument()
    expect(messages.queryByText("AI is not available right now")).toBeNull()
    // The plan can be renewed with the chat still open.
    server.refusal = null
    await user.click(messages.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(messages.queryByText("Your AI plan has ended")).toBeNull()
    )
    expect(server.posts).toHaveLength(2)
  })

  it("drops an old refusal once the question is taken again", async () => {
    const user = userEvent.setup()
    failed("ai_service_down")
    server.refusal = new ApiRequestError("No", 409, "ai_plan_ended", {
      details: { owner: true },
    })
    renderChat()
    const messages = within(await log())
    await user.click(await messages.findByRole("button", { name: "Try again" }))
    await messages.findByText("Your AI plan has ended")
    // Asked again in another tab meanwhile, which then fails for its own reason.
    server.refusal = new ApiRequestError("No", 409, "ai_answer_pending")
    server.answer = WRITING
    await user.click(messages.getByRole("button", { name: "Try again" }))
    const again = await wire(1)
    failed("ai_too_slow")
    await again.send("failed", { code: "ai_too_slow" })
    expect(
      await messages.findByText("The answer took too long")
    ).toBeInTheDocument()
    expect(messages.queryByText("Your AI plan has ended")).toBeNull()
  })

  it("takes the owner from a stop to the AI settings", async () => {
    const user = userEvent.setup()
    failed("ai_key_refused")
    renderChat()
    await user.click(
      await within(await log()).findByRole("button", {
        name: "Open AI settings",
      })
    )
    expect(
      await screen.findByRole("heading", { name: "ai settings" })
    ).toBeInTheDocument()
  })

  it("never asks the server about plans for staff", async () => {
    server.role = "cashier"
    failed("ai_key_refused")
    renderChat()
    const messages = within(await log())
    expect(
      await messages.findByText("AI is not on right now")
    ).toBeInTheDocument()
    expect(messages.getByText("Tell the owner.")).toBeInTheDocument()
    expect(messages.queryByRole("button", { name: /AI|again/ })).toBeNull()
    expect(
      vi.mocked(apiRequest).mock.calls.some(([, path]) => path === "/api/ai")
    ).toBe(false)
  })
})

describe("a refused question", () => {
  const ask = async (code: string, owner: boolean) => {
    server.role = owner ? "owner" : "cashier"
    server.answer = null
    server.messages = []
    server.refusal = new ApiRequestError("No", 409, code, {
      details: { owner, resets_at: "2026-12-31T21:00:00Z" },
    })
    const user = userEvent.setup()
    renderChat()
    const box = await screen.findByRole("textbox", {
      name: "Message Shop helper",
    })
    await user.type(box, "Who owes us money?{Enter}")
    return { user, box }
  }

  it("stays in the box, with the owner's way out under it", async () => {
    const { user, box } = await ask("ai_off", true)
    const messages = within(await log())
    expect(
      await messages.findByText("AI is off for this shop")
    ).toBeInTheDocument()
    expect(box).toHaveTextContent("Who owes us money?")
    // Said once, outside the messages.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "AI is off for this shop. Choose Kawave AI or add your own key."
    )
    expect(apiStream).not.toHaveBeenCalled()
    await user.click(messages.getByRole("button", { name: "Set up AI" }))
    expect(
      await screen.findByRole("heading", { name: "ai settings" })
    ).toBeInTheDocument()
  })

  it("tells staff whom to ask", async () => {
    const { box } = await ask("ai_limit_reached", false)
    const messages = within(await log())
    expect(
      await messages.findByText("No AI questions left this month")
    ).toBeInTheDocument()
    expect(messages.getByText("Ask the owner to add more.")).toBeInTheDocument()
    expect(messages.queryByRole("button", { name: /Add|key|plan/ })).toBeNull()
    expect(box).toHaveTextContent("Who owes us money?")
  })
})

describe("questions running low", () => {
  it("tells the owner how many are left until when", async () => {
    const user = userEvent.setup()
    renderChat()
    const line = await wire()
    await line.send(
      "done",
      DONE({ left: 12, resets_at: "2026-12-31T21:00:00Z" })
    )
    expect(
      await screen.findByText("12 questions left until 1 January")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "See plan" }))
    expect(
      await screen.findByRole("heading", { name: "ai settings" })
    ).toBeInTheDocument()
  })

  it("never tells staff, whatever the server sends", async () => {
    server.role = "cashier"
    DONE({ left: 12, resets_at: "2026-12-31T21:00:00Z" })
    renderChat()
    await log()
    expect(screen.queryByText(/questions left/)).toBeNull()
    expect(screen.queryByRole("button", { name: "See plan" })).toBeNull()
  })
})
