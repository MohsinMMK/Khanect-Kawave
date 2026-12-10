import { useRef, useState } from "react"
import { toast } from "@/lib/toast"

import { ErrorAlert } from "@/components/query-state"
import { AccountAlert, AccountStep } from "@/components/account-page"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { LEGAL_CONTACT_EMAIL } from "@/features/legal/legal-content"
import { useAuth } from "@/lib/auth"
import { notifySessionChanged } from "@/lib/session-notice"
import type { ShopAccessDeclined } from "@/lib/types"

import { askAccessAgain } from "./shop-access"
import { YourShopsLink } from "./your-shops-link"

/**
 * Khanect declined the waiting shop. The owner reads why and may ask
 * Khanect to look again once; after a second decline only contacting
 * Khanect is left (`docs/specs/platform.md`, Console actions).
 */
export function AccessDeclinedNotice({
  declined,
  isOwner,
}: {
  declined: ShopAccessDeclined
  isOwner: boolean
}) {
  const auth = useAuth()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)

  async function askAgain() {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setFailure(null)
    try {
      await askAccessAgain()
      notifySessionChanged()
      await auth.refreshSession().catch(() => null)
      toast.success("We asked Khanect to look again")
    } catch (error) {
      setFailure(error)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  const shop = auth.user?.current_business?.display_name
  return (
    <AccountStep
      title="Khanect didn’t approve your shop"
      description={`${shop ?? "Your shop"} can’t open yet. Here is why.`}
      action={
        declined.can_ask_again && isOwner ? (
          <Button
            type="button"
            disabled={pending}
            aria-busy={pending || undefined}
            onClick={() => void askAgain()}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Ask again
          </Button>
        ) : undefined
      }
      secondary={<YourShopsLink />}
    >
      <AccountAlert title="Reason" variant="default">
        <span className="break-words whitespace-pre-wrap">
          {declined.reason}
        </span>
      </AccountAlert>
      {!declined.can_ask_again ? (
        <p className="text-sm text-muted-foreground">
          This decline is final. If you think it is wrong, write to{" "}
          <Button
            variant="link"
            size="inline-link"
            nativeButton={false}
            render={<a href={`mailto:${LEGAL_CONTACT_EMAIL}`} />}
          >
            {LEGAL_CONTACT_EMAIL}
          </Button>
          .
        </p>
      ) : isOwner ? (
        <>
          <p className="text-sm text-muted-foreground">
            Once you’ve sorted this out, ask Khanect to look again. You can ask
            once.
          </p>
          {failure ? <ErrorAlert error={failure} /> : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          The shop’s owner can ask Khanect to look again.
        </p>
      )}
    </AccountStep>
  )
}
