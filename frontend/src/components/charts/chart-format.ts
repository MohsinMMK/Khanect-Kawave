/** "09:00" for an hour of the day. */
export function hourLabel(hour: number) {
  return `${String(hour).padStart(2, "0")}:00`
}
