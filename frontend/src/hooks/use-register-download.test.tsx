import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

const toastMocks = vi.hoisted(() => ({
  info: vi.fn(),
  error: vi.fn(),
  loading: vi.fn(() => "t1"),
  dismiss: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: toastMocks }))

import { ApiRequestError } from "@/lib/http"

import { useRegisterDownload } from "./use-register-download"

type Row = { id: string; name: string }
const columns = [{ header: "Name", value: (row: Row) => row.name }]

let saved: {
  name: string
  text: Promise<string>
  bytes: Promise<ArrayBuffer>
}[] = []

beforeEach(() => {
  saved = []
  vi.stubGlobal("URL", {
    createObjectURL: (blob: Blob) => {
      saved.push({
        name: "",
        text: blob.text(),
        bytes: blob.arrayBuffer(),
      })
      return "blob:x"
    },
    revokeObjectURL: () => {},
  })
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    saved[saved.length - 1].name = this.download
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Object.values(toastMocks).forEach((mock) => mock.mockClear())
})

function choose(action: ReturnType<typeof useRegisterDownload>, label: string) {
  const item = action.submenu?.find((choice) => choice.label === label)
  if (!item) throw new Error(`No ${label} choice`)
  act(() => item.onSelect())
}

describe("useRegisterDownload", () => {
  it("offers CSV, Excel and PDF under Download with an icon", () => {
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({
        name: "Invoices",
        columns,
        rows: [{ id: "1", name: "A" }],
      })
    )
    expect(result.current.label).toBe("Download")
    expect(result.current.icon).toBeDefined()
    expect(result.current.submenu?.map((choice) => choice.label)).toEqual([
      "CSV",
      "Excel",
      "PDF",
    ])
    expect(result.current.disabled).toBe(false)
  })

  it("is unavailable with no rows", () => {
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({ name: "Invoices", columns, rows: [] })
    )
    expect(result.current.disabled).toBe(true)
  })

  it("downloads loaded rows as CSV with a dated name", async () => {
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({
        name: "Invoices",
        columns,
        rows: [{ id: "1", name: "=cmd" }],
      })
    )
    choose(result.current, "CSV")
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].name).toMatch(/^invoices-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(await saved[0].text).toContain('"\'=cmd"')
    expect(toastMocks.info).not.toHaveBeenCalled()
  })

  it("collects paged rows up to the bound, shows the busy state and says it was cut short", async () => {
    let release: (rows: { rows: Row[]; truncated: boolean }) => void = () => {}
    const load = vi.fn(
      () =>
        new Promise<{ rows: Row[]; truncated: boolean }>(
          (resolve) => (release = resolve)
        )
    )
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({ name: "Customers", columns, load })
    )
    choose(result.current, "Excel")
    await waitFor(() => expect(result.current.disabled).toBe(true))
    expect(result.current.label).toBe("Preparing download")
    expect(toastMocks.loading).toHaveBeenCalled()
    expect(load).toHaveBeenCalledWith(5000)
    release({ rows: [{ id: "1", name: "A" }], truncated: true })
    await waitFor(() => expect(result.current.disabled).toBe(false))
    expect(saved[0].name).toMatch(/^customers-.*\.xlsx$/)
    expect(toastMocks.info).toHaveBeenCalledWith(
      "Showing first 5,000. Narrow the filters for the rest."
    )
    expect(toastMocks.dismiss).toHaveBeenCalledWith("t1")
  })

  it("bounds PDF at 1,000 rows and prints", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {})
    const load = vi.fn(async (limit: number) => ({
      rows: [{ id: "1", name: "A" }],
      truncated: limit === 1000,
    }))
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({ name: "Customers", columns, load })
    )
    choose(result.current, "PDF")
    await waitFor(() => expect(print).toHaveBeenCalled())
    expect(load).toHaveBeenCalledWith(1000)
    expect(toastMocks.info).toHaveBeenCalledWith(
      "Showing first 1,000. Narrow the filters for the rest."
    )
  })

  it("saves the screen's server CSV as it came and says when it was cut short", async () => {
    const serverCsv = vi.fn(async () => ({
      text: '"Date","Total"\r\n"2026-10-27","12.50"',
      truncated: true,
    }))
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({
        name: "Sales",
        columns,
        rows: [{ id: "1", name: "A" }],
        serverCsv,
      })
    )
    choose(result.current, "CSV")
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(serverCsv).toHaveBeenCalledWith(5000)
    // One byte order mark for spreadsheet apps, then the server text as sent.
    expect(
      Array.from(new Uint8Array(await saved[0].bytes).slice(0, 3))
    ).toEqual([0xef, 0xbb, 0xbf])
    expect(await saved[0].text).toBe('"Date","Total"\r\n"2026-10-27","12.50"')
    expect(toastMocks.info).toHaveBeenCalledWith(
      "Showing first 5,000. Narrow the filters for the rest."
    )
  })

  it("collects the rows itself when the server finds its CSV too large", async () => {
    const serverCsv = vi
      .fn()
      .mockRejectedValueOnce(new ApiRequestError("Too many", 409, "conflict"))
    const load = vi.fn(async () => ({
      rows: [{ id: "1", name: "A" }],
      truncated: false,
    }))
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({ name: "Stock", columns, serverCsv, load })
    )
    choose(result.current, "CSV")
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(load).toHaveBeenCalledWith(5000)
    expect(await saved[0].text).toBe('"Name"\r\n"A"')
    expect(toastMocks.error).not.toHaveBeenCalled()
  })

  it("says there is nothing to download instead of saving an empty file", async () => {
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({ name: "Transfers", columns, rows: () => [] })
    )
    expect(result.current.disabled).toBe(false)
    choose(result.current, "Excel")
    await waitFor(() =>
      expect(toastMocks.info).toHaveBeenCalledWith(
        "Nothing matches, so there is nothing to download."
      )
    )
    expect(saved).toHaveLength(0)
  })

  it("says so when the download fails", async () => {
    const serverCsv = vi.fn().mockRejectedValueOnce(new Error("no"))
    const { result } = renderHook(() =>
      useRegisterDownload<Row>({
        name: "Sales",
        columns,
        rows: [{ id: "1", name: "A" }],
        serverCsv,
      })
    )
    choose(result.current, "CSV")
    await waitFor(() =>
      expect(toastMocks.error).toHaveBeenCalledWith(
        "The download could not be prepared. Try again."
      )
    )
    expect(saved).toHaveLength(0)
  })
})
