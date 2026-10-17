import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { GoogleWindowError } from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"
import { translate, type Translate } from "@/lib/i18n/i18n"
import type { AuthUser } from "@/lib/types"

import { confirmsWithGoogle, stepUpFailure, stepUpProof } from "./step-up"

const confirmWithGoogle = vi.hoisted(() =>
  vi.fn(async (_signal?: AbortSignal) => "confirmation-1")
)
vi.mock("@/lib/google-sign-in", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google-sign-in")>()),
  confirmWithGoogle,
}))

const t: Translate = (key, values) => translate("en", key, values)

afterEach(() => confirmWithGoogle.mockClear())

function person(signIn?: { password: boolean; google: boolean }): AuthUser {
  return {
    id: "u-1",
    username: "sara",
    role: "cashier",
    identity: {
      kind: "managed",
      email: "sara@example.test",
      email_verified: true,
      display_name: "Sara",
      ...(signIn ? { sign_in: signIn } : {}),
    },
  }
}

describe("confirmsWithGoogle", () => {
  it("is true only for a person with no password", () => {
    expect(confirmsWithGoogle(person({ password: false, google: true }))).toBe(
      true
    )
    expect(confirmsWithGoogle(person({ password: true, google: true }))).toBe(
      false
    )
    // Older servers omit `sign_in`: password only.
    expect(confirmsWithGoogle(person())).toBe(false)
    expect(confirmsWithGoogle(null)).toBe(false)
  })
})

describe("stepUpProof", () => {
  it("uses the typed password without opening Google", async () => {
    await expect(stepUpProof(false, "Current-password-2026!")).resolves.toBe(
      "Current-password-2026!"
    )
    expect(confirmWithGoogle).not.toHaveBeenCalled()
  })

  it("asks Google for a confirmation when there is no password", async () => {
    const controller = new AbortController()
    await expect(stepUpProof(true, "", controller.signal)).resolves.toEqual({
      google_confirmation: "confirmation-1",
    })
    expect(confirmWithGoogle).toHaveBeenCalledWith(controller.signal)
  })
})

describe("stepUpFailure", () => {
  const refused = new ApiRequestError("Unauthorized", 401, "unauthenticated")

  it("names a refused password", () => {
    expect(stepUpFailure(refused, false, t)).toEqual(
      new Error(t("settings.profile.passwordDialog.wrongCurrent"))
    )
  })

  it("names a refused Google check", () => {
    expect(stepUpFailure(refused, true, t)).toEqual(
      new Error(t("settings.profile.stepUp.googleRefused"))
    )
  })

  it("names a cancelled Google window", () => {
    expect(
      stepUpFailure(new GoogleWindowError("closed", "closed"), true, t)
    ).toEqual(new Error(t("settings.profile.stepUp.googleCancelled")))
  })

  it("passes other failures through unchanged", () => {
    const blocked = new GoogleWindowError("blocked", "Allow pop-ups")
    const conflict = new ApiRequestError("Conflict", 409, "conflict")
    expect(stepUpFailure(blocked, true, t)).toBe(blocked)
    expect(stepUpFailure(conflict, false, t)).toBe(conflict)
  })
})
