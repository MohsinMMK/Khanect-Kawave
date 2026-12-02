/** Kitchen notes on held order lines (table service). */
export const MAX_KITCHEN_NOTE_LENGTH = 140

/** Mirrors the API: a 13–19 digit run (spaces and dashes allowed) is refused. */
export function hasCardNumberRun(value: string) {
  let digits = 0
  for (const character of `${value}\0`) {
    if (character >= "0" && character <= "9") digits += 1
    else if (character !== " " && character !== "-") {
      if (digits >= 13 && digits <= 19) return true
      digits = 0
    }
  }
  return false
}

/** "Table 4" for a table typed as "4"; a label that already says Table stays. */
export function tableTitle(label: string) {
  const table = label.trim()
  if (!table) return ""
  return /^table\b/i.test(table) ? table : `Table ${table}`
}
