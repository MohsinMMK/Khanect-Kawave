import { useEffect, useRef, useState } from "react"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { AccountAlert, AccountStep } from "@/components/account-page"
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

  const title = "Approve a new shop"
  const description = "Check the shop and its owner, then approve it."
  if (approved)
    return (
      <AccountStep
        title="Shop approved"
        headingRef={heading}
        description={`${approved.shop_name} can use Kawave now. Their waiting page opens on its own within a few seconds.`}
      />
    )
  if (unavailable)
    return (
      <AccountStep title={title} description={description}>
        <AccountAlert title="Link unavailable" variant="default">
          This link is invalid, or the shop is already approved.
        </AccountAlert>
      </AccountStep>
    )
  if (checking)
    return (
      <AccountStep title={title} description={description}>
        <LoadingBlock label="Checking email link" />
      </AccountStep>
    )
  if (!shop)
    return (
      <AccountStep title={title} description={description}>
        <ErrorAlert
          error={error ?? new Error("Could not check this link.")}
          onRetry={() => {
            setError(null)
            setChecking(true)
            setAttempt((value) => value + 1)
          }}
        />
      </AccountStep>
    )
  return (
    <AccountStep
      title={title}
      description={description}
      action={
        <Button type="button" disabled={pending} onClick={() => void approve()}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Approve shop
        </Button>
      }
    >
      <FieldGroup density="form-compact">
        <AccountAlert title={shop.shop_name} variant="default">
          Owner: {shop.owner_email}
        </AccountAlert>
        {error ? <ErrorAlert error={error} /> : null}
      </FieldGroup>
    </AccountStep>
  )
}
