const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

/** Shop-local receipt timestamp shared by the purchase reader and full bill. */
export function formatQatarPostedOn(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "Date unavailable"
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Qatar",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value))
}

/** UTC calendar date from RFC3339. No local timezone shift. */
export function formatPostedOn(postedAt: string | null | undefined): string {
  if (!postedAt) {
    return "—"
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(postedAt.trim())
  if (!match) {
    return "—"
  }
  const year = match[1]
  const month = MONTHS[Number(match[2]) - 1]
  const day = Number(match[3])
  if (!month || day < 1 || day > 31) {
    return "—"
  }
  return `${day} ${month} ${year}`
}
