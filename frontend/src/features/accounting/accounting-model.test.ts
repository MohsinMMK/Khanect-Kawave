import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { downloadCsv as download } from "@/lib/csv-download"

const UTF8_BOM = [0xef, 0xbb, 0xbf]

let blobs: Blob[] = []
let clicked: HTMLAnchorElement[] = []
let revoked: string[] = []

function stubDownload() {
  blobs = []
  clicked = []
  revoked = []
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    clicked.push(this)
  })
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn((blob: Blob) => {
      blobs.push(blob)
      return "blob:csv"
    }),
    revokeObjectURL: vi.fn((url: string) => {
      revoked.push(url)
    }),
  })
}

async function bytesOf(blob: Blob): Promise<number[]> {
  return [...new Uint8Array(await blob.arrayBuffer())]
}

function hasSingleLeadingBom(bytes: number[]): boolean {
  if (
    bytes[0] !== UTF8_BOM[0] ||
    bytes[1] !== UTF8_BOM[1] ||
    bytes[2] !== UTF8_BOM[2]
  ) {
    return false
  }
  for (let i = 3; i + 2 < bytes.length; i += 1) {
    if (
      bytes[i] === UTF8_BOM[0] &&
      bytes[i + 1] === UTF8_BOM[1] &&
      bytes[i + 2] === UTF8_BOM[2] &&
      i === 3
    ) {
      return false
    }
  }
  return true
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("download", () => {
  it("sets UTF-8 CSV type with single BOM and preserves filename/click/revoke", async () => {
    vi.useFakeTimers()
    stubDownload()
    download("trial-balance.csv", "a,b\n1,2\n")
    expect(blobs).toHaveLength(1)
    expect(blobs[0].type).toBe("text/csv;charset=utf-8")
    const bytes = await bytesOf(blobs[0])
    expect(bytes.slice(0, 3)).toEqual(UTF8_BOM)
    expect(hasSingleLeadingBom(bytes)).toBe(true)
    expect(bytes).toEqual([...new TextEncoder().encode("\uFEFFa,b\n1,2\n")])
    expect(clicked).toHaveLength(1)
    expect(clicked[0].download).toBe("trial-balance.csv")
    expect(clicked[0].href).toBe("blob:csv")
    // Released a moment later, so Safari and Firefox keep the download.
    expect(revoked).toEqual([])
    vi.advanceTimersByTime(1000)
    expect(revoked).toEqual(["blob:csv"])
    vi.useRealTimers()
  })

  it("does not duplicate BOM when text already starts with FEFF", async () => {
    stubDownload()
    download("prefixed.csv", "\uFEFFa,b\n")
    const bytes = await bytesOf(blobs[0])
    expect(bytes).toEqual([...new TextEncoder().encode("\uFEFFa,b\n")])
    expect(hasSingleLeadingBom(bytes)).toBe(true)
  })

  it("keeps exact bytes after BOM for empty/Arabic/leading-zero/huge-decimal/quotes/newlines/opaque content", async () => {
    stubDownload()
    const cases = [
      "",
      "name,amount\nمبيعات,100.00\n",
      "sku,qty\n007,00123\n",
      "amount\n12345678901234567890.123456789\n",
      'memo\n"=SUM(A1)"\n"a""b\nc"\n"line1\nline2"\n',
      "memo\n'=SUM(A1)\n",
      'memo\n"\'=SUM(1,2)"\n',
    ]
    for (const [index, text] of cases.entries()) {
      blobs = []
      download(`case-${index}.csv`, text)
      const bytes = await bytesOf(blobs[0])
      const body = text.startsWith("\uFEFF") ? text : `\uFEFF${text}`
      expect(bytes).toEqual([...new TextEncoder().encode(body)])
      expect(hasSingleLeadingBom(bytes)).toBe(true)
      expect(bytes.slice(3)).toEqual([...new TextEncoder().encode(text)])
    }
  })

  it("preserves server-neutralized formula prefix bytes exactly after BOM", async () => {
    stubDownload()
    // Server csv_text prefixes leading =,+,-,@,tab with ' then CSV-quotes
    // only when the field contains ,/" or newline (backend reports.rs).
    // download() must not sanitize or alter these bytes; BOM only.
    const cases = ["memo\n'=SUM(A1)\n", 'memo\n"\'=SUM(1,2)"\n']
    for (const [index, text] of cases.entries()) {
      blobs = []
      download(`neutralized-${index}.csv`, text)
      const bytes = await bytesOf(blobs[0])
      expect(bytes).toEqual([...new TextEncoder().encode(`\uFEFF${text}`)])
      expect(hasSingleLeadingBom(bytes)).toBe(true)
      expect(bytes.slice(3)).toEqual([...new TextEncoder().encode(text)])
    }
  })

  it("keeps original rows byte-equal after BOM", async () => {
    stubDownload()
    const text = "code,name,balance\n4000,Sales,100.00\n"
    download("rows.csv", text)
    const bytes = await bytesOf(blobs[0])
    expect(bytes).toEqual([...new TextEncoder().encode(`\uFEFF${text}`)])
  })
})
