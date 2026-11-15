import { useQuery } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { WhatsappIcon } from "@hugeicons/core-free-icons"

import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SHARE_LINK_STATE_LABELS,
  whatsAppShareUrl,
} from "@/features/invoices/invoice-followup"
import { ContactChoiceText } from "@/features/parties/contact-choice-text"
import { partyPhoneChoices } from "@/features/parties/party-contact-links"
import { fetchParty } from "@/lib/api"
import { whatsAppHref } from "@/lib/contact-links"
import { keys } from "@/lib/query-keys"

/** Active, expired or revoked: shared by invoice and quote share links. */
export function LinkStateBadge({
  state,
}: {
  state: "active" | "expired" | "revoked"
}) {
  return (
    <Badge
      variant={
        state === "active"
          ? "success"
          : state === "revoked"
            ? "destructive"
            : "secondary"
      }
    >
      {SHARE_LINK_STATE_LABELS[state]}
    </Badge>
  )
}

/**
 * Share on WhatsApp: straight into the chat of the customer's one saved
 * mobile, a menu of every saved mobile (the contact person's too) when there
 * are several, or WhatsApp's own chat picker when none is saved.
 */
export function WhatsAppShareButton({
  message,
  partyId,
  variant,
}: {
  message: string
  partyId: string | null | undefined
  /** `default` when WhatsApp is the dialog's main action. */
  variant: "default" | "outline"
}) {
  const party = useQuery({
    queryKey: keys.party(partyId ?? "none"),
    queryFn: () => fetchParty(partyId as string),
    enabled: Boolean(partyId),
    retry: false,
  })
  const chats = (party.data ? partyPhoneChoices(party.data) : []).flatMap(
    (choice) => {
      const chat = whatsAppHref(choice.value)
      return chat ? [{ ...choice, chat }] : []
    }
  )
  const label = (
    <>
      <HugeiconsIcon icon={WhatsappIcon} data-icon="inline-start" />
      Share on WhatsApp
    </>
  )
  const only = chats.length === 1 ? chats[0] : undefined
  if (chats.length <= 1)
    return (
      <a
        href={whatsAppShareUrl(message, only?.chat)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={only ? `Share on WhatsApp with ${only.value}` : undefined}
        className={buttonVariants({ variant })}
      >
        {label}
      </a>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant={variant} />}>
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width="content">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Which number?</DropdownMenuLabel>
          {chats.map((choice) => (
            <DropdownMenuItem
              key={choice.value}
              render={
                <a
                  href={whatsAppShareUrl(message, choice.chat)}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <ContactChoiceText choice={choice} />
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          render={
            <a
              href={whatsAppShareUrl(message)}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          <HugeiconsIcon icon={WhatsappIcon} aria-hidden="true" />
          Choose a chat in WhatsApp
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
