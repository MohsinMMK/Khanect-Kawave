import { describe, expect, it } from "vite-plus/test"

import {
  JOBS,
  jobBusinessRole,
  jobChoices,
  jobDescription,
  jobLabel,
  jobOf,
  onlyPage,
  onlyPageAllows,
} from "./jobs"
import { shopFrom } from "@/lib/business-type"
import { translate } from "./i18n/i18n"

const features = {
  ...shopFrom(undefined).features,
  table_service: true,
  rooms: false,
}

describe("jobs", () => {
  it("reads the job, else the role's own, and names a managed admin the Owner", () => {
    expect(jobOf({ role: "cashier", job: "waiter" })).toBe("waiter")
    expect(jobOf({ role: "accountant" })).toBe("accountant")
    expect(jobOf({ role: "admin", job: "surgeon" })).toBe("owner")
    expect(jobBusinessRole("owner")).toBe("admin")
    expect(jobBusinessRole("manager")).toBe("accountant")
  })

  it("offers Waiter and Kitchen with tables, or to a person who already is one", () => {
    expect(jobChoices({ ...features, rooms: true })).toEqual(JOBS)
    expect(jobChoices({ ...features, table_service: false })).toEqual([
      "owner",
      "manager",
      "accountant",
      "cashier",
    ])
    expect(
      jobChoices({ ...features, table_service: false }, "waiter")
    ).toContain("waiter")
  })

  it("keeps Kitchen and Housekeeping to their own page and Settings", () => {
    const page = onlyPage("kitchen")!
    expect(onlyPage("housekeeping")).toBe("/housekeeping")
    expect(onlyPage("waiter")).toBeUndefined()
    expect(onlyPageAllows(page, "/kitchen")).toBe(true)
    expect(onlyPageAllows(page, "/settings/profile")).toBe(true)
    expect(onlyPageAllows(page, "/kitchenette")).toBe(false)
    expect(onlyPageAllows(page, "/housekeeping")).toBe(false)
    expect(onlyPageAllows(page, "/")).toBe(false)
  })

  it("has English and Arabic words for every job", () => {
    for (const job of JOBS)
      for (const key of [jobLabel(job), jobDescription(job)]) {
        expect(translate("en", key)).not.toBe(key)
        expect(translate("ar", key)).not.toBe(translate("en", key))
      }
  })
})
