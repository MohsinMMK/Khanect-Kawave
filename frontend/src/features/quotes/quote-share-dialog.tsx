import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { Copy01Icon, WhatsappIcon } from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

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
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { shareLinkMessage } from "@/features/invoices/invoice-followup"
import {
  LinkStateBadge,
  WhatsAppShareButton,
} from "@/features/sales-documents/share-link-parts"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { formatShop } from "@/lib/shop-time"
import {
  listQuoteLinks,
  revokeQuoteLink,
  shareQuote,
  type QuoteLink,
  type QuoteLinkChannel,
  type QuoteRevision,
  type QuoteShare,
  type QuoteShareResult,
} from "@/lib/quote-approval"
import { businessQueryKey } from "@/lib/session-runtime"
import type { SalesWorkItem } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"
import { useRetainedCommand } from "@/lib/use-retained-command"

/** Under the work item's key, so the quote's refreshes also refresh links. */
function quoteLinksKey(workId: string) {
  return businessQueryKey(["sales-work", workId, "quote-links"] as const)
}

/** Recorded on the grant; a revoke always needs one. */
const REVOKE_REASON = "Revoked by staff"

const CHANNEL_LABELS: Record<QuoteLinkChannel, string> = {
  email: "Email",
  whatsapp: "WhatsApp",
  link: "Copied link",
}

function shareRecovery(error: unknown, uncertain: boolean) {
  if (error instanceof ApiRequestError && error.status === 503)
    return "Share links are not set up for this shop yet."
  if (uncertain)
    return "We couldn't confirm the link was made. Try again — it won't make a second link."
  if (!(error instanceof ApiRequestError)) return undefined
  if (error.status === 409)
    return "The quote changed. Share again to use the latest."
  return undefined
}

/**
 * A view-only link to the current quote revision for WhatsApp or copying:
 * the customer reads the quote and contacts the shop, but only an emailed
 * approval link can accept or decline it. The link expires with the quote.
 * Its address is shown once (only a hash is stored); the list below shows
 * every link with its channel and Revoke for the current revision's.
 */
