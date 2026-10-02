import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { Edit02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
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

import {
  ComparisonRows,
  SectionHeader,
  SettingsPermissionNotice,
  SuccessMessage,
} from "./settings-chrome"
import { errorMessage, shopNameError, type EditorStage } from "./settings-model"

export function ShopSection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const businessAction = useBusinessAction()

  const [editorOpen, setEditorOpen] = useState(false)
  const [stage, setStage] = useState<EditorStage>("edit")
  const [name, setName] = useState(settings.shop_name)
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const nameInputRef = useRef<HTMLInputElement>(null)
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null)
  const validationError = shopNameError(name)
  const dirty = name !== settings.shop_name

  function resetDraft() {
    setName(settings.shop_name)
    setStage("edit")
    setRequestError(null)
  }

  function openEditor() {
    resetDraft()
    setEditorOpen(true)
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
        action={
          canEdit ? (
            <Button type="button" onClick={openEditor}>
              <HugeiconsIcon
                icon={Edit02Icon}
                data-icon="inline-start"
                aria-hidden="true"
              />
              Edit shop name
            </Button>
          ) : undefined
        }
      />
      <RecordPanel>
        <div className="grid gap-2 px-4 py-3 @lg/settings:grid-cols-[minmax(0,1fr)_minmax(12rem,1fr)] @lg/settings:items-center">
          <div>
            <h3 className="font-medium">Shop name</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Used across the staff workspace and posted documents.
            </p>
          </div>
          <p className="min-w-0 font-medium break-words" dir="auto">
            {settings.shop_name}
          </p>
        </div>
      </RecordPanel>
      {!canEdit ? (
        <SettingsPermissionNotice>
          Only the owner can change the shop name. Your role can still view the
          saved value.
        </SettingsPermissionNotice>
      ) : null}
      <FormSheet
        open={editorOpen}
        onOpenChange={setEditorOpen}
        title={
          stage === "edit"
            ? "Edit shop name"
            : stage === "review"
              ? "Review shop name"
              : "Shop name saved"
        }
        description={
          stage === "success"
            ? "The saved shop policy has been refreshed."
            : "Step " + (stage === "edit" ? 1 : 2) + " of 2"
        }
        dirty={stage !== "success" && dirty}
        pending={pending}
        onDiscard={resetDraft}
        initialFocusRef={stage === "review" ? reviewHeadingRef : nameInputRef}
        footer={
          stage === "edit" ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setEditorOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={Boolean(validationError) || !dirty}
                onClick={() => {
                  setStage("review")
                  requestAnimationFrame(() => reviewHeadingRef.current?.focus())
                }}
              >
                Review changes
              </Button>
            </>
          ) : stage === "review" ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setStage("edit")
                  requestAnimationFrame(() => nameInputRef.current?.focus())
                }}
              >
                Back
              </Button>
              <Button
                type="button"
                disabled={pending}
                onClick={async () => {
                  setPending(true)
                  setRequestError(null)
                  try {
                    await businessAction(() =>
                      patchSettings({ shop_name: name.trim() })
                    )
                    void queryClient.invalidateQueries({
                      queryKey: keys.settings,
                    })
                    setStage("success")
                    toast.success("Shop name saved")
                  } catch (error) {
                    setRequestError(errorMessage(error))
                  } finally {
                    setPending(false)
                  }
                }}
              >
                {pending ? (
                  <>
                    <Spinner data-icon="inline-start" /> Saving…
                  </>
                ) : (
                  "Save shop name"
                )}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={() => setEditorOpen(false)}>
              Done
            </Button>
          )
        }
      >
        {stage === "edit" ? (
          <Field>
            <FieldLabel htmlFor="shop-name">Shop name</FieldLabel>
            <Input
              ref={nameInputRef}
              id="shop-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setRequestError(null)
              }}
              maxLength={121}
              autoComplete="off"
              aria-invalid={Boolean(validationError)}
            />
            <FieldDescription>
              Choose the name staff see for this shop. Maximum 120 characters.
            </FieldDescription>
            <FieldError>{validationError}</FieldError>
          </Field>
        ) : stage === "review" ? (
          <div className="flex flex-col gap-4">
            <h3
              ref={reviewHeadingRef}
              tabIndex={-1}
              className="font-heading text-lg font-semibold outline-none"
            >
              Confirm the saved name
            </h3>
            <ComparisonRows
              rows={[
                {
                  label: "Shop name",
                  saved: settings.shop_name,
                  proposed: name.trim(),
                },
              ]}
            />
            {requestError ? (
              <ErrorAlert
                error={new Error(requestError)}
                title="Shop name was not saved"
              />
            ) : null}
          </div>
        ) : (
          <SuccessMessage
            title="Shop name saved"
            description="Staff will now see the refreshed shop name."
          />
        )}
      </FormSheet>
    </section>
  )
}
