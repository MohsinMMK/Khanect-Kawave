import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { Copy01Icon, WhatsappIcon } from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ContactChoiceText } from "@/features/parties/contact-choice-text"
import { partyPhoneChoices } from "@/features/parties/party-contact-links"
import { whatsAppHref } from "@/lib/contact-links"
import {
  createInvoiceShareLink,
  fetchInvoiceShareLinks,
  fetchParty,
  revokeInvoiceShareLink,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { formatShop } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"
import type {
  DocumentView,
  InvoiceShareLink,
  InvoiceShareLinkCreated,
} from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"
import { useRetainedCommand } from "@/lib/use-retained-command"
import {
  DEFAULT_SHARE_LINK_EXPIRY_DAYS,
  SHARE_LINK_EXPIRY_DAYS,
  SHARE_LINK_STATE_LABELS,
  shareLinkMessage,
  shareLinkUsage,
  whatsAppShareUrl,
} from "./invoice-followup"
import {
  invoiceActivityQueryKey,
  invoiceShareLinksQueryKey,
} from "./invoice-followup-keys"

type CreateCommand = { idempotency_key: string; expires_in_days: number }

function createRecovery(error: unknown, uncertain: boolean) {
  if (uncertain)
    return "We couldn't confirm the link was made. Try again — it won't make a second link."
  if (!(error instanceof ApiRequestError)) return undefined
  if (error.code === "share_link_not_eligible")
    return "Drafts and cancelled invoices can't be shared. Reload the invoice to check."
  if (error.status === 503)
    return "Share links are not set up for this shop yet."
  return undefined
}

function LinkStateBadge({ state }: { state: InvoiceShareLink["state"] }) {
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
 * Public invoice links: create one (expiry choice), show its address once
 * with Copy and Share on WhatsApp, and list existing links with Revoke. Only
 * a hash of the secret is stored, so an address cannot be shown again; a
 * replayed create (address null) is explained and offers revoke + new link.
 * `via="whatsapp"` (the WhatsApp chip) is the same dialog with WhatsApp as
 * the main action once the link exists.
 */
export function ShareLinkDialog({
  document,
  open,
  via = "link",
  onOpenChange,
}: {
  document: DocumentView
  open: boolean
  via?: "link" | "whatsapp"
  onOpenChange: (open: boolean) => void
}) {
  const whatsAppFirst = via === "whatsapp"
  const client = useQueryClient()
  const [expiryDays, setExpiryDays] = useState<number>(
    DEFAULT_SHARE_LINK_EXPIRY_DAYS
  )
  const [created, setCreated] = useState<InvoiceShareLinkCreated | null>(null)
  const [revoking, setRevoking] = useState<InvoiceShareLink | null>(null)
  const links = useQuery({
    queryKey: invoiceShareLinksQueryKey(document.id),
    queryFn: () => fetchInvoiceShareLinks(document.id),
    enabled: open,
    retry: false,
  })
  const create = useRetainedCommand((body: CreateCommand) =>
    createInvoiceShareLink(document.id, body)
  )
  const revoke = useBusinessMutation({
    mutationFn: (link: InvoiceShareLink) =>
      revokeInvoiceShareLink(document.id, link.id),
  })
  const busy = create.frozen || revoke.isPending

  async function refreshFacts() {
    await Promise.all([
      client.invalidateQueries({
        queryKey: invoiceShareLinksQueryKey(document.id),
      }),
      client.invalidateQueries({
        queryKey: invoiceActivityQueryKey(document.id),
      }),
    ])
  }

  async function createLink() {
    if (create.needsReview) create.reviewed()
    const result = create.uncertain
      ? await create.retry()
      : await create.run({
          idempotency_key: newIdempotencyKey("invoice-share-link"),
          expires_in_days: expiryDays,
        })
    if (!result) return
    setCreated(result)
    await refreshFacts()
  }

  async function revokeLink(link: InvoiceShareLink) {
    try {
      await revoke.mutateAsync(link)
    } catch {
      return false
    }
    if (created?.id === link.id) setCreated(null)
    toast.success("Link revoked. It stops working immediately.")
    await refreshFacts()
    return true
  }

  function close() {
    if (busy) return
    // The address lives only in this dialog: closing forgets it.
    setCreated(null)
    if (create.needsReview) create.reviewed()
    revoke.reset()
    onOpenChange(false)
  }

  const shareText = created?.url
    ? shareLinkMessage({
        documentNumber: document.doc_number,
        businessName: document.render_document?.issuer.name,
        url: created.url,
      })
    : null

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) onOpenChange(true)
          else close()
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>
              {whatsAppFirst ? "Send on WhatsApp" : "Share invoice link"}
            </DialogTitle>
            <DialogDescription>
              Anyone with the link can view invoice{" "}
              <bdi>{document.doc_number}</bdi>, its current balance and the PDF
              until it expires or is revoked. Internal notes and costs are never
              shown.
            </DialogDescription>
          </DialogHeader>
          {created?.url && shareText ? (
            <section
              aria-label="New link"
              className="flex min-w-0 flex-col gap-3"
            >
              <Alert variant="warning">
                <AlertTitle>Copy or share this link now</AlertTitle>
                <AlertDescription>
                  It can&apos;t be shown again. If it is lost, revoke it and
                  create a new link. Expires {formatShop(created.expires_at)}.
                </AlertDescription>
              </Alert>
              <Field>
                <FieldLabel htmlFor="share-link-url">Invoice link</FieldLabel>
                <Input
                  id="share-link-url"
                  readOnly
                  dir="ltr"
                  value={created.url}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </Field>
              <div className="flex flex-col gap-2 sm:flex-row">
                {whatsAppFirst ? (
                  <WhatsAppShareButton
                    message={shareText}
                    partyId={document.party_id}
                    variant="default"
                  />
                ) : null}
                <Button
                  type="button"
                  variant={whatsAppFirst ? "outline" : "default"}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(created.url ?? "")
                      toast.success("Link copied")
                    } catch {
                      toast.error(
                        "Could not copy. Select the link above and copy it manually."
                      )
                    }
                  }}
                >
                  <HugeiconsIcon icon={Copy01Icon} data-icon="inline-start" />
                  Copy link
                </Button>
                {whatsAppFirst ? null : (
                  <WhatsAppShareButton
                    message={shareText}
                    partyId={document.party_id}
                    variant="outline"
                  />
                )}
              </div>
            </section>
          ) : created ? (
            <Alert variant="warning">
              <AlertTitle>Link created earlier</AlertTitle>
              <AlertDescription layout="inline-action">
                <span>
                  A link was already created, but its address can&apos;t be
                  shown again. Revoke it and create a new link.
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    if (await revokeLink(created)) await createLink()
                  }}
                >
                  Revoke and create a new link
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <form
              noValidate
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                void createLink()
              }}
            >
              {create.error ? (
                <ErrorAlert
                  error={create.error}
                  title={
                    create.uncertain
                      ? "We couldn't confirm the link was created"
                      : "Link not created"
                  }
                  recovery={createRecovery(create.error, create.uncertain)}
                />
              ) : null}
              <FieldGroup density="form-compact">
                <Field>
                  <FieldLabel htmlFor="share-link-expiry">
                    Expires after
                  </FieldLabel>
                  <AppSelect
                    id="share-link-expiry"
                    value={String(expiryDays)}
                    disabled={create.frozen}
                    onChange={(next) => setExpiryDays(Number(next))}
                    placeholder="Expires after"
                    options={SHARE_LINK_EXPIRY_DAYS.map((days) => ({
                      value: String(days),
                      label: `${days} days`,
                    }))}
                  />
                </Field>
              </FieldGroup>
              <Button
                type="submit"
                className="self-start"
                disabled={create.pending || revoke.isPending}
              >
                {create.pending
                  ? "Creating…"
                  : create.uncertain
                    ? "Try again"
                    : "Create link"}
              </Button>
            </form>
          )}
          <section
            aria-label="Existing links"
            className="flex min-w-0 flex-col gap-2"
          >
            <h3 className="text-sm font-medium">Links for this invoice</h3>
            {revoke.error ? (
              <ErrorAlert error={revoke.error} title="Link not revoked" />
            ) : null}
            {links.isPending ? (
              <LoadingBlock label="Loading links" />
            ) : links.isError ? (
              <ErrorAlert
                error={links.error}
                title="Links unavailable"
                onRetry={() => void links.refetch()}
              />
            ) : links.data.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No links created yet.
              </p>
            ) : (
              <ul className="flex max-h-64 flex-col divide-y overflow-y-auto text-sm">
                {links.data.map((link) => (
                  <li
                    key={link.id}
                    className="flex min-w-0 items-start justify-between gap-3 py-2"
                  >
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <LinkStateBadge state={link.state} />
                        <span className="text-muted-foreground">
                          {link.state === "revoked" && link.revoked_at
                            ? `Revoked ${formatShop(link.revoked_at)}${link.revoked_by_name ? ` by ${link.revoked_by_name}` : ""}`
                            : `${link.state === "expired" ? "Expired" : "Expires"} ${formatShop(link.expires_at)}`}
                        </span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Created {formatShop(link.created_at)}
                        {link.created_by_name
                          ? ` by ${link.created_by_name}`
                          : ""}{" "}
                        · {shareLinkUsage(link)}
                      </span>
                    </span>
                    {link.state === "active" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        aria-label={`Revoke link created ${formatShop(link.created_at)}`}
                        onClick={() => setRevoking(link)}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={close}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={revoking !== null}
        onOpenChange={(next) => {
          if (!next && !revoke.isPending) setRevoking(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this link?</AlertDialogTitle>
            <AlertDialogDescription>
              The link stops working immediately for everyone who has it.
              Revoking cannot be undone; create a new link to share again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoke.isPending}>
              Keep link
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={revoke.isPending || !revoking}
              onClick={async () => {
                if (!revoking) return
                await revokeLink(revoking)
                setRevoking(null)
              }}
            >
              {revoke.isPending ? "Revoking…" : "Revoke link"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/**
 * Share on WhatsApp: straight into the chat of the customer's one saved
 * mobile, a menu of every saved mobile (the contact person's too) when there
 * are several, or WhatsApp's own chat picker when none is saved.
 */
function WhatsAppShareButton({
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
