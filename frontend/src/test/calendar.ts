import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { expect } from "vite-plus/test"
import type { UserEvent } from "@testing-library/user-event"

/**
 * Pages the open calendar to `iso` (YYYY-MM-DD) and clicks it. Returns false
 * when the day already held the value, which a click would clear.
 */
async function chooseDay(user: UserEvent, iso: string): Promise<boolean> {
  for (let step = 0; step < 240; step += 1) {
    const days = within(await screen.findByRole("grid")).getAllByRole(
      "button"
    ) as HTMLButtonElement[]
    const day = days.find((button) => button.dataset.day === iso)
    if (day) {
      if (day.closest("[data-selected]")) return false
      await user.click(day)
      return true
    }
    const first = days[0]?.dataset.day ?? ""
    await user.click(
      screen.getByRole("button", {
        name: iso < first ? /previous month/i : /next month/i,
      })
    )
  }
  throw new Error(`No calendar day ${iso}`)
}

/** Waits for a closed calendar's trigger to take focus back, a frame later. */
async function calendarClosed(): Promise<void> {
  await waitFor(() => expect(screen.queryByRole("grid")).toBeNull())
  await new Promise((resolve) => requestAnimationFrame(resolve))
}

/**
 * Opens a date field's calendar and picks `iso` (YYYY-MM-DD), paging to its
 * month first. For `DatePickerField`, which closes on a choice.
 */
export async function pickCalendarDate(
  user: UserEvent,
  trigger: HTMLElement,
  iso: string
): Promise<void> {
  await user.click(trigger)
  // Choosing the date already held would clear it, so just close.
  if (!(await chooseDay(user, iso))) await user.keyboard("{Escape}")
  await calendarClosed()
}

/**
 * Opens a date-and-time field and sets `wall` (YYYY-MM-DDTHH:mm): the day,
 * then the time under the calendar, then closes it.
 */
export async function pickCalendarDateTime(
  user: UserEvent,
  trigger: HTMLElement,
  wall: string
): Promise<void> {
  const [iso, time] = wall.split("T")
  await user.click(trigger)
  await chooseDay(user, iso)
  fireEvent.change(await screen.findByLabelText(/ time$/), {
    target: { value: time },
  })
  await user.keyboard("{Escape}")
  await calendarClosed()
}

/** Sets the time input under an open date-and-time field's calendar. */
export function setCalendarTime(label: string, time: string): void {
  fireEvent.change(screen.getByLabelText(`${label} time`), {
    target: { value: time },
  })
}

/** How a date field's trigger reads a chosen YYYY-MM-DD date. */
export function shownDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number)
  return new Intl.DateTimeFormat(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(year, month - 1, day, 12))
}

/** How a date-and-time field's trigger reads a chosen YYYY-MM-DDTHH:mm value. */
export function shownDateTime(wall: string): string {
  const [date, time] = wall.split("T")
  const [year, month, day] = date.split("-").map(Number)
  const [hours, minutes] = time.split(":").map(Number)
  return new Intl.DateTimeFormat(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(year, month - 1, day, hours, minutes))
}
