import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { TablePager } from "@/components/table-pager"

import {
  useCursorPages,
  useRegisterPage,
  useTablePageSize,
  useTablePaging,
} from "./register-state"

afterEach(() => window.localStorage.clear())

type Row = { id: string }
const rowsOf = (count: number, from = 1): Row[] =>
  Array.from({ length: count }, (_, index) => ({ id: `r${from + index}` }))

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
}

describe("useTablePageSize", () => {
  it("defaults to Fit (25 without a measurable page), stores a chosen count per register and reads it back", () => {
    const first = renderHook(() => useTablePageSize("t.size"))
    expect(first.result.current.choice).toBe("fit")
    expect(first.result.current.pageSize).toBe(25)
    expect(first.result.current.ready).toBe(true)
    act(() => first.result.current.choose(50))
    expect(first.result.current.pageSize).toBe(50)
    expect(window.localStorage.getItem("t.size")).toBe("50")
    first.unmount()

    const again = renderHook(() => useTablePageSize("t.size"))
    expect(again.result.current.choice).toBe(50)
    const other = renderHook(() => useTablePageSize("other.size"))
    expect(other.result.current.choice).toBe("fit")
    window.localStorage.setItem("t.size", "7")
    expect(
      renderHook(() => useTablePageSize("t.size")).result.current.choice
    ).toBe("fit")
  })
})

describe("useTablePageSize when the storage key changes", () => {
  it("reads the new key's choice, so a register serving two tabs keeps each tab's size", () => {
    window.localStorage.setItem("t.tab-a.size", "50")
    const { result, rerender } = renderHook(
      ({ key }) => useTablePageSize(key),
      { initialProps: { key: "t.tab-a.size" } }
    )
    expect(result.current.choice).toBe(50)
    rerender({ key: "t.tab-b.size" })
    expect(result.current.choice).toBe("fit")
    act(() => result.current.choose(10))
    expect(window.localStorage.getItem("t.tab-b.size")).toBe("10")
    expect(window.localStorage.getItem("t.tab-a.size")).toBe("50")
    rerender({ key: "t.tab-a.size" })
    expect(result.current.choice).toBe(50)
  })
})

describe("useTablePaging", () => {
  it("cuts a full list into pages, goes back to page 1 when the filters change and clamps a page past the end", () => {
    window.localStorage.setItem("t.list.page-size", "10")
    const all = rowsOf(35)
    const { result, rerender } = renderHook(
      ({ rows, resetKey }) =>
        useTablePaging({ rows, storageKey: "t.list", resetKey }),
      { initialProps: { rows: all, resetKey: "a" } }
    )
    expect(result.current.rows.map((row) => row.id)).toEqual(
      rowsOf(10).map((row) => row.id)
    )
    expect(result.current.pager).toMatchObject({
      page: 1,
      pageSize: 10,
      rowCount: 10,
      total: 35,
    })

    act(() => result.current.pager.onPageChange(4))
    expect(result.current.rows).toHaveLength(5)
    expect(result.current.pager.page).toBe(4)

    // Rows shrink under the viewer: the last page that still exists shows.
    rerender({ rows: rowsOf(12), resetKey: "a" })
    expect(result.current.pager.page).toBe(2)
    expect(result.current.rows).toHaveLength(2)

    act(() => result.current.pager.onPageChange(2))
    rerender({ rows: rowsOf(12), resetKey: "b" })
    expect(result.current.pager.page).toBe(1)

    act(() => result.current.pager.onSizeChange(25))
    expect(result.current.pager).toMatchObject({ page: 1, pageSize: 25 })
    expect(result.current.rows).toHaveLength(12)
  })
})

