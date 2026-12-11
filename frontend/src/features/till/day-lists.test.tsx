import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import * as api from "@/lib/api"
import type { DayLists as DayListsData } from "@/lib/types"

import { DayLists } from "./day-lists"

vi.mock("@/lib/api")

const day: DayListsData = {
  business_date: "2026-12-11",
  tasks: [
    {
      id: "t1",
      list: "opening",
      label: "Turn on the ovens",
      ticked_by_name: null,
      ticked_at: null,
    },
    {
      id: "t2",
      list: "opening",
      label: "Count the till",
      ticked_by_name: "Sara",
      ticked_at: "2026-12-11T06:00:00Z",
    },
  ],
  notes: [],
}

function show(canEdit = false) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DayLists canEdit={canEdit} />
    </QueryClientProvider>
  )
}

describe("DayLists", () => {
  beforeEach(() => {
    vi.mocked(api.fetchDayLists).mockResolvedValue(day)
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("ticks a task for the day on screen", async () => {
    vi.mocked(api.tickDayTask).mockResolvedValue(day)
    show()
    expect(await screen.findByText("Opening · 1 of 2")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Edit list" })).toBeNull()
    fireEvent.click(screen.getByRole("checkbox", { name: /Turn on the ovens/ }))
    await vi.waitFor(() =>
      expect(api.tickDayTask).toHaveBeenCalledWith("t1", {
        ticked: true,
        business_date: "2026-12-11",
      })
    )
  })

  it("lets an owner set a list, one task on each line", async () => {
    vi.mocked(api.saveDayList).mockResolvedValue(day)
    show(true)
    fireEvent.click(await screen.findByRole("button", { name: "Edit list" }))
    const field = await screen.findByLabelText("Tasks, one on each line")
    expect((field as HTMLTextAreaElement).value).toBe(
      "Turn on the ovens\nCount the till"
    )
    fireEvent.change(field, { target: { value: "Lights\nOvens" } })
    fireEvent.click(screen.getByRole("button", { name: "Save list" }))
    await vi.waitFor(() =>
      expect(api.saveDayList).toHaveBeenCalledWith("opening", [
        "Lights",
        "Ovens",
      ])
    )
  })
})
