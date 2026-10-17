import { vi } from "vite-plus/test"

// Module factories shared by the sell-workspace.*.test.tsx files. Each file
// calls vi.mock itself so the mock stays hoisted above its imports.

export async function saleApiMock(importOriginal: <T>() => Promise<T>) {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    fetchPosHeldCartPage: vi.fn(async () => ({ items: [], next_cursor: null })),
    previewPromotions: vi.fn(async (body: { lines: { gross: string }[] }) => {
      const gross = body.lines.reduce(
        (total, line) => total + Number(line.gross),
        0
      )
      return {
        discount: "0.00",
        net: gross.toFixed(2),
        token: "reviewed-promotion-token",
      }
    }),
  }
}

export function sidebarMock() {
  return {
    SidebarTrigger: ({ className }: { className?: string }) => (
      <button type="button" className={className} aria-label="Toggle Sidebar" />
    ),
  }
}
