import { useQuery } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { ContactBookIcon } from "@hugeicons/core-free-icons"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { ContactChoiceText } from "@/features/parties/contact-choice-text"
import { partyEmailChoices } from "@/features/parties/party-contact-links"
import { fetchParty } from "@/lib/api"
import { keys } from "@/lib/query-keys"

/**
 * The recipient email of a send or reminder: typed freely, or picked from
 * every email saved on the customer, the contact person's included. The
 * saved list is read from the live customer profile; the document's own
 * frozen copy never changes.
 */
export function RecipientEmailInput({
  id,
  value,
  onChange,
  partyId,
  disabled,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  /** The customer whose saved emails are offered; none for a walk-in. */
  partyId: string | null | undefined
  disabled?: boolean
}) {
  const party = useQuery({
    queryKey: keys.party(partyId ?? "none"),
    queryFn: () => fetchParty(partyId as string),
    enabled: Boolean(partyId),
    retry: false,
  })
  const choices = party.data ? partyEmailChoices(party.data) : []

  return (
    <InputGroup data-disabled={disabled ? true : undefined}>
      <InputGroupInput
        id={id}
        type="email"
        autoComplete="off"
        dir="ltr"
        value={value}
        maxLength={254}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {choices.length ? (
        <InputGroupAddon align="inline-end">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <InputGroupButton
                  size="icon-xs"
                  aria-label="Saved emails"
                  disabled={disabled}
                />
              }
            >
              <HugeiconsIcon icon={ContactBookIcon} aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" width="content">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Saved emails</DropdownMenuLabel>
                {choices.map((choice) => (
                  <DropdownMenuItem
                    key={choice.value}
                    onClick={() => onChange(choice.value)}
                  >
                    <ContactChoiceText choice={choice} />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )
}
