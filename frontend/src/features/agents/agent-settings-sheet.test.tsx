import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { AgentSettingsSheet } from "./agent-settings-sheet"
import type { Agent } from "./agents-api"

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

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("AgentSettingsSheet", () => {
  it("has one way out on a phone: Cancel, with no Close beside it", async () => {
    vi.stubGlobal("innerWidth", 390)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AgentSettingsSheet agent={AGENT} agents={[AGENT]} onClose={vi.fn()} />
      </QueryClientProvider>
    )
    const sheet = await screen.findByRole("dialog")
    expect(
      within(sheet).getByRole("button", { name: "Cancel" })
    ).toBeInTheDocument()
    expect(within(sheet).queryByRole("button", { name: "Close" })).toBeNull()
  })
})
