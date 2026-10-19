import type { ContactChoice } from "./party-contact-links"

/** A saved number or address in a menu, under the name of its sheet row. */
export function ContactChoiceText({ choice }: { choice: ContactChoice }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate">{choice.label}</span>
      <bdi dir="ltr" className="truncate text-xs text-muted-foreground">
        {choice.value}
      </bdi>
    </span>
  )
}
