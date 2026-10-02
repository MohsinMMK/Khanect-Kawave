import { describe, expect, it } from "vite-plus/test"

import { buttonVariants } from "./button"

describe("primary button hover contrast", () => {
  it("darkens cyan hover instead of primary/80 alpha wash", () => {
    const classes = buttonVariants({ variant: "default" })
    expect(classes).toContain(
      "hover:bg-[color-mix(in_oklch,var(--primary),black_12%)]"
    )
    expect(classes).not.toContain("hover:bg-primary/80")
    expect(classes).toContain("bg-primary")
    expect(classes).toContain("text-primary-foreground")
    expect(classes).toContain("focus-visible:ring-3")
    expect(classes).toContain("focus-visible:ring-ring/30")
  })
})
