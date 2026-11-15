import { describe, expect, it } from "vite-plus/test"

import { makeView } from "@/components/database/database-model"
import type { Account, Period } from "@/lib/types"

import { accountInView, accountSearchText } from "./account-database"
import { periodInView } from "./period-database"

/*
 * The chart of accounts and the periods no longer narrow and sort
 * themselves (`viewOf`): each register gives its toolbar filters as
 * `match` and its search words as `searchText`, and the shared engine
 * applies the typed rules, the search and the sort.
 */

function account(patch: Partial<Account>): Account {
  return {
    id: "a",
    code: "1000",
    name: "Cash",
    nature: "asset",
    report_group: "current_assets",
    account_purpose: "cash",
    is_control: false,
    manual_posting_allowed: true,
    is_system: false,
    is_active: true,
    ...patch,
  }
}

const period = (status: string): Period => ({
  id: status,
  name: `${status} period`,
  starts_on: "2026-11-01",
  ends_on: "2026-11-30",
  status,
})

const view = (filters: Record<string, string[]>) =>
  makeView({ id: "all", name: "All", layout: "table", filters })

describe("accounts register match", () => {
  it("keeps every account when no toolbar filter is chosen", () => {
    expect(accountInView(account({}), view({}))).toBe(true)
  })

  it("keeps the natures a view chose", () => {
    const chosen = view({ nature: ["asset", "expense"] })
    expect(accountInView(account({ nature: "asset" }), chosen)).toBe(true)
    expect(accountInView(account({ nature: "revenue" }), chosen)).toBe(false)
  })

  it("keeps control or other accounts by the Control filter", () => {
    const control = account({ is_control: true })
    const plain = account({ is_control: false })
    expect(accountInView(control, view({ control: ["yes"] }))).toBe(true)
    expect(accountInView(plain, view({ control: ["yes"] }))).toBe(false)
    expect(accountInView(plain, view({ control: ["no"] }))).toBe(true)
  })

  it("searches the code, name and purpose", () => {
    const text = accountSearchText(
      account({ code: "1200", name: "Receivables", account_purpose: "ar" })
    )
    expect(text).toContain("1200")
    expect(text).toContain("Receivables")
    expect(text).toContain("ar")
  })
})

describe("periods register match", () => {
  it("keeps the status a view chose", () => {
    expect(periodInView(period("open"), view({}))).toBe(true)
    expect(periodInView(period("open"), view({ status: ["open"] }))).toBe(true)
    expect(periodInView(period("closed"), view({ status: ["open"] }))).toBe(
      false
    )
  })
})
