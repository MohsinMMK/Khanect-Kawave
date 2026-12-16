import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { translate, type Translate } from "@/lib/i18n/i18n"

import {
  messageParts,
  type AgentPart,
  type AgentPartHandlers,
} from "./agent-message-parts"
import { AgentMessageParts } from "./agent-message-parts-view"

function renderParts(parts: AgentPart[], handlers: AgentPartHandlers = {}) {
  return render(<AgentMessageParts parts={parts} {...handlers} />)
}

const QUESTION: AgentPart = {
  type: "question",
  id: "tone",
  questions: [
    {
      name: "tone",
      title: "How should they sound?",
      ownAnswer: true,
      choices: [
        { value: "Friendly", label: "Friendly", description: "A soft nudge." },
        { value: "Firm", label: "Firm" },
      ],
    },
    {
      name: "amount",
      title: "What should they ask for?",
      choices: [{ value: "Everything", label: "Everything" }],
    },
  ],
}

const t: Translate = (key, values) => translate("en", key, values)

describe("AgentMessageParts", () => {
  it("shows a saved message as one text part, never as HTML", () => {
    const text = '<img src=x onerror="alert(1)"> **hello**\nsecond line'
    const parts = messageParts(
      {
        id: "m1",
        role: "assistant",
        text,
        created_at: "2026-12-16T09:00:00Z",
      },
      t
    )
    expect(parts).toEqual([{ type: "text", text }])
    const { container } = renderParts([...parts])
    expect(container.querySelector("img")).toBeNull()
    expect(container).toHaveTextContent('<img src=x onerror="alert(1)">')
  })

  it("replaces only the agent's fixed reply, never what a person wrote", () => {
    const text = "The Shop helper isn't connected yet. Your message is saved."
    const saved = { id: "m1", text, created_at: "2026-12-16T09:00:00Z" }
    expect(messageParts({ ...saved, role: "assistant" }, t)).toEqual([
      {
        type: "text",
        text: "This agent isn't connected yet. Your message is saved.",
      },
    ])
    expect(messageParts({ ...saved, role: "user" }, t)).toEqual([
      { type: "text", text },
    ])
  })

  it("keeps what a saved answer looked up under one closed line", async () => {
    const user = userEvent.setup()
    renderParts([
      ...messageParts(
        {
          id: "m1",
          role: "assistant",
          text: "QAR 900.00 today.",
          created_at: "2026-12-16T09:00:00Z",
          lookups: ["sales_today", "sales_today", "who_owes", "new_kind"],
        },
        t
      ),
    ])
    expect(screen.queryByText("Looked at today's sales")).toBeNull()
    await user.click(
      screen.getByRole("button", { name: "Looked at your records" })
    )
    // Each look-up once, and one this app does not know in plain words.
    expect(screen.getAllByText("Looked at today's sales")).toHaveLength(1)
    expect(screen.getByText("Looked at who owes you")).toBeInTheDocument()
    expect(screen.queryByText(/new_kind/)).toBeNull()
  })

  it("draws a stop as a grey block with no coloured edge", () => {
    const { container } = renderParts(
      [
        {
          type: "error",
          id: "ai_off",
          look: "off",
          title: "AI is off for this shop",
          actions: [
            { id: "settings", label: "Set up AI" },
            { id: "again", label: "Try again" },
          ],
        },
      ],
      { onErrorAction: vi.fn() }
    )
    const block = container.querySelector('[data-slot="agent-error"]')!
    expect(block.className).toMatch(/border-transparent/)
    expect(block.className).not.toMatch(/(border|ring|outline)-(primary|dest)/)
    expect(screen.getAllByRole("button")).toHaveLength(2)
  })

  it("shows a mentioned name as a chip and leaves other names alone", () => {
    const { container } = render(
      <AgentMessageParts
        parts={[{ type: "text", text: "Ask @Adil Mirza and @Nobody" }]}
        mentions={["Adil Mirza"]}
      />
    )
    expect(screen.getByText("@Adil Mirza").className).not.toMatch(/border-/)
    expect(screen.queryByText("@Nobody")).toBeNull()
    expect(container).toHaveTextContent("Ask @Adil Mirza and @Nobody")
  })

  it("marks text that is still being written", () => {
    const { container } = renderParts([
      { type: "text", text: "Three customers", streaming: true },
    ])
    expect(
      container.querySelector('[data-slot="chat-message-caret"]')
    ).not.toBeNull()
  })

  it("opens a step's details and leaves a step without any as a line", async () => {
    const user = userEvent.setup()
    renderParts([
      {
        type: "trace",
        steps: [
          {
            id: "read",
            title: "Checked unpaid invoices",
            note: "3 overdue",
            icon: "invoice",
            table: {
              columns: ["Customer", "Owed"],
              rows: [["Adil Mirza", "QAR 5,500.00"]],
            },
          },
          { id: "write", title: "Writing the reminder", state: "running" },
        ],
      },
    ])
    expect(screen.getAllByRole("button")).toHaveLength(1)
    expect(screen.getByText("Writing the reminder")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: /Checked unpaid invoices/ })
    )
    const table = screen.getByRole("table", { name: "Checked unpaid invoices" })
    expect(within(table).getByText("QAR 5,500.00")).toBeInTheDocument()
  })

  it("says each to-do step's state in words", () => {
    renderParts([
      {
        type: "plan",
        title: "Chase overdue customers",
        open: true,
        steps: [
          { id: "a", title: "Find them", state: "done" },
          { id: "b", title: "Write reminders", state: "running" },
          { id: "c", title: "Wait for your OK", state: "waiting" },
        ],
      },
    ])
    expect(
      screen.getByRole("button", { name: /Chase overdue customers/ })
    ).toHaveTextContent("1 of 3 done")
    const steps = screen.getAllByRole("listitem")
    expect(steps.map((step) => step.textContent)).toEqual([
      expect.stringMatching(/Find them.*Done/),
      expect.stringMatching(/Write reminders.*In progress/),
      expect.stringMatching(/Wait for your OK.*Waiting/),
    ])
  })

  it("opens a record to read its draft, and to change it when allowed", async () => {
    const user = userEvent.setup()
    const onDraftChange = vi.fn()
    renderParts(
      [
        {
          type: "records",
          id: "drafts",
          label: "Reminders",
          records: [
            {
              id: "adil",
              title: "Adil Mirza",
              amount: "QAR 5,500.00",
              icon: "email",
              draft: "Hello Adil",
            },
          ],
        },
      ],
      { onDraftChange }
    )
    const list = screen.getByRole("list", { name: "Reminders" })
    await user.click(within(list).getByRole("button", { name: /Adil Mirza/ }))
    const box = screen.getByRole("textbox", { name: "Message to Adil Mirza" })
    expect(box).toHaveValue("Hello Adil")
    await user.type(box, "!")
    expect(onDraftChange).toHaveBeenCalledWith("drafts", "adil", "Hello Adil!")
  })

  it("asks the questions one at a time and returns the answers", async () => {
    const user = userEvent.setup()
    const onAnswer = vi.fn()
    renderParts([QUESTION], { onAnswer })
    expect(screen.getByText("Question 1 of 2")).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: /Friendly/ }))
    await user.click(screen.getByRole("button", { name: "Next" }))
    expect(await screen.findByText("Question 2 of 2")).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: /Everything/ }))
    await user.click(screen.getByRole("button", { name: "Send answers" }))
    expect(onAnswer).toHaveBeenCalledWith("tone", {
      tone: "Friendly",
      amount: "Everything",
    })
  })

  it("asks straight in the answer, with no card around the question", () => {
    const { container } = renderParts([QUESTION], { onAnswer: vi.fn() })
    expect(
      container.querySelector('[data-slot="questionnaire"]')?.parentElement
    ).toBe(container.querySelector('[data-slot="agent-message-parts"]'))
  })

  // Owner rule, 16 Dec 2026: the theme colour is a light fill, never an edge.
  it("gives a chosen answer a light fill and no edge in the theme colour", async () => {
    const user = userEvent.setup()
    const { container } = renderParts([QUESTION], { onAnswer: vi.fn() })
    const radio = screen.getByRole("radio", { name: /Friendly/ })
    await user.click(radio)
    expect(radio).toBeChecked()
    const choice = radio.closest('[data-slot="questionnaire-choice"]')!
    expect(choice.className).toMatch(/data-checked:bg-primary\/10/)
    expect(choice.className).toMatch(/(^|\s)border-input(\s|$)/)
    const themedEdge = /(border|ring|outline)-primary(?!-foreground)/
    for (const part of [
      choice,
      ...choice.querySelectorAll("*"),
      ...container.querySelectorAll('[data-slot="frame-panel"]'),
    ])
      expect(part.getAttribute("class") ?? "").not.toMatch(themedEdge)
  })

  it("waits for an OK, and shows no buttons when nobody can answer", async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const part: AgentPart = {
      type: "confirmation",
      id: "send",
      title: "Send 3 reminders by email?",
      details: [
        { label: "Customers", value: "3" },
        { label: "Total", value: "QAR 10,584.00", total: true },
      ],
      confirm: "Send 3 emails",
      decline: "Not now",
    }
    const { unmount } = renderParts([part], { onConfirm })
    const group = screen.getByRole("group", { name: part.title })
    const [customers, total] = within(group).getAllByRole("definition")
    expect(total).toHaveTextContent("QAR 10,584.00")
    // Only the total stands out, and values start beside their labels.
    expect(total).toHaveClass("font-medium")
    expect(customers).not.toHaveClass("font-medium")
    expect(total).not.toHaveClass("text-end")
    await user.click(screen.getByRole("button", { name: "Not now" }))
    await user.click(screen.getByRole("button", { name: "Send 3 emails" }))
    expect(onConfirm.mock.calls).toEqual([
      ["send", false],
      ["send", true],
    ])
    unmount()
    renderParts([part])
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("lists files and the records an answer used", async () => {
    const user = userEvent.setup()
    renderParts([
      {
        type: "attachments",
        files: [
          {
            id: "f",
            name: "bill.jpg",
            detail: "Photo · 1.2 MB",
            kind: "photo",
          },
        ],
      },
      {
        type: "sources",
        title: "Used 1 invoice",
        sources: [{ id: "s", label: "KW-SI-00000016", icon: "invoice" }],
      },
    ])
    expect(screen.getByText("bill.jpg")).toBeInTheDocument()
    expect(screen.getByText("Photo · 1.2 MB")).toBeInTheDocument()
    const used = screen.getByRole("button", { name: /Used 1 invoice/ })
    if (used.getAttribute("aria-expanded") === "false") await user.click(used)
    expect(screen.getByText("KW-SI-00000016")).toBeInTheDocument()
  })

  it("opens a source that has a page, and leaves the others as text", async () => {
    const user = userEvent.setup()
    const onOpenPage = vi.fn()
    const rootRoute = createRootRoute()
    const router = createRouter({
      routeTree: rootRoute.addChildren([
        createRoute({
          getParentRoute: () => rootRoute,
          path: "/",
          component: () => (
            <AgentMessageParts
              parts={[
                {
                  type: "sources",
                  title: "Used 2 records",
                  open: true,
                  sources: [
                    {
                      id: "a",
                      label: "KW-SI-00000016",
                      icon: "invoice",
                      link: {
                        to: "/invoices",
                        search: { q: "KW-SI-00000016" },
                      },
                    },
                    { id: "b", label: "Notes", icon: "file" },
                  ],
                },
              ]}
              onOpenPage={onOpenPage}
            />
          ),
        }),
        createRoute({
          getParentRoute: () => rootRoute,
          path: "/invoices",
          component: () => <p>Invoices body</p>,
        }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    })
    render(<RouterProvider router={router} />)
    const link = await screen.findByRole("link", { name: "KW-SI-00000016" })
    expect(screen.getAllByRole("link")).toHaveLength(1)
    expect(screen.getByText("Notes")).toBeInTheDocument()
    await user.click(link)
    expect(await screen.findByText("Invoices body")).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ q: "KW-SI-00000016" })
    expect(onOpenPage).toHaveBeenCalledTimes(1)
  })

  it("says what failed and offers the next steps", async () => {
    const user = userEvent.setup()
    const onErrorAction = vi.fn()
    renderParts(
      [
        {
          type: "error",
          id: "email",
          title: "Could not send the email",
          detail: "Nothing was sent.",
          actions: [{ id: "again", label: "Try again" }],
        },
      ],
      { onErrorAction }
    )
    expect(screen.getByText("Could not send the email")).toBeInTheDocument()
    expect(screen.getByText("Nothing was sent.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(onErrorAction).toHaveBeenCalledWith("email", "again")
  })

  it("offers suggestions only when they can be used", async () => {
    const user = userEvent.setup()
    const onSuggestion = vi.fn()
    const part: AgentPart = {
      type: "suggestions",
      suggestions: [{ id: "a", text: "Check again on Sunday", icon: "time" }],
    }
    const { unmount } = renderParts([part], { onSuggestion })
    await user.click(
      screen.getByRole("button", { name: "Check again on Sunday" })
    )
    expect(onSuggestion).toHaveBeenCalledWith(part.suggestions[0])
    unmount()
    renderParts([part])
    expect(screen.queryByText("Check again on Sunday")).toBeNull()
  })

  it("lets a typed answer choose its own direction, and the hint the page's", async () => {
    const user = userEvent.setup()
    renderParts([QUESTION], { onAnswer: vi.fn() })
    const own = screen.getByRole("textbox")
    expect(own).not.toHaveAttribute("dir")
    await user.type(own, "مرحبا")
    expect(own).toHaveAttribute("dir", "auto")
    await user.clear(own)
    expect(own).not.toHaveAttribute("dir")
  })

  it("wraps long suggestions and every table cell, so nothing is cut off", () => {
    renderParts(
      [
        {
          type: "trace",
          steps: [
            {
              id: "paid",
              title: "Checked their last payments",
              icon: "payments",
              open: true,
              table: {
                columns: ["Customer", "Still owed"],
                rows: [["Amber Reef Hospitality", "QAR 2,350.00"]],
              },
            },
          ],
        },
        {
          type: "suggestions",
          suggestions: [
            { id: "a", text: "Draft reminders for customers", icon: "time" },
          ],
        },
      ],
      { onSuggestion: vi.fn() }
    )
    expect(
      screen.getByRole("cell", { name: "Amber Reef Hospitality" })
    ).toHaveClass("whitespace-normal")
    expect(screen.getByRole("cell", { name: "QAR 2,350.00" })).toHaveClass(
      "whitespace-normal"
    )
    expect(
      screen.getByRole("button", { name: "Draft reminders for customers" })
    ).toHaveClass("whitespace-normal")
    expect(screen.getByText("Draft reminders for customers")).not.toHaveClass(
      "truncate"
    )
  })

  it("does not fade a waiting step, so it stays readable", () => {
    const { container } = renderParts([
      {
        type: "plan",
        title: "Chase overdue customers",
        open: true,
        steps: [{ id: "ok", title: "Wait for your OK", state: "waiting" }],
      },
    ])
    expect(screen.getByText("Wait for your OK")).toBeInTheDocument()
    expect(container.innerHTML).not.toContain("opacity-60")
  })
})
