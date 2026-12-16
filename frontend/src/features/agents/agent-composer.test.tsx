import { useState } from "react"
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

import type { ComposerTrigger, ComposerValue } from "@/lib/composer-editor"

import { AgentComposer } from "./agent-composer"
import {
  composerValue,
  joinWords,
  limitValue,
  MAX_MESSAGE_LENGTH,
  messageText,
  withoutSent,
} from "./agent-composer-text"

const TRIGGERS: ComposerTrigger[] = [
  {
    character: "@",
    items: [
      { id: "1", label: "Adil Mirza", kind: "customer" },
      { id: "2", label: "Arjun Menon", kind: "customer" },
    ],
  },
  {
    character: "/",
    items: [
      {
        id: "owes",
        label: "Who owes us money?",
        type: "text",
        text: "Who owes us money?",
        kind: "ask",
        icon: <svg data-testid="ask-icon" />,
      },
      {
        id: "/invoices",
        label: "Invoices",
        type: "action",
        kind: "open",
        icon: <svg data-testid="open-icon" />,
      },
    ],
  },
]

class QuietResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", QuietResizeObserver)
})

const box = () => screen.getByRole("textbox", { name: "Message Shop helper" })

describe("AgentComposer", () => {
  it("keeps the text when a send fails", async () => {
    const user = userEvent.setup()
    const onSend = vi.fn().mockRejectedValue(new Error("offline"))
    render(<AgentComposer agentName="Shop helper" onSend={onSend} />)
    await user.type(box(), "Hello{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(box()).toHaveTextContent("Hello")
  })

  it("sends nothing while empty, on its way or still being composed", async () => {
    const user = userEvent.setup()
    const onSend = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(
      <AgentComposer agentName="Shop helper" onSend={onSend} />
    )
    await user.type(box(), "   {Enter}")
    expect(onSend).not.toHaveBeenCalled()
    await user.type(box(), "Hello")
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true })
    expect(onSend).not.toHaveBeenCalled()
    rerender(<AgentComposer agentName="Shop helper" onSend={onSend} pending />)
    await user.type(box(), "{Enter}")
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Sending…" })).toBeInTheDocument()
  })

  it("puts a mentioned customer in as a chip and sends @Name", async () => {
    const user = userEvent.setup()
    const onSend = vi.fn().mockResolvedValue(undefined)
    render(
      <AgentComposer
        agentName="Shop helper"
        onSend={onSend}
        triggers={TRIGGERS}
      />
    )
    await user.type(box(), "What did @adi")
    expect(
      await screen.findByRole("option", { name: /Adil Mirza/ })
    ).toBeInTheDocument()
    await user.keyboard("{Enter}")
    expect(onSend).not.toHaveBeenCalled()
    const chip = box().querySelector('[contenteditable="false"]')
    expect(chip).toHaveTextContent("Adil Mirza")
    expect(chip?.className ?? "").not.toMatch(/(^|\s)border(-|\s|$)/)
    await user.type(box(), "buy?{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0]![0]).toBe("What did @Adil Mirza buy?")
  })

  it("fills the box from / and hands a page over to the app", async () => {
    const user = userEvent.setup()
    const onSend = vi.fn().mockResolvedValue(undefined)
    const onAction = vi.fn()
    render(
      <AgentComposer
        agentName="Shop helper"
        onSend={onSend}
        triggers={TRIGGERS}
        onAction={onAction}
      />
    )
    await user.type(box(), "/")
    expect(await screen.findByText("Ask")).toBeInTheDocument()
    expect(screen.getByText("Open")).toBeInTheDocument()
    // Every row starts with its picture, and one light rule parts the groups.
    for (const [name, icon] of [
      [/Who owes/, "ask-icon"],
      [/Invoices/, "open-icon"],
    ] as const) {
      const row = screen.getByRole("option", { name })
      const picture = within(row).getByTestId(icon)
      expect(row.firstElementChild).toContainElement(picture)
      expect(picture.closest('[aria-hidden="true"]')).not.toBeNull()
      // The app's menu row sizes, on a phone and a desktop.
      expect(row).toHaveClass("text-sm", "max-md:min-h-9", "md:min-h-7")
    }
    expect(
      screen.getByRole("listbox").querySelectorAll('[data-slot="separator"]')
    ).toHaveLength(1)
    await user.click(screen.getByRole("option", { name: /Who owes/ }))
    expect(box()).toHaveTextContent("Who owes us money?")
    expect(onSend).not.toHaveBeenCalled()

    await user.type(box(), " /inv")
    await user.click(await screen.findByRole("option", { name: /Invoices/ }))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0]![0]).toMatchObject({ id: "/invoices" })
    expect(box()).not.toHaveTextContent("/inv")
  })

  it("keeps what was typed after a message while it was being sent", async () => {
    const user = userEvent.setup()
    let saved = () => {}
    const onSend = vi.fn(
      () => new Promise<void>((resolve) => (saved = () => resolve()))
    )
    render(<AgentComposer agentName="Shop helper" onSend={onSend} />)
    await user.type(box(), "Hello{Enter}")
    await user.type(box(), " and the suppliers")
    await act(async () => saved())
    expect(box()).toHaveTextContent(/^and the suppliers$/)
    expect(box()).toHaveFocus()
  })

  it("takes only the sent words out of the box", () => {
    const left = (text: string, sent: string) =>
      messageText(withoutSent(composerValue(text), sent))
    expect(left("  Hello ", "Hello")).toBe("")
    expect(left("Hello there", "Hello")).toBe("there")
    expect(left("Good morning", "Hello")).toBe("Good morning")
  })

  it("has no thick or coloured edge while it is typed in", () => {
    render(<AgentComposer agentName="Shop helper" onSend={vi.fn()} />)
    const frame = box().closest('[data-slot="composer"]')!
    expect(frame.className).toContain(":focus-visible]:border-ring/50")
    expect(frame.className).not.toMatch(/ring-\[|(border|ring|outline)-primary/)
  })

  it("shows how far a file has got, in grey, until it is added", () => {
    const tray = (progress?: number) => (
      <AgentComposer
        agentName="Shop helper"
        onSend={vi.fn()}
        files={[
          {
            id: "f",
            name: "shelf.jpg",
            detail: "Photo",
            kind: "photo",
            progress,
          },
        ]}
      />
    )
    const { container, rerender } = render(tray(64))
    expect(
      screen.getByRole("progressbar", { name: "Adding shelf.jpg" })
    ).toHaveAttribute("aria-valuenow", "64")
    const bar = container.querySelector('[data-slot="progress-indicator"]')
    expect(bar).toHaveClass("bg-muted-foreground")
    expect(bar).not.toHaveClass("bg-primary")
    rerender(tray())
    expect(screen.queryByRole("progressbar")).toBeNull()
  })

  it("never holds more than the longest message", () => {
    const long = composerValue("a".repeat(MAX_MESSAGE_LENGTH + 50))
    const kept = limitValue(composerValue(""), long)
    expect(messageText(kept).length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH)
  })

  it("counts an emoji as one character, as the server does", () => {
    const before = composerValue("a".repeat(MAX_MESSAGE_LENGTH - 1))
    const last = [...before, ...composerValue("😀")]
    expect(messageText(limitValue(before, last))).toBe(messageText(last))
    const past = [...last, ...composerValue("😀")]
    expect(messageText(limitValue(last, past))).toBe(messageText(last))
    // Typed in the middle, the new one goes and the words after it stay.
    const middle = composerValue(`😀b${"a".repeat(MAX_MESSAGE_LENGTH - 1)}`)
    const full = composerValue(`😀${"a".repeat(MAX_MESSAGE_LENGTH - 1)}`)
    expect(messageText(limitValue(full, middle))).toBe(messageText(full))
  })

  it("puts a question after the words already typed, one space apart", () => {
    const question = composerValue("Who owes us?")
    expect(messageText(joinWords([], question))).toBe("Who owes us?")
    expect(messageText(joinWords(composerValue("Hi"), question))).toBe(
      "Hi Who owes us?"
    )
    expect(messageText(joinWords(composerValue("Hi "), question))).toBe(
      "Hi Who owes us?"
    )
    const sara = {
      type: "mention",
      id: "1",
      label: "Sara",
      trigger: "@",
    } as const
    expect(joinWords([sara], question)[0]).toEqual(sara)
  })

  it("leaves Enter to a new line on a touch screen", async () => {
    const media = vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query === "(pointer: coarse)",
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList
    )
    onTestFinished(() => media.mockRestore())
    const user = userEvent.setup()
    const onSend = vi.fn().mockResolvedValue(undefined)
    render(<AgentComposer agentName="Shop helper" onSend={onSend} />)
    await user.type(box(), "Hello")
    // Not prevented: the browser adds the line itself.
    expect(fireEvent.keyDown(box(), { key: "Enter" })).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Send" }))
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it("keeps a word composed while the sent ones leave the box", async () => {
    const user = userEvent.setup()
    let saved = () => {}
    const onSend = vi.fn(
      () => new Promise<void>((resolve) => (saved = () => resolve()))
    )
    render(<AgentComposer agentName="Shop helper" onSend={onSend} />)
    await user.type(box(), "Hello{Enter}")
    fireEvent.compositionStart(box())
    box().firstChild!.textContent = "Helloمرحبا"
    await act(async () => saved())
    expect(box()).toHaveTextContent("Helloمرحبا")
    fireEvent.compositionEnd(box())
    await waitFor(() => expect(box()).toHaveTextContent(/^مرحبا$/))
    // The box and the message it would send agree.
    await user.click(screen.getByRole("button", { name: "Send" }))
    expect(onSend).toHaveBeenLastCalledWith("مرحبا", expect.anything())
  })

  it("follows the page's direction until there are words", async () => {
    const user = userEvent.setup()
    render(<AgentComposer agentName="Shop helper" onSend={vi.fn()} />)
    expect(box()).not.toHaveAttribute("dir")
    await user.type(box(), "Hi")
    expect(box()).toHaveAttribute("dir", "auto")
  })

  it("shows only the controls it was given a handler for", () => {
    render(<AgentComposer agentName="Shop helper" onSend={vi.fn()} shortcut />)
    expect(
      screen.getAllByRole("button").map((button) => button.ariaLabel)
    ).toEqual(["Send"])
    expect(box()).toHaveAttribute("aria-keyshortcuts", "/")
  })

  it("stops, queues, attaches and drops what it looks at when it can", async () => {
    const user = userEvent.setup()
    const done = {
      stop: vi.fn(),
      edit: vi.fn(),
      remove: vi.fn(),
      context: vi.fn(),
      file: vi.fn(),
    }
    function Full() {
      const [value, setValue] = useState<ComposerValue>([])
      return (
        <AgentComposer
          agentName="Shop helper"
          onSend={vi.fn().mockResolvedValue(undefined)}
          value={value}
          onValueChange={setValue}
          onStop={done.stop}
          queued={{
            text: "supplier bills",
            onEdit: done.edit,
            onRemove: done.remove,
          }}
          context={{ label: "Customers", onRemove: done.context }}
          files={[{ id: "f", name: "a.pdf", detail: "PDF", kind: "file" }]}
          onAttach={vi.fn()}
          onRemoveFile={done.file}
        />
      )
    }
    render(<Full />)
    // The waiting message is a grey patch that runs on behind the box.
    const patch = screen
      .getByText("Next: supplier bills")
      .closest('[data-slot="composer-queued"]')!
    expect(patch).toHaveClass("bg-muted", "rounded-t-xl", "-mb-4")
    expect(patch.className).not.toMatch(/border|ring/)
    expect(patch.nextElementSibling).toContainElement(box())
    expect(
      screen.getByRole("button", { name: "Add a photo or file" })
    ).toBeInTheDocument()
    const press = (name: string) =>
      user.click(screen.getByRole("button", { name }))
    await press("Stop")
    await press("Edit the next message")
    await press("Remove the next message")
    await press("Stop looking at Customers")
    await press("Remove a.pdf")
    for (const handler of Object.values(done))
      expect(handler).toHaveBeenCalledTimes(1)
    // With words in the box the same place sends them.
    await user.type(box(), "And this")
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull()
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument()
  })
})
