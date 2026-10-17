import { useEffect, useRef, useState } from "react"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { SectionTitle } from "@/components/workspace-heading"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import {
  captureFragmentToken,
  clearFragmentToken,
} from "@/lib/account-lifecycle"
import { ApiRequestError } from "@/lib/http"

import {
  approveShopAccessLink,
  inspectShopAccessLink,
  type ShopAccessLink,
} from "./shop-access"

function linkGone(error: unknown) {
  return (
    error instanceof ApiRequestError &&
    (error.code === "access_link_invalid" ||
      [400, 404, 410].includes(error.status))
  )
}

/**
 * The product owner's emailed approve link for a new shop. The token is
 * read from the fragment, dropped from the address bar at once and kept in
 * memory only. Opening the page only shows the shop; the button approves.
 */
export function ApproveShopForm() {
  const [token, setToken] = useState(() => captureFragmentToken("shop-access"))
  const [shop, setShop] = useState<ShopAccessLink | null>(null)
  const [checking, setChecking] = useState(Boolean(token))
  const [unavailable, setUnavailable] = useState(!token)
  const [approved, setApproved] = useState<ShopAccessLink | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const lock = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)

  function discard() {
    clearFragmentToken("shop-access")
    setToken(null)
    setShop(null)
    setUnavailable(true)
  }

  useEffect(() => {
    if (!token) return
    let current = true
    void inspectShopAccessLink(token)
      .then((result) => {
        if (!current) return
        setShop(result)
        setChecking(false)
      })
      .catch((failure) => {
        if (!current) return
        setChecking(false)
        if (linkGone(failure)) discard()
        else setError(failure)
      })
    return () => {
      current = false
    }
  }, [token, attempt])

  async function approve() {
    if (lock.current || !token) return
    lock.current = true
    setPending(true)
    setError(null)
    try {
      const result = await approveShopAccessLink(token)
      clearFragmentToken("shop-access")
      setToken(null)
      setApproved(result)
      requestAnimationFrame(() => heading.current?.focus())
    } catch (failure) {
      if (linkGone(failure)) discard()
      else setError(failure)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  if (approved)
    return (
      <div className="flex flex-col gap-4">
        <SectionTitle ref={heading} tabIndex={-1} className="outline-none">
          Shop approved
        </SectionTitle>
        <p className="text-sm text-muted-foreground">
          {approved.shop_name} can use Kawave now. Their waiting page opens on
          its own within a few seconds.
        </p>
      </div>
    )
  if (unavailable)
    return (
      <Alert>
        <AlertTitle>Link unavailable</AlertTitle>
        <AlertDescription>
          This link is invalid, or the shop is already approved.
        </AlertDescription>
      </Alert>
    )
  if (checking) return <LoadingBlock label="Checking email link" />
  if (!shop)
    return (
      <ErrorAlert
        error={error ?? new Error("Could not check this link.")}
        onRetry={() => {
          setError(null)
          setChecking(true)
          setAttempt((value) => value + 1)
        }}
      />
    )
  return (
    <FieldGroup density="form-compact">
      <Alert>
        <AlertTitle>{shop.shop_name}</AlertTitle>
        <AlertDescription>Owner: {shop.owner_email}</AlertDescription>
      </Alert>
      {error ? <ErrorAlert error={error} /> : null}
      <Button
        type="button"
        size="account-submit"
        disabled={pending}
        onClick={() => void approve()}
      >
        {pending ? <Spinner data-icon="inline-start" /> : null}
        Approve shop
      </Button>
    </FieldGroup>
  )
}
