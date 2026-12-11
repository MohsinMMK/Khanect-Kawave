import { describe, expect, it } from "vite-plus/test"

import { cardAllowed } from "./dashboard-catalogue"
import {
  DASHBOARD_MAX_CARDS,
  addCard,
  defaultDashboards,
  duplicateCard,
  moveCard,
  packCards,
  readDashboards,
  removeCard,
  resizeCard,
  visibleDashboard,
  type Dashboard,
  type DashboardCard,
} from "./dashboard-layout"

function card(id: string, w: number, h: number): DashboardCard {
  return { id, kind: "sales_today", w, h, x: 0, y: 0 }
}

function board(cards: DashboardCard[]): Dashboard {
  return { id: "d", name: "Test", layout: "dashboard", cards: packCards(cards) }
}

const places = (dashboard: Dashboard) =>
  dashboard.cards.map(({ id, x, y }) => `${id}@${x},${y}`)

describe("dashboard layout", () => {
  it("packs cards in reading order into the first place each fits", () => {
    const packed = board([
      card("a", 3, 2),
      card("b", 3, 2),
      card("c", 8, 4),
      card("d", 4, 4),
      card("e", 12, 2),
    ])
    expect(places(packed)).toEqual([
      "a@0,0",
      "b@3,0",
      "c@0,2",
      "d@8,0",
      "e@0,6",
    ])
  })

  it("lays the standard Overview out as approved: four figures, then charts", () => {
    const [overview] = defaultDashboards()
    expect(overview!.name).toBe("Overview")
    expect(places(overview!).slice(0, 6)).toEqual([
      "overview-1@0,0",
      "overview-2@3,0",
      "overview-3@6,0",
      "overview-4@9,0",
      "overview-5@0,2",
      "overview-6@8,2",
    ])
  })

  it("moves, resizes within bounds, duplicates and removes, repacking each time", () => {
    let dashboard = board([card("a", 3, 2), card("b", 3, 2), card("c", 6, 4)])
    dashboard = moveCard(dashboard, "c", 0)
    expect(places(dashboard)).toEqual(["c@0,0", "a@6,0", "b@9,0"])

    dashboard = resizeCard(dashboard, "a", { w: 40, h: 1 })
    const resized = dashboard.cards.find((entry) => entry.id === "a")!
    expect([resized.w, resized.h]).toEqual([12, 2])

    dashboard = duplicateCard(dashboard, "b")
    expect(dashboard.cards).toHaveLength(4)
    expect(dashboard.cards[3]!.id).not.toBe("b")
    expect(dashboard.cards[3]!.kind).toBe("sales_today")

    dashboard = removeCard(dashboard, "c")
    expect(dashboard.cards.map((entry) => entry.id)).not.toContain("c")
    expect(dashboard.cards[0]).toMatchObject({ x: 0, y: 0 })
  })

  it("stops adding at the card limit", () => {
    let dashboard = board([])
    for (let index = 0; index < DASHBOARD_MAX_CARDS + 3; index += 1)
      dashboard = addCard(dashboard, "owed", { w: 3, h: 2 })
    expect(dashboard.cards).toHaveLength(DASHBOARD_MAX_CARDS)
  })

  it("reads saved dashboards and drops what is not valid", () => {
    expect(readDashboards(null)).toBeNull()
    expect(readDashboards([{ id: "x", layout: "table" }])).toBeNull()
    const read = readDashboards([
      {
        id: "mine",
        name: "Mine",
        layout: "dashboard",
        cards: [
          { id: "1", kind: "owed", w: 3, h: 2, x: 0, y: 0 },
          { id: "2", kind: "not_a_card", w: 3, h: 2, x: 3, y: 0 },
          { id: "3", kind: "overdue", w: 99, h: 0, x: 3, y: 0 },
        ],
      },
    ])
    expect(read).toHaveLength(1)
    expect(read![0]!.cards.map((entry) => entry.kind)).toEqual([
      "owed",
      "overdue",
    ])
    expect(read![0]!.cards[1]).toMatchObject({ w: 12, h: 2 })
  })

  it("leaves out the cards a person may not see", () => {
    const [overview] = defaultDashboards()
    const staff = visibleDashboard(overview!, (kind) =>
      cardAllowed(kind, false)
    )
    const kinds = staff.cards.map((entry) => entry.kind)
    expect(kinds).not.toContain("stock_value")
    expect(kinds).not.toContain("recent_activity")
    expect(kinds).toContain("sales_today")
  })
})
