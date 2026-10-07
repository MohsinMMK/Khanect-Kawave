import { waitFor } from "@testing-library/react"
import type userEvent from "@testing-library/user-event"

type User = ReturnType<typeof userEvent.setup>

/**
 * Clicks a popup trigger until the expected element appears.
 *
 * Under parallel test load a Base UI menu/select can drop a click that lands
 * while it is still mounting. This retries the open (waiting between attempts
 * so an opening popup is never toggled shut) instead of failing on the race.
 */
export async function openUntil(
  user: User,
  trigger: () => Promise<HTMLElement>,
  target: () => HTMLElement | null,
  { attempts = 4, settleMs = 1500 } = {}
): Promise<HTMLElement> {
  for (let attempt = 1; ; attempt += 1) {
    const existing = target()
    if (existing) return existing
    await user.click(await trigger())
    try {
      return await waitFor(
        () => {
          const found = target()
          if (!found) throw new Error("popup target not rendered yet")
          return found
        },
        { timeout: settleMs }
      )
    } catch (error) {
      if (attempt >= attempts) throw error
    }
  }
}
