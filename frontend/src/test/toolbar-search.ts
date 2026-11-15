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
  const field = () =>
    screen.queryByRole("textbox", { name }) ??
    screen.queryByRole("searchbox", { name })
  const open = field()
  if (open) return open as HTMLInputElement
  await user.click(await screen.findByRole("button", { name }))
  const opened = field()
  if (!opened) throw new Error(`No search field named "${name}" opened`)
  return opened as HTMLInputElement
}
