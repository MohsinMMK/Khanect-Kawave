import { screen } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"

/**
 * The page header's search starts as an icon until it is clicked (or holds a
 * query); opens it when needed and returns the field.
 */
export async function openToolbarSearch(
  user: UserEvent,
  name: string
): Promise<HTMLInputElement> {
  const open = screen.queryByRole("textbox", { name })
  if (open) return open as HTMLInputElement
  await user.click(await screen.findByRole("button", { name }))
  return screen.getByRole("textbox", { name }) as HTMLInputElement
}