describe("useRegisterPage", () => {
  it("fetches the page's offset and limit, keeps the old rows while the next page loads and reports the server total", async () => {
    window.localStorage.setItem("t.reg.page-size", "10")
    const fetchPage = vi.fn(async (offset: number, limit: number) => ({
      rows: rowsOf(limit, offset + 1),
      has_more: offset + limit < 25,
      total: 25,
    }))
    const onPageChange = vi.fn()
    const { result, rerender } = renderHook(
      ({ page }) => {
        const size = useTablePageSize("t.reg.page-size")
        return useRegisterPage<Row>({
          queryKey: ["t", "register"],
          fetchPage: (offset, limit) => fetchPage(offset, limit),
          page,
          onPageChange,
          size,
        })
      },
      { wrapper: wrapper(), initialProps: { page: 1 } }
    )
    await waitFor(() => expect(result.current.rows).toHaveLength(10))
    expect(fetchPage).toHaveBeenLastCalledWith(0, 10)
    expect(result.current.pager).toMatchObject({
      page: 1,
      pageSize: 10,
      total: 25,
      rowCount: 10,
      hasNext: true,
    })

    rerender({ page: 3 })
    // The previous page stays on screen, settling, until the new one arrives.
    expect(result.current.settling).toBe(true)
    expect(result.current.rows[0]?.id).toBe("r1")
    await waitFor(() => expect(result.current.settling).toBe(false))
    expect(fetchPage).toHaveBeenLastCalledWith(20, 10)
    expect(result.current.rows.map((row) => row.id)).toEqual(
      rowsOf(10, 21).map((row) => row.id)
    )
  })

  it("returns to page 1 when the query changes and moves back from a page past the end", async () => {
    window.localStorage.setItem("t.reg2.page-size", "10")
    const onPageChange = vi.fn()
    const { rerender } = renderHook(
      ({ scope, page }) => {
        const size = useTablePageSize("t.reg2.page-size")
        return useRegisterPage<Row>({
          queryKey: ["t", "register2", scope],
          fetchPage: async (offset) => ({
            rows: offset >= 20 ? [] : rowsOf(10, offset + 1),
            has_more: false,
            total: 20,
          }),
          page,
          onPageChange,
          size,
        })
      },
      { wrapper: wrapper(), initialProps: { scope: "a", page: 3 } }
    )
    // Page 3 of a 20-row result is empty: step back to the last page.
    await waitFor(() => expect(onPageChange).toHaveBeenCalledWith(2))
    onPageChange.mockClear()

    rerender({ scope: "b", page: 2 })
    await waitFor(() => expect(onPageChange).toHaveBeenCalledWith(1))
  })
})

