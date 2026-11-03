import { useRef, useState } from "react"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import {
  MEMBERSHIP_ROLE_LABELS,
  useBusinessChoices,
  type BusinessChoice,
} from "@/components/business-choices"
import { Button } from "./ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog"
import { Field, FieldDescription, FieldLabel } from "./ui/field"
import { NativeSelect, NativeSelectOption } from "./ui/native-select"
import { ErrorAlert, LoadingBlock } from "./query-state"

/** The role, marked when the shop is paused or still waiting for approval. */
function shopRoleLabel(
  choice: BusinessChoice,
  t: ReturnType<typeof useT>
): string {
  const role = t(MEMBERSHIP_ROLE_LABELS[choice.role])
  if (choice.suspended) return t("shell.shopRolePaused", { role })
  if (choice.access_pending) return t("shell.shopRoleWaiting", { role })
  return role
}

/**
 * Confirms a shop switch, which closes open drafts. `businessId` is the shop
 * picked in the shop menu; null keeps the dialog closed.
 */
export function SwitchShopDialog({
  businessId,
  onClose,
}: {
  businessId: string | null
  onClose: () => void
}) {
  const t = useT()
  const auth = useAuth()
  const business = auth.user?.current_business
  const managed = auth.user?.identity?.kind === "managed"
  const [shownFor, setShownFor] = useState(businessId)
  const [selected, setSelected] = useState(businessId ?? "")
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  // A new pick from the menu preselects that shop.
  if (businessId !== shownFor) {
    setShownFor(businessId)
    if (businessId) setSelected(businessId)
  }
  const choices = useBusinessChoices(businessId !== null && managed)
  const shops = choices.data?.businesses ?? []
  // Paused shops stay listed so the pick from the menu explains itself, but
  // cannot be opened: the server answers `shop_suspended`.
  const selectedPaused = shops.some(
    (choice) => choice.business_id === selected && choice.suspended === true
  )
  if (!business || !managed) return null
  return (
    <Dialog
      open={businessId !== null}
      onOpenChange={(value) => {
        if (!pending && !value) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("shell.switchShop.title")}</DialogTitle>
          <DialogDescription>{t("shell.switchShop.help")}</DialogDescription>
        </DialogHeader>
        {choices.isPending ? (
          <LoadingBlock label={t("shell.switchShop.loading")} />
        ) : choices.isError ? (
          <ErrorAlert
            error={choices.error}
            title={t("shell.switchShop.unavailable")}
            onRetry={() => void choices.refetch()}
            retryLabel={t("shell.switchShop.retry")}
          />
        ) : shops.length === 0 ? (
          <p className="text-sm">{t("shell.switchShop.none")}</p>
        ) : (
          <Field>
            <FieldLabel htmlFor="business-choice">
              {t("shell.switchShop.shop")}
            </FieldLabel>
            <NativeSelect
              id="business-choice"
              value={selected}
              disabled={pending}
              onChange={(event) => setSelected(event.target.value)}
            >
              {shops.map((choice) => (
                <NativeSelectOption
                  key={choice.business_id}
                  value={choice.business_id}
                  disabled={choice.suspended === true}
                >
                  {choice.display_name || t("shell.switchShop.unnamed")} ·{" "}
                  {shopRoleLabel(choice, t)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {selectedPaused ? (
              <FieldDescription>
                {t("shell.switchShop.paused")}
              </FieldDescription>
            ) : null}
          </Field>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            {t("shell.switchShop.cancel")}
          </Button>
          <Button
            disabled={
              pending ||
              selected === business.business_id ||
              selectedPaused ||
              !shops.some((choice) => choice.business_id === selected)
            }
            onClick={async () => {
              if (lock.current) return
              lock.current = true
              setPending(true)
              try {
                await auth.switchBusiness(selected)
              } catch {
                /* Persistent AuthProvider notice survives the workspace replacement. */
              } finally {
                lock.current = false
                setPending(false)
              }
            }}
          >
            {pending
              ? t("shell.switchShop.switching")
              : t("shell.switchShop.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
