import { describe, expect, it } from "vite-plus/test"

import type { Job } from "@/lib/types"

import { questionsFor } from "./agent-suggestions"

describe("questionsFor", () => {
  it("offers only what the agent may read", () => {
    const texts = questionsFor(
      { can_read: ["sales", "purchases"] },
      "owner"
    ).map(({ text }) => text)
    expect(texts).toEqual(["agents.example.salesWeek", "agents.example.weOwe"])
    expect(questionsFor({ can_read: ["team"] }, "owner")).toEqual([])
  })

  it("offers only what the person may see", () => {
    const agent = {
      can_read: ["sales", "stock", "purchases", "money"],
    } as const
    const areas = (job: Job | null) => [
      ...new Set(questionsFor(agent, job).map(({ area }) => area)),
    ]
    expect(areas("manager")).toEqual(["money", "sales", "stock", "purchases"])
    expect(areas("cashier")).toEqual(["money", "sales"])
    expect(areas("kitchen")).toEqual([])
    expect(areas(null)).toEqual([])
  })

  it("stops at the limit", () => {
    expect(
      questionsFor({ can_read: ["money", "sales", "stock"] }, "owner", 3)
    ).toEqual([
      expect.objectContaining({ text: "agents.example.owes" }),
      expect.objectContaining({ text: "agents.example.salesWeek" }),
      expect.objectContaining({ text: "agents.example.reorder" }),
    ])
  })
})
