import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ToastHost } from "@/components/toast-host"
import { useToastClearanceRegion } from "@/components/toast-clearance"
import { toast } from "@/lib/toast"

function Host() {
  return (
    <ToastHost>
      <p>App</p>
    </ToastHost>
  )
}

function shown(text: string) {
  return screen.queryAllByText(text, { selector: "[data-slot='toast-title']" })
}

describe("toast", () => {
  afterEach(() => {
    act(() => toast.dismiss())
    cleanup()
    document.documentElement.style.removeProperty("--toast-top")
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("shows the message, its description and returns an id", async () => {
    render(<Host />)
    let id = ""
    act(() => {
      id = toast.success("Customer saved.", { description: "All set." })
    })
    expect(id).not.toBe("")
    expect(await screen.findByText("Customer saved.")).toBeInTheDocument()
    expect(screen.getByText("All set.")).toBeInTheDocument()
  })

  it("turns a loading toast into its result with the same id", async () => {
    render(<Host />)
    let id = ""
    act(() => {
      id = toast.loading("Preparing download")
    })
    expect(await screen.findByText("Preparing download")).toBeInTheDocument()
    act(() => {
      toast.error("Could not prepare.", { id, description: "Try again." })
    })
    expect(await screen.findAllByText("Try again.")).not.toHaveLength(0)
    expect(shown("Preparing download")).toHaveLength(0)
    expect(shown("Could not prepare.")).toHaveLength(1)
  })

  it("replaces a repeated toast that carries the same id", async () => {
    render(<Host />)
    act(() => {
      toast.error("Could not load.", { id: "load" })
      toast.error("Could not load.", { id: "load" })
    })
    await screen.findAllByText("Could not load.")
    expect(shown("Could not load.")).toHaveLength(1)
  })

  it("runs a toast's action and then closes the toast", async () => {
    const onClick = vi.fn()
    render(<Host />)
    act(() => {
      toast("Email hidden.", { action: { label: "Show again", onClick } })
    })
    await userEvent.click(
      await screen.findByRole("button", { name: "Show again" })
    )
    expect(onClick).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(shown("Email hidden.")).toHaveLength(0))
  })

  it("leaves the toast open when the action prevents default", async () => {
    render(<Host />)
    act(() => {
      toast.info("Showing the first 2,000 events.", {
        action: {
          label: "Try again",
          onClick: (event) => event.preventDefault(),
        },
      })
    })
    await userEvent.click(
      await screen.findByRole("button", { name: "Try again" })
    )
    expect(shown("Showing the first 2,000 events.")).toHaveLength(1)
  })

  it("closes one toast by id and every toast with no id", async () => {
    render(<Host />)
    act(() => {
      toast.success("One", { id: "one" })
      toast.success("Two", { id: "two" })
    })
    await screen.findByText("Two")
    act(() => toast.dismiss("one"))
    await waitFor(() => expect(shown("One")).toHaveLength(0))
    expect(shown("Two")).toHaveLength(1)
    act(() => toast.dismiss())
    await waitFor(() => expect(shown("Two")).toHaveLength(0))
  })

  it("announces an error at once and other kinds politely", async () => {
    render(<Host />)
    act(() => {
      toast.error("Sale failed.")
    })
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Sale failed.")
    act(() => toast.dismiss())
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    act(() => {
      toast.success("Sale saved.")
    })
    await screen.findByText("Sale saved.")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("closes on its own after the default time", async () => {
    vi.useFakeTimers()
    render(<Host />)
    act(() => {
      toast.success("Saved.")
    })
    expect(shown("Saved.")).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(3900)
    })
    expect(shown("Saved.")).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    await vi.waitFor(() => expect(shown("Saved.")).toHaveLength(0))
  })

  it("keeps a loading toast open until it is replaced", () => {
    vi.useFakeTimers()
    render(<Host />)
    act(() => {
      toast.loading("Working")
    })
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(shown("Working")).toHaveLength(1)
  })

  it("honours a toast's own duration", async () => {
    vi.useFakeTimers()
    render(<Host />)
    act(() => {
      toast.success("Long one", { duration: 10_000 })
    })
    act(() => {
      vi.advanceTimersByTime(9000)
    })
    expect(shown("Long one")).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(1100)
    })
    await vi.waitFor(() => expect(shown("Long one")).toHaveLength(0))
  })
})

function Sheet({ bottom }: { bottom: number }) {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  useToastClearanceRegion(element)
  return (
    <div
      ref={(node) => {
        if (node) {
          node.getBoundingClientRect = () =>
            ({ top: 8, bottom, height: bottom - 8 }) as DOMRect
        }
        setElement(node)
      }}
    />
  )
}

describe("toast host", () => {
  afterEach(() => {
    act(() => toast.dismiss())
    cleanup()
    document.documentElement.style.removeProperty("--toast-top")
    vi.unstubAllGlobals()
  })

  it("starts the stack below an open sheet's header and lets go on close", () => {
    const { rerender } = render(
      <>
        <Host />
        <Sheet bottom={63} />
      </>
    )
    const root = document.documentElement
    expect(root.style.getPropertyValue("--toast-top")).toBe("71px")
    rerender(<Host />)
    expect(root.style.getPropertyValue("--toast-top")).toBe("")
  })

  it("sits at the top right, and across the top on a phone", async () => {
    render(<Host />)
    act(() => {
      toast.success("Placed.")
    })
    await screen.findByText("Placed.")
    expect(
      document.querySelector("[data-slot='toast-viewport']")
    ).toHaveAttribute("data-position", "top-right")

    cleanup()
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("600px"),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    render(<Host />)
    act(() => {
      toast.success("Placed again.")
    })
    await screen.findByText("Placed again.")
    expect(
      document.querySelector("[data-slot='toast-viewport']")
    ).toHaveAttribute("data-position", "top-center")
  })
})
