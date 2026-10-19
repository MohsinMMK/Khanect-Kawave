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
  it("uses the typed password without Google, and asks Google only when there is no password", async () => {
    await expect(stepUpProof(false, "Current-password-2026!")).resolves.toBe(
      "Current-password-2026!"
    )
    expect(confirmWithGoogle).not.toHaveBeenCalled()

    const controller = new AbortController()
    await expect(stepUpProof(true, "", controller.signal)).resolves.toEqual({
      google_confirmation: "confirmation-1",
    })
    expect(confirmWithGoogle).toHaveBeenCalledWith(controller.signal)
  })
})

describe("stepUpFailure", () => {
  it("names a refused password, a refused Google check and a cancelled window, and passes other failures through", () => {
    const refused = new ApiRequestError("Unauthorized", 401, "unauthenticated")
    expect(stepUpFailure(refused, false, t)).toEqual(
      new Error(t("settings.profile.passwordDialog.wrongCurrent"))
    )
    expect(stepUpFailure(refused, true, t)).toEqual(
      new Error(t("settings.profile.stepUp.googleRefused"))
    )
    expect(
      stepUpFailure(new GoogleWindowError("closed", "closed"), true, t)
    ).toEqual(new Error(t("settings.profile.stepUp.googleCancelled")))

    const blocked = new GoogleWindowError("blocked", "Allow pop-ups")
    const conflict = new ApiRequestError("Conflict", 409, "conflict")
    expect(stepUpFailure(blocked, true, t)).toBe(blocked)
    expect(stepUpFailure(conflict, false, t)).toBe(conflict)
  })
})
