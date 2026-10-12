import { useEffect, useId, useRef, useState } from "react"
import { Upload01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "sonner"

import { ErrorAlert } from "@/components/query-state"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { SettingsRow } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { FieldDescription } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { IconTile } from "@/components/icon-tile"
import { removeBusinessLogo, uploadBusinessLogo } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import type { ShopSettings } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { useReportSettingsDirty } from "./settings-dirty"
import {
  fileToBase64,
  LOGO_TYPES,
  logoFileError,
  savedLogoSrc,
  shopInitial,
  type LogoMime,
} from "./shop-logo-model"

type ChosenLogo = { file: File; previewUrl: string }

/**
 * Shop profile › Logo row. Choosing a valid file uploads it at once with the
 * settings version (it never waits for the page's save bar); Remove asks
 * first. Each action is its own versioned request, separate from the name
 * and contact details. A file that did not upload stays chosen (with Try
 * again and Cancel) and counts as unsaved.
 */
export function ShopLogoRow({
  settings,
  canEdit,
  onSaved,
  onReload,
}: {
  settings: ShopSettings
  canEdit: boolean
  onSaved: (result: ShopSettings) => void
  /** Loads the latest saved settings after someone else changed them. */
  onReload: () => Promise<unknown>
}) {
  const t = useT()
  const businessAction = useBusinessAction()
  const inputId = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const [chosen, setChosen] = useState<ChosenLogo | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [conflict, setConflict] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [pending, setPending] = useState<"upload" | "remove" | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const logo = settings.logo ?? null
  const version = settings.configuration_version
  const editable = canEdit && version !== undefined
  const busy = Boolean(pending) || reloading

  // A chosen file that is not uploaded yet is unsaved work: report it until
  // the upload lands, Cancel clears it, or the card unmounts.
  useReportSettingsDirty("shop-logo", editable && chosen !== null)

  useEffect(
    () => () => {
      if (chosen) URL.revokeObjectURL(chosen.previewUrl)
    },
    [chosen]
  )

  function clearChoice() {
    setChosen(null)
    setFileError(null)
    setError(null)
    if (fileInput.current) fileInput.current.value = ""
  }

  function fail(failure: unknown) {
    setError(failure)
    setConflict(failure instanceof ApiRequestError && failure.status === 409)
  }

  async function upload(target: ChosenLogo) {
    if (version === undefined || pending) return
    setPending("upload")
    setError(null)
    try {
      const logoBase64 = await fileToBase64(target.file)
      const result = await businessAction(() =>
        uploadBusinessLogo({
          expected_version: version,
          logo_base64: logoBase64,
          logo_mime: target.file.type as LogoMime,
        })
      )
      onSaved(result)
      clearChoice()
      toast.success(
        t(logo ? "settings.shop.logo.replaced" : "settings.shop.logo.uploaded")
      )
    } catch (failure) {
      fail(failure)
    } finally {
      setPending(null)
    }
  }

  function choose(file: File | undefined) {
    if (!file) return
    setError(null)
    setConflict(false)
    const problem = logoFileError(file, t)
    if (fileInput.current) fileInput.current.value = ""
    if (problem) {
      setFileError(problem)
      return
    }
    setFileError(null)
    const next = { file, previewUrl: URL.createObjectURL(file) }
    setChosen(next)
    void upload(next)
  }

  async function remove() {
    if (version === undefined || pending) return
    setPending("remove")
    setError(null)
    try {
      const result = await businessAction(() => removeBusinessLogo(version))
      onSaved(result)
      setConfirmRemove(false)
      toast.success(t("settings.shop.logo.removed"))
    } catch (failure) {
      setConfirmRemove(false)
      fail(failure)
    } finally {
      setPending(null)
    }
  }

  async function reloadLatest() {
    setReloading(true)
    try {
      await onReload()
      setConflict(false)
      setError(null)
    } catch (failure) {
      setError(failure)
    } finally {
      setReloading(false)
    }
  }

  const src = chosen ? chosen.previewUrl : savedLogoSrc(settings)
  const facts = chosen
    ? [
        chosen.file.name,
        t("settings.shop.logo.kilobytes", {
          size: Math.ceil(chosen.file.size / 1024),
        }),
        pending === "upload"
          ? t("settings.shop.logo.uploadingFile")
          : t("settings.shop.logo.notUploaded"),
      ].join(" · ")
    : logo
      ? [
          logo.mime.replace("image/", "").toUpperCase(),
          t("settings.shop.logo.kilobytes", {
            size: Math.ceil(logo.byte_size / 1024),
          }),
          logo.width && logo.height
            ? t("settings.shop.logo.pixels", {
                width: logo.width,
                height: logo.height,
              })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : t("settings.shop.logo.none")

  return (
    <SettingsRow
      label={t("settings.shop.logo.title")}
      description={`${t("settings.shop.logo.description")}${
        editable ? ` ${t("settings.shop.logo.hint")}` : ""
      }`}
      control="wide"
      highlight="header"
      error={fileError}
    >
      {(control) => {
        // The row's description and file error, then the file rules.
        const describedBy = [control["aria-describedby"], `${inputId}-help`]
          .filter(Boolean)
          .join(" ")
        return (
          <>
            <div className="flex min-w-0 items-center gap-3">
              <IconTile size="photo">
                {src ? (
                  <img
                    src={src}
                    alt={t(
                      chosen
                        ? "settings.shop.logo.newPreview"
                        : "settings.shop.logo.current"
                    )}
                    className="size-full object-contain"
                  />
                ) : (
                  <span
                    className="text-lg font-medium"
                    aria-hidden="true"
                    dir="auto"
                  >
                    {shopInitial(settings.shop_name)}
                  </span>
                )}
              </IconTile>
              <p className="min-w-0 text-sm break-words text-muted-foreground">
                {facts}
              </p>
            </div>
            {editable ? (
              <>
                <Label htmlFor={inputId} className="sr-only">
                  {t(
                    logo
                      ? "settings.shop.logo.replaceImage"
                      : "settings.shop.logo.chooseImage"
                  )}
                </Label>
                {/* The native picker stays for its label and file events; staff
              press the Upload button instead. */}
                <input
                  ref={fileInput}
                  id={inputId}
                  type="file"
                  className="sr-only"
                  tabIndex={-1}
                  accept={LOGO_TYPES.join(",")}
                  disabled={busy}
                  aria-invalid={Boolean(fileError) || undefined}
                  aria-describedby={describedBy}
                  onChange={(event) => choose(event.target.files?.[0])}
                />
                <div className="flex flex-wrap gap-2">
                  {chosen && !pending ? (
                    <>
                      <Button
                        type="button"
                        disabled={busy || conflict}
                        onClick={() => void upload(chosen)}
                      >
                        {t("settings.shop.tryAgain")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={clearChoice}
                      >
                        {t("settings.shop.logo.cancel")}
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      aria-describedby={describedBy}
                      onClick={() => fileInput.current?.click()}
                    >
                      {pending === "upload" ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <HugeiconsIcon
                          icon={Upload01Icon}
                          data-icon="inline-start"
                        />
                      )}
                      {pending === "upload"
                        ? t("settings.shop.logo.uploading")
                        : t(
                            logo
                              ? "settings.shop.logo.replace"
                              : "settings.shop.logo.upload"
                          )}
                    </Button>
                  )}
                  {logo && !chosen ? (
                    <AlertDialog
                      open={confirmRemove}
                      onOpenChange={(open) => {
                        if (!pending) setConfirmRemove(open)
                      }}
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirmRemove(true)}
                      >
                        {t("settings.shop.logo.remove")}
                      </Button>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            {t("settings.shop.logo.removeTitle")}
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            {t("settings.shop.logo.removeDescription")}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel disabled={Boolean(pending)}>
                            {t("settings.shop.logo.keep")}
                          </AlertDialogCancel>
                          <AlertDialogAction
                            variant="destructive"
                            disabled={Boolean(pending)}
                            onClick={() => void remove()}
                          >
                            {pending === "remove" ? (
                              <Spinner data-icon="inline-start" />
                            ) : null}
                            {t("settings.shop.logo.remove")}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  ) : null}
                </div>
                <FieldDescription id={`${inputId}-help`}>
                  {t("settings.shop.logo.fileHelp")}
                </FieldDescription>
              </>
            ) : null}
            {error ? (
              <ErrorAlert
                error={error}
                title={
                  conflict
                    ? t("settings.shop.conflictTitle")
                    : t("settings.shop.logo.notChanged")
                }
                recovery={
                  conflict ? t("settings.shop.conflictRecovery") : undefined
                }
              />
            ) : null}
            {conflict ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                disabled={reloading}
                onClick={() => void reloadLatest()}
              >
                {reloading ? <Spinner data-icon="inline-start" /> : null}
                {t("settings.shop.loadLatest")}
              </Button>
            ) : null}
          </>
        )
      }}
    </SettingsRow>
  )
}
