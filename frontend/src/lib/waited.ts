/** How long since `from`, in words, and in whole minutes. */
export function waited(from: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(from)) / 60_000))
  if (minutes < 1) return { text: "Just now", minutes }
  if (minutes < 60) return { text: `${minutes} min`, minutes }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return { text: rest ? `${hours} h ${rest} min` : `${hours} h`, minutes }
}
