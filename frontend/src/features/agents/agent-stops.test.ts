import { describe, expect, it } from "vite-plus/test"

import { ApiRequestError } from "@/lib/http"
import { translate, type Translate } from "@/lib/i18n/i18n"

import { stopOfAnswer, stopOfError, stopPart } from "./agent-stops"

const en: Translate = (key, values) => translate("en", key, values)
const ar: Translate = (key, values) => translate("ar", key, values)

const REFUSED = [
  "ai_off",
  "ai_paused",
  "ai_plan_ended",
  "ai_no_plan",
  "ai_limit_reached",
  "ai_person_limit",
  "ai_month_limit",
  "ai_key_problem",
  "ai_answer_pending",
  "ai_busy",
]
const FAILED = [
  "ai_key_refused",
  "ai_key_no_credit",
  "ai_service_down",
  "ai_too_slow",
  "ai_empty",
  "ai_interrupted",
  "ai_stopped",
]
const ALL = [...REFUSED, ...FAILED, "ai_something_new"]

const RESETS = "2026-12-31T21:00:00Z"
const part = (code: string, owner: boolean, t = en) =>
  stopPart(
    { code, owner, resetsAt: RESETS, keyStatus: null },
    t,
    t === en ? "en" : "ar"
  )
const labels = (code: string, owner: boolean) =>
  part(code, owner).actions!.map(({ label }) => label)

describe("stops", () => {
  it.each(ALL)("has words for %s, for everyone, in both languages", (code) => {
    for (const owner of [true, false])
      for (const t of [en, ar]) {
        const { title, detail } = part(code, owner, t)
        for (const words of [title, detail]) {
          expect(words).toBeTruthy()
          expect(words).not.toMatch(/ai_|agents\.|[{}!]/)
        }
      }
  })

  it.each(ALL)("tells staff nothing about money for %s", (code) => {
    const { title, detail, actions } = part(code, false)
    const said = [title, detail, ...actions!.map(({ label }) => label)].join()
    expect(said).not.toMatch(
      /plan|key|pay|renew|money|limit|counted|settings|set up|OpenAI|DeepSeek/i
    )
    expect(actions!.every(({ id }) => id === "again")).toBe(true)
  })

  it("tells staff that their own questions are used up, and until when", () => {
    const stop = {
      code: "ai_person_limit",
      owner: false,
      resetsAt: RESETS,
      keyStatus: null,
    }
    expect(stopPart(stop, en, "en")).toMatchObject({
      title: "You used all the questions one person can ask",
      detail: "You can ask again on 1 January.",
      actions: [],
    })
    expect(stopPart(stop, ar, "ar").detail).toBe(
      "يمكنك السؤال مرة أخرى في 1 يناير."
    )
    expect(stopPart({ ...stop, resetsAt: null }, en, "en").detail).toBe(
      "Ask the owner if you need more."
    )
  })

  it("gives the owner the way out of each stop", () => {
    expect(labels("ai_off", true)).toEqual(["Set up AI"])
    expect(labels("ai_no_plan", true)).toEqual(["Set up AI"])
    expect(labels("ai_plan_ended", true)).toEqual(["Renew", "Use your own key"])
    expect(labels("ai_limit_reached", true)).toEqual([
      "Add questions",
      "Use your own key",
    ])
    expect(labels("ai_person_limit", true)).toEqual(["Open AI settings"])
    expect(labels("ai_month_limit", true)).toEqual(["Open AI settings"])
    expect(labels("ai_key_problem", true)).toEqual(["Open AI settings"])
    expect(labels("ai_key_refused", true)).toEqual([
      "Open AI settings",
      "Try again",
    ])
    expect(labels("ai_answer_pending", true)).toEqual([])
    for (const code of ["ai_busy", "ai_paused", ...FAILED.slice(2)])
      expect(labels(code, true)).toEqual(["Try again"])
  })

  it("asks for a few minutes when too many questions came in", () => {
    expect(part("ai_busy", false)).toMatchObject({
      title: "Too many questions right now",
      detail: "Wait a few minutes, then try again.",
    })
  })

  it("says when questions come back, with their number once it is known", () => {
    expect(part("ai_limit_reached", true).detail).toBe(
      "You get more on 1 January."
    )
    const stop = {
      code: "ai_limit_reached",
      owner: true,
      resetsAt: RESETS,
      keyStatus: null,
    }
    const plan = { questions: 1_000 } as never
    expect(stopPart(stop, en, "en", { plan, key: null }).detail).toBe(
      "You get 1,000 more on 1 January."
    )
    expect(stopPart(stop, ar, "ar", { plan, key: null }).detail).toBe(
      "تحصل على 1,000 أخرى في 1 يناير."
    )
    // The shop's own plan gives its number, not an AI plan that ended.
    const mine = (resets_at: string) =>
      stopPart(stop, en, "en", {
        included: { questions: 50, resets_at } as never,
        plan,
        key: null,
      }).detail
    expect(mine(RESETS)).toBe("You get 50 more on 1 January.")
    expect(mine("2026-12-20T21:00:00Z")).toBe("You get more on 1 January.")
    expect(stopPart({ ...stop, resetsAt: null }, en, "en").detail).toBe(
      "Add more to keep asking."
    )
  })

  it("names the company of a key that stopped once it is known", () => {
    const stop = {
      code: "ai_key_problem",
      owner: true,
      resetsAt: null,
      keyStatus: "no_credit",
    }
    expect(stopPart(stop, en, "en").title).toBe("Your AI key stopped working")
    const named = stopPart(stop, en, "en", {
      plan: null,
      key: { provider: "openai" } as never,
    })
    expect(named.title).toBe("Your OpenAI key stopped working")
    expect(named.detail).toBe("OpenAI says the account has no money left.")
  })

  it("believes the server about who is the owner", () => {
    const error = new ApiRequestError("No", 409, "ai_limit_reached", {
      details: { owner: false, resets_at: RESETS },
    })
    expect(stopOfError(error, true)).toEqual({
      code: "ai_limit_reached",
      owner: false,
      resetsAt: RESETS,
      keyStatus: null,
    })
    expect(
      stopOfError(new ApiRequestError("No", 409, "stale"), true)
    ).toBeNull()
    expect(stopOfError(new Error("offline"), true)).toBeNull()
    expect(stopOfAnswer("ai_empty", false).owner).toBe(false)
  })
})
