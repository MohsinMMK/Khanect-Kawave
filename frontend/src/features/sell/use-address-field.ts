import { type ChangeEvent, useState } from "react"

/**
 * A filter typed into the address. While it has focus it shows what staff
 * type, because the address catches up a moment later and would otherwise
 * drop keys typed in between; without focus it shows the address, so Back
 * and Clear filters still reach it.
 */
export function useAddressField(
  value: string | undefined,
  commit: (next: string | undefined) => void
) {
  const [draft, setDraft] = useState<string | null>(null)
  const type = (next: string) => {
    setDraft((typing) => (typing === null ? null : next))
    commit(next || undefined)
  }
  return {
    value: draft ?? value ?? "",
    onFocus: () => setDraft(value ?? ""),
    onBlur: () => setDraft(null),
    onChange: (event: ChangeEvent<HTMLInputElement>) =>
      type(event.target.value),
    /** Sets the field from a control beside it, such as its clear button. */
    type,
  }
}