export function QuoteShareDialog({
  work,
  quote,
  open,
  onOpenChange,
  onChanged,
}: {
  work: Pick<SalesWorkItem, "id" | "party_id" | "work_number">
  quote: QuoteRevision
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Reloads the quote after a revoke changed its version. */
  onChanged: () => Promise<void>
}) {
  const client = useQueryClient()
  const [created, setCreated] = useState<QuoteShareResult | null>(null)
  const [revoking, setRevoking] = useState<QuoteLink | null>(null)
  /** Set when Share is pressed after the quote's valid-until date. */
  const [expired, setExpired] = useState(false)
  const links = useQuery({
    queryKey: quoteLinksKey(work.id),
    queryFn: ({ signal }) => listQuoteLinks(work.id, signal),
    enabled: open,
    retry: false,
  })
  /*
   * A 409 means the quote moved on since it was read (a revoke elsewhere, a
   * new revision): reload it, so the next try names its latest version.
   */
  async function reloadWhenChanged<T>(request: Promise<T>): Promise<T> {
    try {
      return await request
    } catch (failure) {
      if (failure instanceof ApiRequestError && failure.status === 409)
        await onChanged().catch(() => undefined)
      throw failure
    }
  }
  const share = useRetainedCommand((body: QuoteShare) =>
    reloadWhenChanged(shareQuote(work.id, quote.revision_id, body))
  )
  const revoke = useBusinessMutation({
    mutationFn: (link: QuoteLink) =>
      reloadWhenChanged(
        revokeQuoteLink(work.id, link.id, {
          idempotency_key: newIdempotencyKey("quote-link-revoke"),
          expected_version: quote.version,
          revision_id: quote.revision_id,
          snapshot_hash: quote.snapshot_hash,
          reason: REVOKE_REASON,
        })
      ),
  })
  const busy = share.frozen || revoke.isPending
  /*
   * Only a request in flight holds the dialog open. A share that could not
   * be confirmed keeps its command (Try again repeats it with the same key),
   * but closing is always possible.
   */
  const sending = share.pending || revoke.isPending

  async function refreshLinks() {
    await client.invalidateQueries({ queryKey: quoteLinksKey(work.id) })
  }

  /** `version` is the quote's own after a revoke, newer than `quote`'s. */
  async function createLink(
    channel: QuoteShare["channel"],
    version = quote.version
  ) {
    if (share.needsReview) share.reviewed()
    // The server refuses a link for an expired quote; say why instead.
    if (!share.uncertain && Date.parse(quote.expires_at) <= Date.now()) {
      setExpired(true)
      return
    }
    const result = share.uncertain
      ? await share.retry()
      : await share.run({
          idempotency_key: newIdempotencyKey("quote-share"),
          expected_version: version,
          snapshot_hash: quote.snapshot_hash,
          channel,
          expires_at: quote.expires_at,
        })
    if (!result) return
    setCreated(result)
    await refreshLinks()
    // History shows the share; refresh it with the rest of the quote.
    await onChanged()
  }

  /** The quote's new version once revoked, or null when it was not. */
  async function revokeLink(link: QuoteLink) {
    let version: number
    try {
      version = (await revoke.mutateAsync(link)).version
    } catch {
      return null
    }
    if (created?.id === link.id) setCreated(null)
    toast.success("Link revoked. It stops working immediately.")
    await Promise.all([refreshLinks(), onChanged()])
    return version
  }

  function close() {
    if (sending) return
    // The address lives only in this dialog: closing forgets it.
    setCreated(null)
    setExpired(false)
    if (share.needsReview) share.reviewed()
    revoke.reset()
    onOpenChange(false)
  }

  const shareText = created?.url
    ? shareLinkMessage({
        noun: "Quote",
        documentNumber: work.work_number,
        businessName: quote.render_document?.issuer?.name,
        url: created.url,
      })
    : null
  const whatsAppFirst = created?.channel === "whatsapp"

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
            <DialogTitle>Share quote</DialogTitle>
            <DialogDescription>
              Anyone with the link can view quote <bdi>{work.work_number}</bdi>{" "}
              until {formatShop(quote.expires_at)}. To accept or decline, the
              customer contacts you or uses an emailed approval link.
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
                  share again.
                </AlertDescription>
              </Alert>
              <Field>
                <FieldLabel htmlFor="quote-share-url">Quote link</FieldLabel>
                <Input
                  id="quote-share-url"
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
                    partyId={work.party_id}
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
              </div>
            </section>
          ) : created ? (
            <Alert variant="warning">
              <AlertTitle>Link created earlier</AlertTitle>
              <AlertDescription layout="inline-action">
                <span>
                  A link was already created, but its address can&apos;t be
                  shown again. Revoke it and share again.
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    const channel =
                      created.channel === "email" ? "link" : created.channel
                    const version = await revokeLink(created)
                    if (version !== null) await createLink(channel, version)
                  }}
                >
                  Revoke and share again
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <div className="flex flex-col gap-3">
              {expired ? (
                <Alert variant="warning">
                  <AlertTitle>This quote has expired</AlertTitle>
                  <AlertDescription>
                    Revise it with a new valid-until date, then share it.
                  </AlertDescription>
                </Alert>
              ) : null}
              {share.error ? (
                <ErrorAlert
                  error={share.error}
                  title={
                    share.uncertain
                      ? "We couldn't confirm the link was created"
                      : "Link not created"
                  }
                  recovery={shareRecovery(share.error, share.uncertain)}
                />
              ) : null}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  disabled={share.pending || revoke.isPending}
                  onClick={() => void createLink("whatsapp")}
                >
                  <HugeiconsIcon icon={WhatsappIcon} data-icon="inline-start" />
                  Share on WhatsApp
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={share.pending || revoke.isPending}
                  onClick={() => void createLink("link")}
                >
                  <HugeiconsIcon icon={Copy01Icon} data-icon="inline-start" />
                  Copy link
                </Button>
              </div>
            </div>
          )}
          <section
            aria-label="Existing links"
            className="flex min-w-0 flex-col gap-2"
          >
            <h3 className="text-sm font-medium">Links for this quote</h3>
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
              <p className="text-sm text-muted-foreground">No links yet.</p>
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
                        <span>{CHANNEL_LABELS[link.channel]}</span>
                        {link.recipient_email ? (
                          <bdi className="truncate text-muted-foreground">
                            {link.recipient_email}
                          </bdi>
                        ) : null}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Revision {link.revision_number} · Created{" "}
                        {formatShop(link.created_at)}
                        {link.created_by_name
                          ? ` by ${link.created_by_name}`
                          : ""}
                      </span>
                    </span>
                    {link.state === "active" &&
                    link.revision_id === quote.revision_id ? (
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
            <Button variant="outline" disabled={sending} onClick={close}>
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
              Revoking cannot be undone; share again for a new link.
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
