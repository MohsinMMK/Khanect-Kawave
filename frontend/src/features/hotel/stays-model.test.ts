import { describe, expect, it } from "vite-plus/test"

import type { Stay } from "@/lib/types"

import { addDays, deskLane, nightsBetween, roomRow } from "./stays-model"

const stay = (over: Partial<Stay>): Stay => ({
  id: "s",
  room_id: "r",
  room_label: "101",
  party_id: "p",
  guest_name: "Guest",
  guest_phone: "",
  arrives_on: "2026-12-10",
  departs_on: "2026-12-12",
  nightly_rate: "100.00",
  guests: 1,
  nationality: null,
  note: null,
  status: "booked",
  version: 1,
  nights_billed: 0,
  open_bill_id: null,
  ...over,
})

describe("hotel stays", () => {
  it("counts nights over a month's end", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
    expect(nightsBetween("2026-12-30", "2027-01-02")).toBe(3)
  })

  it("puts a stay where the desk needs it", () => {
    const today = "2026-12-12"
    expect(deskLane(stay({}), today)).toBe("arriving")
    expect(deskLane(stay({ arrives_on: "2026-12-13" }), today)).toBeNull()
    expect(deskLane(stay({ status: "in_house" }), today)).toBe("leaving")
    expect(
      deskLane(stay({ status: "in_house", departs_on: "2026-12-13" }), today)
    ).toBe("staying")
    expect(deskLane(stay({ status: "checked_out" }), today)).toBeNull()
    expect(
      deskLane(stay({ status: "checked_out", open_bill_id: "h" }), today)
    ).toBe("to_pay")
  })

  it("draws a room's nights, with back-to-back stays and a guest who has not left", () => {
    const row = roomRow(
      [
        stay({ id: "a", arrives_on: "2026-12-08" }),
        stay({ id: "b", arrives_on: "2026-12-12", departs_on: "2026-12-13" }),
        stay({ id: "gone", status: "cancelled", arrives_on: "2026-12-14" }),
      ],
      "2026-12-10",
      5,
      "2026-12-10"
    )
    expect(
      row.map((cell) =>
        cell.kind === "stay" ? `${cell.stay.id}${cell.nights}` : "-"
      )
    ).toEqual(["a2", "b1", "-", "-"])
    const late = roomRow(
      [stay({ status: "in_house" })],
      "2026-12-10",
      5,
      "2026-12-13"
    )
    expect(late[0]).toMatchObject({ kind: "stay", nights: 4 })
  })
})
