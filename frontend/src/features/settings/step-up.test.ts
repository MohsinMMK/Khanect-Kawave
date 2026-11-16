import { describe, expect, it } from "vite-plus/test"

import { GoogleWindowError } from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"
import { translate, type Translate } from "@/lib/i18n/i18n"

import { stepUpFailure } from "./step-up"

const t: Translate = (key, values) => translate("en", key, values)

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