describe("useRegisterPage filters, failures and callbacks", () => {
  it("goes straight to page 1 on a filter change at page 3: the old page number is never fetched for the new filter", async () => {
    window.localStorage.setItem("t.reg3.page-size", "10")
    const fetchPage = vi.fn(async (scope: string, offset: number) => ({
      rows: rowsOf(10, offset + 1),
      has_more: true,
      total: 100,
      scope,
    }))
    // The URL page lives outside the hook, as in a register.
    let urlPage = 3
    const onPageChange = vi.fn((next: number) => {
      urlPage = next
    })
    const { result, rerender } = renderHook(
      ({ scope }) => {
        const size = useTablePageSize("t.reg3.page-size")
        return useRegisterPage<Row>({
          queryKey: ["t", "register3", scope],
          fetchPage: (offset) => fetchPage(scope, offset),
          page: urlPage,
          // A new function every render, as a register passes it.
          onPageChange: (next) => onPageChange(next),
          size,
        })
      },
      { wrapper: wrapper(), initialProps: { scope: "a" } }
    )
    await waitFor(() => expect(result.current.rows).toHaveLength(10))
    expect(fetchPage).toHaveBeenLastCalledWith("a", 20)

    fetchPage.mockClear()
    rerender({ scope: "b" })
    // Page 1 at once, before the URL has followed.
    expect(result.current.pager.page).toBe(1)
    await waitFor(() => expect(onPageChange).toHaveBeenCalledWith(1))
    rerender({ scope: "b" })
    await waitFor(() => expect(fetchPage).toHaveBeenCalledWith("b", 0))
    expect(fetchPage).not.toHaveBeenCalledWith("b", 20)
    expect(onPageChange).toHaveBeenCalledTimes(1)
    expect(result.current.pager.page).toBe(1)
  })

  it("treats a known total of 0 as page 1 instead of stepping back one page per request", async () => {
    window.localStorage.setItem("t.reg4.page-size", "10")
    const fetchPage = vi.fn(async () => ({
      rows: [] as Row[],
      has_more: false,
      total: 0,
    }))
    const onPageChange = vi.fn()
    renderHook(
      () => {
        const size = useTablePageSize("t.reg4.page-size")
        return useRegisterPage<Row>({
          queryKey: ["t", "register4"],
          fetchPage: () => fetchPage(),
          page: 5,
          onPageChange,
          size,
        })
      },
      { wrapper: wrapper() }
    )
    await waitFor(() => expect(onPageChange).toHaveBeenCalledWith(1))
    expect(onPageChange).not.toHaveBeenCalledWith(4)
  })

  it("with no total, steps back one page from an empty page, then straight to page 1", async () => {
    window.localStorage.setItem("t.reg7.page-size", "10")
    const fetchPage = vi.fn(async (offset: number) => ({
      rows: offset < 20 ? rowsOf(10, offset + 1) : [],
      has_more: offset < 10,
    }))
    // A stale link to page 5000; the URL page lives outside the hook.
    let urlPage = 5000
    const onPageChange = vi.fn((next: number) => {
      urlPage = next
    })
    const { rerender } = renderHook(
      () => {
        const size = useTablePageSize("t.reg7.page-size")
        return useRegisterPage<Row>({
          queryKey: ["t", "register7"],
          fetchPage: (offset) => fetchPage(offset),
          page: urlPage,
          onPageChange: (next) => onPageChange(next),
          size,
        })
      },
      { wrapper: wrapper() }
    )
    await waitFor(() => expect(onPageChange).toHaveBeenCalledWith(4999))
    rerender()
    await waitFor(() => expect(onPageChange).toHaveBeenLastCalledWith(1))
    expect(onPageChange.mock.calls).toEqual([[4999], [1]])
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })

  it("keeps the last good page and its pager when the next page fails, and Try again reloads it", async () => {
    window.localStorage.setItem("t.reg5.page-size", "10")
    let failPage = false
    const fetchPage = vi.fn(async (offset: number) => {
      if (offset === 10 && failPage) throw new Error("offline")
      return { rows: rowsOf(10, offset + 1), has_more: true, total: 40 }
    })
    const { result, rerender } = renderHook(
      ({ page }) => {
        const size = useTablePageSize("t.reg5.page-size")
        return useRegisterPage<Row>({
          queryKey: ["t", "register5"],
          fetchPage: (offset) => fetchPage(offset),
          page,
          onPageChange: () => {},
          size,
        })
      },
      { wrapper: wrapper(), initialProps: { page: 1 } }
    )
    await waitFor(() => expect(result.current.rows).toHaveLength(10))
    failPage = true
    rerender({ page: 2 })
    await waitFor(() => expect(result.current.query.isError).toBe(true))
    // Page 1's rows, the pager and a retry stay; no error replaces the register.
    expect(result.current.error).toBeNull()
    expect(result.current.rows[0]?.id).toBe("r1")
    expect(result.current.pager).toMatchObject({
      page: 2,
      offset: 0,
      total: 40,
      pending: false,
    })
    expect(result.current.pager.failure).toBeDefined()

    failPage = false
    act(() => result.current.pager.failure?.onRetry())
    await waitFor(() => expect(result.current.rows[0]?.id).toBe("r11"))
    expect(result.current.pager.failure).toBeUndefined()
    expect(result.current.pager.offset).toBe(10)
  })

  it("reports the error when there are no rows to keep", async () => {
    const { result } = renderHook(
      () => {
        const size = useTablePageSize("t.reg6.page-size")
        return useRegisterPage<Row>({
          queryKey: ["t", "register6"],
          fetchPage: async () => {
            throw new Error("offline")
          },
          page: 1,
          onPageChange: () => {},
          size,
        })
      },
      { wrapper: wrapper() }
    )
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error))
    expect(result.current.rows).toHaveLength(0)
  })

  it("names the rows on screen, not the page asked for, while the next page loads", async () => {
    window.localStorage.setItem("t.reg7.page-size", "10")
    const { result, rerender } = renderHook(
      ({ page }) => {
        const size = useTablePageSize("t.reg7.page-size")
        return useRegisterPage<Row>({
          queryKey: ["t", "register7"],
          fetchPage: async (offset) => ({
            rows: rowsOf(offset >= 20 ? 5 : 10, offset + 1),
            has_more: offset < 20,
            total: 25,
          }),
          page,
          onPageChange: () => {},
          size,
        })
      },
      { wrapper: wrapper(), initialProps: { page: 2 } }
    )
    await waitFor(() => expect(result.current.rows).toHaveLength(10))
    rerender({ page: 3 })
    expect(result.current.settling).toBe(true)
    expect(result.current.pager).toMatchObject({ page: 3, offset: 10 })
    // The pager names page 2's rows, still on screen.
    const shown = render(<TablePager {...result.current.pager} />)
    expect(screen.getByRole("status")).toHaveTextContent("11–20 of 25")
    shown.unmount()
    await waitFor(() => expect(result.current.settling).toBe(false))
    expect(result.current.pager).toMatchObject({ offset: 20, rowCount: 5 })
  })
})

