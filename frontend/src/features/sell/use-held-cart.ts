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
    send_to_kitchen?: boolean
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
  /**
   * Saves the held cart. With `sendToKitchen` (table service) the API also
   * sends what is new since the last send and returns those tickets.
   */
  async function save(
    content: PosHeldCartContent,
    { sendToKitchen = false }: { sendToKitchen?: boolean } = {}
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
        ...(sendToKitchen ? { send_to_kitchen: true } : {}),
      }
    try {
      const result = active
        ? await updatePosHeldCart(active.id, {
            expected_version: active.version,
            content,
            ...(sendToKitchen ? { send_to_kitchen: true } : {}),
          })
        : await createPosHeldCart(createAttempt.current!)
      if (sessionRuntime.getSnapshot().epoch !== epoch.current) return null
      if (
        !result?.id ||
        !Number.isInteger(result.version) ||
        result.version < 1 ||
        !["open", "consumed", "discarded"].includes(result.status)
      )
        throw new ApiRequestError(
          "This held sale is no longer available. Reload the held sales.",
          409,
          "pos_held_cart_closed"
        )
      createAttempt.current = null
      unknownCreate.current = false
      setUncertain(false)
      setReloadRequired(false)
      void queryClient.invalidateQueries({ queryKey: keys.posHeldCarts })
      if (result.kitchen_tickets?.length)
        void queryClient.invalidateQueries({ queryKey: keys.kitchen })
      if (result.status !== "open") {
        // A closed replay acknowledges the save. Returning null preserves the
        // caller's local lines and prevents checkout using the closed link.
        setActive(null)
        setError(
          new Error(
            `This held sale was already ${result.status === "consumed" ? "completed" : "discarded"} on another screen. Your items are still here. You can carry on or clear the sale.`
          )
        )
        return null
      }
      setActive(result)
      return result
    } catch (failure) {
      if (sessionRuntime.getSnapshot().epoch !== epoch.current) return null
      if (
        active &&
        failure instanceof ApiRequestError &&
        failure.status === 409 &&
        failure.code === "pos_held_cart_closed"
      ) {
        createAttempt.current = null
        unknownCreate.current = false
        setActive(null)
        setUncertain(false)
        setReloadRequired(false)
        setError(
          new Error(
            "This held sale was already completed or discarded on another screen. Your items are still here. You can carry on or clear the sale."
          )
        )
        void queryClient.invalidateQueries({ queryKey: keys.posHeldCarts })
        return null
      }
      setError(failure)
      if (active)
        setReloadRequired(
          heldCartConflict(failure) ||
            (failure instanceof ApiRequestError && failure.status === 404) ||
            !isDefiniteRejection(failure, {
              400: [
                "pos_held_cart_amount_too_large",
                "pos_held_cart_service_quantity_invalid",
              ],
            })
        )
      else {
        const keep =
          unknownCreate.current ||
          !isDefiniteRejection(failure, {
            400: [
              "pos_held_cart_amount_too_large",
              "pos_held_cart_service_quantity_invalid",
            ],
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
