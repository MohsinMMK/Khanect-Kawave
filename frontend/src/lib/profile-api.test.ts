import { describe, expect, it } from "vite-plus/test"

import { joinDisplayName, splitDisplayName } from "@/lib/profile-api"

describe("display name parts", () => {
  it("splits at the first space and joins without stray spaces", () => {
    expect(splitDisplayName("  Mohammed Al Thani ")).toEqual({
      first: "Mohammed",
      last: "Al Thani",
    })
    expect(splitDisplayName("Sara")).toEqual({ first: "Sara", last: "" })
    expect(splitDisplayName("")).toEqual({ first: "", last: "" })
    expect(joinDisplayName("  Sara", "Khan ")).toBe("Sara Khan")
    expect(joinDisplayName("Sara", "  ")).toBe("Sara")
    expect(joinDisplayName("", "")).toBe("")
  })
})
