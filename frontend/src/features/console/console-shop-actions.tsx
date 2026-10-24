import { toast } from "sonner"

import {
  approveConsoleShop,
  askConsoleShopDetails,
  declineConsoleShop,
  reactivateConsoleShop,
  resendConsoleApprover,
  setConsoleShopInternal,
  signOutConsoleShop,
  suspendConsoleShop,
  type ConsoleShop,
  type ConsoleTableAction,
} from "./console-api"
import { useConsoleWords } from "./console-format"
import { useRefreshShops } from "./console-shop-hooks"
import { ShopActionDialog, type ShopActionKind } from "./shop-action-dialog"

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
    />
  )
}
