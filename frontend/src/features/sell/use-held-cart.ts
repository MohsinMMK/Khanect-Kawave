import { useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { createPosHeldCart, updatePosHeldCart } from "@/lib/api"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import type { PosHeldCartContent, PosHeldCartView } from "@/lib/types"

export function heldCartConflict(error: unknown) {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    ["pos_held_cart_changed", "pos_held_cart_closed"].includes(error.code)
  )
}

/** Create retries freeze the whole request. CAS failures require a fresh read. */
export function useHeldCart(onGuardChange: (guarded: boolean) => void) {
  const queryClient = useQueryClient()
  const epoch = useRef(sessionRuntime.getSnapshot().epoch)
  const pendingRef = useRef(false)
  const createAttempt = useRef<{
    idempotency_key: string
    content: PosHeldCartContent
  } | null>(null)
  const unknownCreate = useRef(false)
  const [pending, setPending] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [reloadRequired, setReloadRequired] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [active, setActive] = useState<PosHeldCartView | null>(null)
  function isRetained() {
    return pendingRef.current || createAttempt.current !== null
  }
  async function save(
    content: PosHeldCartContent
  ): Promise<PosHeldCartView | null> {
    if (
      pendingRef.current ||
      reloadRequired ||
      sessionRuntime.getSnapshot().epoch !== epoch.current
    )
      return null
    pendingRef.current = true
    setPending(true)
    setError(null)
    onGuardChange(true)
    if (!active && !createAttempt.current)
      createAttempt.current = {
        idempotency_key: newIdempotencyKey("held"),
        content: structuredClone(content),
      }
    try {
      const result = active
        ? await updatePosHeldCart(active.id, {
            expected_version: active.version,
            content,
          })
        : await createPosHeldCart(createAttempt.current!)
      if (sessionRuntime.getSnapshot().epoch !== epoch.current) return null
      if (
        !result?.id ||
        !Number.isInteger(result.version) ||
        result.version < 1 ||
        result.status !== "open"
      )
        throw new ApiRequestError(
          "This held sale is no longer available. Reload held sales.",
          409,
          "pos_held_cart_closed"
        )
      createAttempt.current = null
      unknownCreate.current = false
      setUncertain(false)
      setActive(result)
      void queryClient.invalidateQueries({ queryKey: keys.posHeldCarts })
      return result
    } catch (failure) {
      if (sessionRuntime.getSnapshot().epoch !== epoch.current) return null
      setError(failure)
      if (active)
        setReloadRequired(
          heldCartConflict(failure) ||
            (failure instanceof ApiRequestError && failure.status === 404) ||
            !isDefiniteRejection(failure, {
              400: ["pos_held_cart_amount_too_large"],
            })
        )
      else {
        const keep =
          unknownCreate.current ||
          !isDefiniteRejection(failure, {
            400: ["pos_held_cart_amount_too_large"],
          })
        unknownCreate.current = keep
        setUncertain(keep)
        if (!keep) createAttempt.current = null
      }
      return null
    } finally {
      pendingRef.current = false
      if (sessionRuntime.getSnapshot().epoch === epoch.current) {
        setPending(false)
        onGuardChange(createAttempt.current !== null)
      }
    }
  }
  function adopt(cart: PosHeldCartView) {
    setActive(cart)
    setError(null)
    setReloadRequired(false)
  }
  return {
    save,
    active,
    adopt,
    pending,
    uncertain,
    error,
    reloadRequired,
    isRetained,
  }
}
