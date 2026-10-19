import { createContext, useContext } from "react"

/** A record the sidebar can open as a drawer over the current page. */
export type RecordPeekTarget = {
  kind: "customer" | "supplier" | "device"
  id: string
  /** The register the record lives in, e.g. `/customers`. */
  register: string
}

/** The register address and search key of each record that opens in place. */
const PEEK_ADDRESSES = [
  { kind: "customer", register: "/customers", key: "customer" },
  { kind: "supplier", register: "/suppliers", key: "supplier" },
  { kind: "device", register: "/devices", key: "device" },
] as const

/**
 * The record a pinned or recent address opens (`/customers?customer=<id>`),
 * or null for anything that opens as a page (invoices, quotes, pages).
 */
export function recordPeekTarget(href: string): RecordPeekTarget | null {
  const [path, query = ""] = href.split("?")
  const address = PEEK_ADDRESSES.find((entry) => entry.register === path)
  if (!address) return null
  const id = new URLSearchParams(query).get(address.key)
  return id ? { kind: address.kind, id, register: address.register } : null
}

export type RecordPeek = {
  target: RecordPeekTarget | null
  open: (target: RecordPeekTarget) => void
  close: () => void
}

export const RecordPeekContext = createContext<RecordPeek | null>(null)

/** The in-place record drawer, or null outside the app shell. */
export function useRecordPeek(): RecordPeek | null {
  return useContext(RecordPeekContext)
}
