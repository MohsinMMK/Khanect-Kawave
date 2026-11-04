import { useId, useState } from "react"
import { toast } from "@/lib/toast"

import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

import {
  approveConsoleShop,
  askConsoleShopDetails,
  closeConsoleShop,
  declineConsoleShop,
  offerConsoleExport,
  reactivateConsoleShop,
  resendConsoleApprover,
  setConsoleShopInternal,
  shopNotSuspended,
  signOutConsoleShop,
  suspendConsoleShop,
  type ConsoleShop,
  type ConsoleTableAction,
} from "./console-api"
import { useConsoleWords } from "./console-format"
import { useRefreshShops } from "./console-shop-hooks"
import { ShopActionDialog, type ShopActionKind } from "./console-action"

/**
 * The dialog for the Console action chosen on one shop (`kind`; none while
 * `null`). Each action asks why, says what happened, then rereads the shop.
 */
export function ShopActionFlow({
  shop,
  kind,
  onClose,
}: {
  shop: ConsoleShop
  kind: ShopActionKind | null
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshShops()
  const name = shop.shop_name
  const id = useId().replace(/[^\w-]/g, "")
  const [confirmName, setConfirmName] = useState("")
  const [nameError, setNameError] = useState<string | null>(null)
  const [shownKind, setShownKind] = useState(kind)
  // Each opening of Close starts with an empty name (set during render, as
  // React recommends for state derived from a prop).
  if (shownKind !== kind) {
    setShownKind(kind)
    setConfirmName("")
    setNameError(null)
  }

  async function run(action: ConsoleTableAction) {
    const id = shop.business_id
    switch (kind) {
      case "approve": {
        const result = await approveConsoleShop(id, action)
        if (result.approved)
          toast.success(t("console.detail.approved", { name }))
        else toast.info(t("console.detail.alreadyApproved"))
        break
      }
      case "decline":
        await declineConsoleShop(id, action)
        toast.success(t("console.decline.done", { name }))
        break
      case "askDetails":
        await askConsoleShopDetails(id, action)
        toast.success(t("console.askDetails.done"))
        break
      case "resendApprover":
        await resendConsoleApprover(id, action)
        toast.success(t("console.resendApprover.done"))
        break
      case "suspend":
        await suspendConsoleShop(id, action)
        toast.success(t("console.suspend.done", { name }))
        break
      case "reactivate":
        await reactivateConsoleShop(id, action)
        toast.success(t("console.reactivate.done", { name }))
        break
      case "signOutAll": {
        const result = await signOutConsoleShop(id, action)
        toast.success(
          t(
            result.sessions_ended === 1
              ? "console.signOutShop.doneOne"
              : "console.signOutShop.doneMany",
            { name, count: result.sessions_ended }
          )
        )
        break
      }
      case "offerExport": {
        const result = await offerConsoleExport(id, action)
        if (result.sent)
          toast.success(
            t(
              result.owners === 1
                ? "console.offerExport.doneOne"
                : "console.offerExport.doneMany",
              { count: result.owners }
            )
          )
        else toast.info(t("console.offerExport.noOwner"))
        break
      }
      case "close": {
        const result = await closeConsoleShop(id, confirmName, action).catch(
          (error: unknown) => {
            // The shop was reactivated meanwhile: say so and reread it, so
            // the sheet offers Suspend again.
            if (shopNotSuspended(error)) void refresh()
            throw error
          }
        )
        if (result.closed) toast.success(t("console.close.done", { name }))
        else toast.info(t("console.close.already", { name }))
        break
      }
      case "markInternal":
      case "unmarkInternal": {
        const internal = kind === "markInternal"
        await setConsoleShopInternal(id, internal, action)
        toast.success(
          t(
            internal ? "console.internal.marked" : "console.internal.unmarked",
            {
              name,
            }
          )
        )
        break
      }
      case null:
        return
    }
    onClose()
    await refresh()
  }

  return (
    <ShopActionDialog
      kind={kind ?? "approve"}
      // After one ask-again, a second decline is final.
      description={
        kind === "decline" && shop.rerequest_count > 0
          ? "console.decline.finalDescription"
          : undefined
      }
      shop={shop}
      open={kind !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      run={run}
      payload={kind === "close" ? confirmName : undefined}
      fields={
        kind === "close"
          ? (locked) => (
              <Field data-invalid={nameError ? true : undefined}>
                <FieldLabel htmlFor={`${id}-name`}>
                  {t("console.close.confirmName", { name })}
                </FieldLabel>
                <Input
                  id={`${id}-name`}
                  value={confirmName}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  dir="auto"
                  readOnly={locked}
                  aria-invalid={nameError ? true : undefined}
                  aria-describedby={nameError ? `${id}-name-error` : undefined}
                  onChange={(event) => {
                    setConfirmName(event.target.value)
                    setNameError(null)
                  }}
                />
                <FieldError id={`${id}-name-error`}>{nameError}</FieldError>
              </Field>
            )
          : undefined
      }
      check={
        kind === "close"
          ? () => {
              const matches = confirmName.trim() === name.trim()
              setNameError(matches ? null : t("console.close.nameMismatch"))
              return matches
            }
          : undefined
      }
    />
  )
}
