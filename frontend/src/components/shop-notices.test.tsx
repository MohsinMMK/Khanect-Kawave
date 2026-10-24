import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "@/lib/appearance"

import { ShopNoticesBar } from "./shop-notices"

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const NOTICE = {
  announcement_id: "an-1",
  kind: "news",
  title_en: "New reports",
  body_en: "Find them under Money.",
  title_ar: "تقارير جديدة",
  body_ar: "تجدها في المال.",
  starts_at: "2026-10-24T08:00:00Z",
  ends_at: null,
  dismissible: true,
}

function mockNotices(answer: () => Response) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()
      if ((init?.method ?? "GET") === "POST")
        return new Response(null, { status: 204 })
      return url === "/api/announcements"
        ? answer()
        : json({ error: { code: "not_found", message: "not_found" } }, 404)
    }
  )
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

function renderBar() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <ShopNoticesBar />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("ShopNoticesBar", () => {
  it("shows maintenance and a notice, and hides a dismissible notice", async () => {
    const user = userEvent.setup()
    let notices = [NOTICE]
    const fetchMock = mockNotices(() =>
      json({
        notices,
        maintenance: {
          starts_at: "2026-10-24T20:00:00Z",
          ends_at: "2026-10-24T21:00:00Z",
          active: false,
        },
      })
    )
    renderBar()

    expect(
      await screen.findByText("Kawave maintenance is planned")
    ).toBeInTheDocument()
    expect(screen.getByText("Find them under Money.")).toBeInTheDocument()

    notices = []
    await user.click(
      screen.getByRole("button", { name: "Hide notice: New reports" })
    )
    await waitFor(() =>
      expect(screen.queryByText("New reports")).not.toBeInTheDocument()
    )
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          url === "/api/announcements/an-1/dismiss" && init?.method === "POST"
      )
    ).toBe(true)
  })

  it("reads the Arabic words in Arabic and English when there are none", async () => {
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, language: "ar" })
    )
    mockNotices(() =>
      json({
        notices: [
          NOTICE,
          {
            ...NOTICE,
            announcement_id: "an-2",
            kind: "problem",
            title_en: "Slow printing",
            body_en: "",
            title_ar: "",
            body_ar: "",
            dismissible: false,
          },
        ],
        maintenance: null,
      })
    )
    renderBar()

    expect(await screen.findByText("تقارير جديدة")).toBeInTheDocument()
    expect(screen.getByText("Slow printing")).toBeInTheDocument()
    expect(screen.getAllByRole("button")).toHaveLength(1)
  })

  it("shows nothing when no notice applies or the read fails", async () => {
    const fetchMock = mockNotices(() =>
      json({ error: { code: "internal", message: "internal" } }, 500)
    )
    const { container } = renderBar()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
