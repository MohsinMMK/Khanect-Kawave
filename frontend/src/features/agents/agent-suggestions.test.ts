import { describe, expect, it } from "vite-plus/test"

import { questionsFor } from "./agent-suggestions"

describe("questionsFor", () => {
  it("offers only what the agent may read", () => {
    const texts = questionsFor({ can_read: ["sales", "purchases"] }).map(
      ({ text }) => text
    )
    expect(texts).toEqual(["agents.example.salesWeek", "agents.example.weOwe"])
    expect(questionsFor({ can_read: ["team"] })).toEqual([])
  })

  it("stops at the limit", () => {
    expect(questionsFor({ can_read: ["money", "sales", "stock"] }, 3)).toEqual([
      expect.objectContaining({ text: "agents.example.owes" }),
      expect.objectContaining({ text: "agents.example.salesWeek" }),
      expect.objectContaining({ text: "agents.example.reorder" }),
    ])
  })
})
