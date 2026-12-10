import { describe, expect, it } from "vite-plus/test"

import {
  JOBS,
  jobBusinessRole,
  jobChoices,
  jobDescription,
  jobLabel,
  jobOf,
  kitchenMayOpen,
} from "./jobs"
import { translate } from "./i18n/i18n"

describe("jobs", () => {
  it("reads the job, else the role's own, and names a managed admin the Owner", () => {
    expect(jobOf({ role: "cashier", job: "waiter" })).toBe("waiter")
    expect(jobOf({ role: "accountant" })).toBe("accountant")
    expect(jobOf({ role: "admin", job: "surgeon" })).toBe("owner")
    expect(jobBusinessRole("owner")).toBe("admin")
    expect(jobBusinessRole("manager")).toBe("accountant")
  })

  it("offers Waiter and Kitchen with tables, or to a person who already is one", () => {
    expect(jobChoices(true)).toEqual(JOBS)
    expect(jobChoices(false)).toEqual([
      "owner",
      "manager",
      "accountant",
      "cashier",
    ])
    expect(jobChoices(false, "waiter")).toContain("waiter")
  })

  it("keeps the kitchen to its tickets and Settings", () => {
    expect(kitchenMayOpen("/kitchen")).toBe(true)
    expect(kitchenMayOpen("/settings/profile")).toBe(true)
    expect(kitchenMayOpen("/kitchenette")).toBe(false)
    expect(kitchenMayOpen("/")).toBe(false)
  })

  it("has English and Arabic words for every job", () => {
    for (const job of JOBS)
      for (const key of [jobLabel(job), jobDescription(job)]) {
        expect(translate("en", key)).not.toBe(key)
        expect(translate("ar", key)).not.toBe(translate("en", key))
      }
  })
})
