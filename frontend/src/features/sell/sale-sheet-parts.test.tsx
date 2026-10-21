import { render } from "@testing-library/react"
import {
  CheckmarkCircle02Icon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons"
import { describe, expect, it } from "vite-plus/test"

import { SaleSheetIcon } from "./sale-sheet-parts"

describe("SaleSheetIcon", () => {
  it("arrives with the sheet, then scales in each new icon", () => {
    const { container, rerender } = render(
      <SaleSheetIcon icon={ShoppingCart01Icon} />
    )
    const icon = () => container.querySelector("svg")
    expect(icon()).not.toHaveAttribute("data-arriving")

    rerender(<SaleSheetIcon icon={CheckmarkCircle02Icon} />)
    const completed = icon()
    expect(completed).toHaveAttribute("data-arriving")

    // The next sale's icon is a fresh element, so its arrival plays again.
    rerender(<SaleSheetIcon icon={ShoppingCart01Icon} />)
    expect(icon()).toHaveAttribute("data-arriving")
    expect(icon()).not.toBe(completed)
  })
})
