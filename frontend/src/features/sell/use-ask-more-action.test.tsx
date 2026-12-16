import type { ReactNode } from "react"
import { renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"

import {
  AgentChatProvider,
  AskAgentProvider,
  type AgentChatControl,
} from "@/features/agents/agent-chat-provider"

import { useAskMoreActions } from "./use-ask-more-action"

const open = vi.fn<AgentChatControl["open"]>()

function askRows(phone: boolean, agentId: string | null) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AgentChatProvider value={{ open } as unknown as AgentChatControl}>
      <AskAgentProvider value={agentId}>{children}</AskAgentProvider>
    </AgentChatProvider>
  )
  return renderHook(() => useAskMoreActions(phone), { wrapper }).result.current
}

describe("useAskMoreActions", () => {
  it("offers Ask in More on a phone, and opens the shop's agent", () => {
    const rows = askRows(true, "helper")
    expect(rows.map((row) => row.label)).toEqual(["Ask"])
    rows[0]?.onSelect?.()
    expect(open).toHaveBeenCalledWith({ agentId: "helper", chatId: null })
  })

  it("moves to the menu's button first, the way back once the agent closes", () => {
    document.body.innerHTML =
      '<button aria-haspopup="menu" aria-expanded="true">More</button>'
    let focused: Element | null = null
    open.mockImplementationOnce(() => {
      focused = document.activeElement
      return true
    })
    askRows(true, "helper")[0]?.onSelect?.()
    expect(focused).toBe(document.querySelector("button"))
  })

  it("has no row where the header keeps its button, or without an agent", () => {
    expect(askRows(false, "helper")).toEqual([])
    expect(askRows(true, null)).toEqual([])
  })
})
