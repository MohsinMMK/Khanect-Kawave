import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { patchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { ShopSettings } from "@/lib/types"

import { useReportSettingsDirty } from "./settings-dirty"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { errorMessage, shopNameError } from "./settings-model"

/**
 * Legacy Settings › Shop: the shop name edits inline in its own card with a
 * scoped Save. No sheet opens for this single value.
 */
export function ShopSection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const businessAction = useBusinessAction()

  // Local baseline: only our own save results replace it, so a normalized
  // server value (trimmed name) leaves the card clean right away.
  const [savedName, setSavedName] = useState(settings.shop_name)
  const [name, setName] = useState(settings.shop_name)
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const receiptRef = useRef<HTMLParagraphElement>(null)
  const queryClient = useQueryClient()
  const validationError = shopNameError(name)
  const dirty = name !== savedName
  useReportSettingsDirty("shop-name", canEdit && dirty)

  // After an inline save, keep focus on the focusable success receipt.
  useEffect(() => {
    if (saved) receiptRef.current?.focus()
  }, [saved])

  function discard() {
    setName(savedName)
    setRequestError(null)
    setSaved(false)
  }

  async function save() {
    if (!canEdit || pending || !dirty || validationError) return
    setPending(true)
    setRequestError(null)
    setSaved(false)
    try {
      const result = await businessAction(() =>
        patchSettings({ shop_name: name.trim() })
      )
      setSavedName(result.shop_name)
      setName(result.shop_name)
      await queryClient.invalidateQueries({ queryKey: keys.settings })
      setSaved(true)
      toast.success("Shop name saved")
    } catch (error) {
      setRequestError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="shop-heading"
    >
      <SectionHeader
        id="shop-heading"
        title="Shop"
        description="Manage the name staff see for this shop."
      />
      <RecordPanel
        padding="default"
        spacing="default"
        className="flex flex-col"
      >
        <Field>
          <FieldLabel htmlFor="shop-name">Shop name</FieldLabel>
          <Input
            id="shop-name"
            value={name}
            disabled={!canEdit || pending}
            onChange={(event) => {
              setName(event.target.value)
              setRequestError(null)
              setSaved(false)
            }}
            autoComplete="off"
            aria-invalid={Boolean(validationError)}
          />
          <FieldDescription>
            Choose the name staff see for this shop. Trimmed, 1 to 120 UTF-8
            bytes.
          </FieldDescription>
          <FieldError>{validationError}</FieldError>
        </Field>
        {requestError ? (
          <ErrorAlert
            error={new Error(requestError)}
            title="Shop name was not saved"
          />
        ) : null}
        {saved && !dirty ? (
          <p ref={receiptRef} role="status" tabIndex={-1} className="text-sm">
            Shop name saved. Staff will now see the refreshed shop name.
          </p>
        ) : null}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={pending || !dirty || Boolean(validationError)}
              onClick={() => void save()}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" /> Saving…
                </>
              ) : (
                "Save shop name"
              )}
            </Button>
            {dirty && !pending ? (
              <Button type="button" variant="ghost" onClick={discard}>
                Discard changes
              </Button>
            ) : null}
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {dirty ? "Unsaved changes." : "No unsaved changes."}
            </span>
          </div>
        ) : null}
      </RecordPanel>
      {!canEdit ? (
        <SettingsPermissionNotice>
          Only the owner can change the shop name. Your role can still view the
          saved value.
        </SettingsPermissionNotice>
      ) : null}
    </section>
  )
}
