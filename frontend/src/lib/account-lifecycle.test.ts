import { describe, expect, it } from "vite-plus/test"
import { newPasswordError } from "./account-lifecycle"
describe("shared managed credential limits", () => {
  it("counts Unicode scalars and rejects control characters using the server limits", () => {
    expect(newPasswordError("🦊".repeat(14))).not.toBeNull()
    expect(newPasswordError("🦊".repeat(15))).toBeNull()
    expect(newPasswordError("a".repeat(256))).toBeNull()
    expect(newPasswordError("a".repeat(257))).not.toBeNull()
    expect(newPasswordError("valid-password-with\ncontrol")).not.toBeNull()
  })
})