describe("useCursorPages", () => {
  it("walks forward with each page's cursor, steps back through the stack, and starts again on a new filter or size", async () => {
    window.localStorage.setItem("t.cur.page-size", "10")
    const fetchPage = vi.fn(async (cursor: string | null, limit: number) => {
      const start = cursor ? Number(cursor) : 0
      return {
        rows: rowsOf(limit, start + 1),
        next_cursor: start + limit < 30 ? String(start + limit) : null,
        has_more: start + limit < 30,
      }
    })
    const { result, rerender } = renderHook(
      ({ scope }) => {
        const size = useTablePageSize("t.cur.page-size")
        return useCursorPages<Row>({
          queryKey: ["t", "cursor", scope],
          fetchPage: (cursor, limit) => fetchPage(cursor, limit),
          size,
        })
      },
      { wrapper: wrapper(), initialProps: { scope: "a" } }
    )
    await waitFor(() => expect(result.current.rows).toHaveLength(10))
    expect(result.current.pager).toMatchObject({
      page: 1,
      cursorOnly: true,
      hasNext: true,
    })
    expect(result.current.pager.total).toBeUndefined()

    act(() => result.current.pager.onPageChange(2))
    await waitFor(() => expect(result.current.rows[0]?.id).toBe("r11"))
    expect(fetchPage).toHaveBeenLastCalledWith("10", 10)
    act(() => result.current.pager.onPageChange(3))
    await waitFor(() => expect(result.current.rows[0]?.id).toBe("r21"))
    expect(result.current.pager.hasNext).toBe(false)
    // Nothing beyond the last page; a jump past the stack is ignored.
    act(() => result.current.pager.onPageChange(4))
    expect(result.current.pager.page).toBe(3)

    act(() => result.current.pager.onPageChange(2))
    await waitFor(() => expect(result.current.rows[0]?.id).toBe("r11"))
    expect(result.current.pager.page).toBe(2)

    rerender({ scope: "b" })
    await waitFor(() => expect(result.current.pager.page).toBe(1))
    await waitFor(() => expect(result.current.rows[0]?.id).toBe("r1"))

    act(() => result.current.pager.onPageChange(2))
    await waitFor(() => expect(result.current.pager.page).toBe(2))
    act(() => result.current.pager.onSizeChange(25))
    await waitFor(() => expect(result.current.pager.page).toBe(1))
    expect(result.current.pager.pageSize).toBe(25)
  })

  it("forgets the pages visited when the filter changes: A, B, A starts A on its first page", async () => {
    window.localStorage.setItem("t.cur2.page-size", "10")
    const fetchPage = vi.fn(async (cursor: string | null, limit: number) => {
      const start = cursor ? Number(cursor) : 0
      return {
        rows: rowsOf(limit, start + 1),
        next_cursor: String(start + limit),
        has_more: true,
      }
    })
    const { result, rerender } = renderHook(
      ({ scope }) => {
        const size = useTablePageSize("t.cur2.page-size")
        return useCursorPages<Row>({
          queryKey: ["t", "cursor2", scope],
          fetchPage: (cursor, limit) => fetchPage(cursor, limit),
          size,
        })
      },
      { wrapper: wrapper(), initialProps: { scope: "a" } }
    )
    await waitFor(() => expect(result.current.rows).toHaveLength(10))
    act(() => result.current.pager.onPageChange(2))
    await waitFor(() => expect(result.current.pager.page).toBe(2))
    await waitFor(() => expect(result.current.rows[0]?.id).toBe("r11"))

    rerender({ scope: "b" })
    expect(result.current.pager.page).toBe(1)
    await waitFor(() => expect(result.current.rows[0]?.id).toBe("r1"))
    rerender({ scope: "a" })
    expect(result.current.pager.page).toBe(1)
    await waitFor(() => expect(result.current.rows[0]?.id).toBe("r1"))
  })

  it("keeps the last good page and its pager when a page fails", async () => {
    window.localStorage.setItem("t.cur3.page-size", "10")
    const fetchPage = vi.fn(async (cursor: string | null) => {
      if (cursor === "10") throw new Error("offline")
      return { rows: rowsOf(10), next_cursor: "10", has_more: true }
    })
    const { result } = renderHook(
      () => {
        const size = useTablePageSize("t.cur3.page-size")
        return useCursorPages<Row>({
          queryKey: ["t", "cursor3"],
          fetchPage: (cursor) => fetchPage(cursor),
          size,
          retry: false,
        })
      },
      { wrapper: wrapper() }
    )
    await waitFor(() => expect(result.current.rows).toHaveLength(10))
    act(() => result.current.pager.onPageChange(2))
    await waitFor(() => expect(result.current.query.isError).toBe(true))
    expect(result.current.error).toBeNull()
    expect(result.current.rows).toHaveLength(10)
    expect(result.current.pager).toMatchObject({
      page: 2,
      offset: 0,
      hasNext: false,
    })
    expect(result.current.pager.failure).toBeDefined()
    // Previous still works.
    act(() => result.current.pager.onPageChange(1))
    await waitFor(() => expect(result.current.pager.page).toBe(1))
    await waitFor(() => expect(result.current.pager.failure).toBeUndefined())
  })

  it("keeps the rows on screen only while keepRows allows it", async () => {
    const { result, rerender } = renderHook(
      ({ kind }) => {
        const size = useTablePageSize("t.keep.page-size")
        return useCursorPages<Row, { kind: string; rows: Row[] }>({
          queryKey: ["t", "keep", kind],
          fetchPage: async () => ({ kind, rows: rowsOf(2) }),
          size,
          keepRows: (previous) => previous.kind === kind,
        })
      },
      { wrapper: wrapper(), initialProps: { kind: "sales" } }
    )
    await waitFor(() => expect(result.current.rows).toHaveLength(2))
    rerender({ kind: "dues" })
    // Another report's rows never stand in.
    expect(result.current.rows).toHaveLength(0)
  })
})
