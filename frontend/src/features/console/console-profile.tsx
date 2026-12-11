import {
  Camera01Icon,
  Delete02Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useId, useMemo, useRef, useState, type FormEvent } from "react"
import { toast } from "@/lib/toast"

import { AccountPasswordInput } from "@/components/account-fields"
import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import {
  SettingsFieldPair,
  SettingsGroup,
  SettingsMediaRow,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import { useTheme } from "@/components/theme-provider"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { errorMessage } from "@/features/settings/settings-model"
import { personInitials } from "@/features/settings/team-access"
import { useAppearance } from "@/lib/appearance-context"
import { allZoneChoices } from "@/lib/countries"
import { ApiRequestError } from "@/lib/http"
import {
  LANGUAGE_OPTIONS,
  useT,
  type MessageKey,
  type Translate,
} from "@/lib/i18n/i18n"
import { compressAvatar } from "@/lib/image-compress"
import { characterCount } from "@/lib/profile-api"

import {
  CONSOLE_NAME_MAX_CHARS,
  changeConsoleEmail,
  consoleKeys,
  consolePhotoUrl,
  currentPasswordWrong,
  removeConsolePhoto,
  setConsolePhoto,
  updateConsoleProfile,
  updateConsoleNotifications,
  type ConsoleLocale,
  type ConsoleNotifications,
  type ConsoleOperator,
  type ConsoleProfilePatch,
  type ConsoleTheme,
} from "./console-api"
import { useConsoleEnded } from "./console-session"

const CONTROL_CHARACTER = /\p{Cc}/u
const THEMES: readonly ConsoleTheme[] = ["system", "light", "dark"]

function nameProblem(value: string, t: Translate): string | undefined {
  const name = value.trim()
  if (!name) return t("settings.profile.nameRequired")
  if (characterCount(name) > CONSOLE_NAME_MAX_CHARS)
    return t("settings.profile.nameTooLong", { max: CONSOLE_NAME_MAX_CHARS })
  if (CONTROL_CHARACTER.test(name)) return t("settings.profile.nameNotAllowed")
  return undefined
}

/** A failed request that means the session ended rereads the operator. */
function useSaveProfile() {
  const queryClient = useQueryClient()
  const ended = useConsoleEnded()
  return async (patch: ConsoleProfilePatch) => {
    try {
      await updateConsoleProfile(patch)
    } catch (error) {
      if (error instanceof ApiRequestError && [401, 404].includes(error.status))
        ended()
      throw error
    }
    await queryClient.invalidateQueries({ queryKey: consoleKeys.me })
  }
}

/** The operator's photo, or their initials. */
function OperatorAvatar({
  operator,
  size = "default",
}: {
  operator: Pick<ConsoleOperator, "display_name" | "photo_version">
  size?: "default" | "sm" | "lg" | "profile"
}) {
  const src = consolePhotoUrl(operator.photo_version)
  return (
    <Avatar size={size}>
      {src ? <AvatarImage src={src} alt="" /> : null}
      <AvatarFallback>{personInitials(operator.display_name)}</AvatarFallback>
    </Avatar>
  )
}

/**
 * Console › Profile: the operator's own photo, name, sign-in email and
 * preferences. The name saves with the save bar; the preferences save to
 * the account as they are chosen, so they follow it to every browser.
 */
export function ConsoleProfile({ operator }: { operator: ConsoleOperator }) {
  const t = useT()
  const [baseline, setBaseline] = useState(operator.display_name)
  const [seen, setSeen] = useState(operator.display_name)
  const [name, setName] = useState(operator.display_name)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const save = useSaveProfile()
  // A newer saved name (another tab) replaces an untouched draft.
  if (operator.display_name !== seen) {
    setSeen(operator.display_name)
    if (name === baseline) {
      setBaseline(operator.display_name)
      setName(operator.display_name)
    }
  }
  const dirty = name.trim() !== baseline
  const problem = dirty ? nameProblem(name, t) : undefined

  async function saveName() {
    if (pending || !dirty || problem) return
    setPending(true)
    setFailure(null)
    try {
      await save({ display_name: name.trim() })
      setBaseline(name.trim())
      setName(name.trim())
      toast.success(t("settings.profile.nameSaved"))
    } catch (error) {
      setFailure(error)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.profile.title")}
        titleIcon={UserCircleIcon}
      />

      <SettingsGroup framed={false} title={t("settings.profile.you")} hideTitle>
        <ConsolePhotoRow operator={{ ...operator, display_name: name }} />
        <SettingsRow
          label={t("console.profile.name")}
          htmlFor="console-profile-name"
          error={problem}
        >
          {(control) => (
            <Input
              {...control}
              autoComplete="name"
              value={name}
              disabled={pending}
              onChange={(event) => {
                setName(event.target.value)
                setFailure(null)
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") void saveName()
              }}
            />
          )}
        </SettingsRow>
        <ConsoleEmailRow operator={operator} />
      </SettingsGroup>

      <ConsolePreferences operator={operator} />

      <ConsoleEmailChoices operator={operator} />

      <SettingsSaveBar
        count={dirty ? 1 : 0}
        pending={pending}
        onSave={() => void saveName()}
        onDiscard={() => {
          setName(baseline)
          setFailure(null)
        }}
        saveDisabled={Boolean(problem)}
        error={
          failure
            ? t("settings.profile.nameNotSaved", {
                reason: errorMessage(failure),
              })
            : undefined
        }
      />
    </div>
  )
}

function ConsolePhotoRow({ operator }: { operator: ConsoleOperator }) {
  const t = useT()
  const queryClient = useQueryClient()
  const ended = useConsoleEnded()
  const fileRef = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const hasPhoto = operator.photo_version !== null

  function failed(error: unknown) {
    if (error instanceof ApiRequestError && [401, 404].includes(error.status))
      ended()
    setProblem(
      t("settings.profile.photoNotSaved", { reason: errorMessage(error) })
    )
  }
  async function refresh() {
    setProblem(null)
    await queryClient.invalidateQueries({ queryKey: consoleKeys.me })
  }

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const image = await compressAvatar(file)
      await setConsolePhoto(image.bytes_base64, image.mime)
    },
    onSuccess: async () => {
      toast.success(t("settings.profile.photoSaved"))
      await refresh()
    },
    onError: failed,
  })
  const removal = useMutation({
    mutationFn: removeConsolePhoto,
    onSuccess: async () => {
      toast.success(t("settings.profile.photoRemoved"))
      await refresh()
    },
    onError: failed,
  })
  const busy = upload.isPending || removal.isPending

  return (
    <div className="flex flex-col gap-2">
      <SettingsMediaRow
        media={<OperatorAvatar operator={operator} size="profile" />}
        title={t("settings.profile.photo")}
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ""
                if (file) upload.mutate(file)
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              aria-busy={upload.isPending || undefined}
              onClick={() => fileRef.current?.click()}
            >
              {upload.isPending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : (
                <HugeiconsIcon icon={Camera01Icon} data-icon="inline-start" />
              )}
              {hasPhoto
                ? t("settings.profile.photoChange")
                : t("settings.profile.photoUpload")}
            </Button>
            {hasPhoto ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-busy={removal.isPending || undefined}
                onClick={() => removal.mutate()}
              >
                <HugeiconsIcon icon={Delete02Icon} data-icon="inline-start" />
                {t("settings.profile.photoRemove")}
              </Button>
            ) : null}
          </>
        }
      />
      {problem ? <FieldError>{problem}</FieldError> : null}
    </div>
  )
}

/**
 * The sign-in email, read-only. Changing it sends a link to the new address
 * and needs the password; it shows only while Console email can send.
 */
function ConsoleEmailRow({ operator }: { operator: ConsoleOperator }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <SettingsRow
        label={t("settings.profile.email")}
        htmlFor="console-profile-email"
      >
        {(control) => (
          <InputGroup>
            <InputGroupInput
              {...control}
              readOnly
              dir="ltr"
              value={operator.email}
            />
            {operator.mail_available ? (
              <InputGroupAddon align="inline-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setOpen(true)}
                >
                  {t("console.profile.changeEmail")}
                </Button>
              </InputGroupAddon>
            ) : null}
          </InputGroup>
        )}
      </SettingsRow>
      <ChangeEmailDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

function ChangeEmailDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open ? <ChangeEmailForm onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ChangeEmailForm({ onClose }: { onClose: () => void }) {
  const t = useT()
  const id = useId().replace(/[^\w-]/g, "")
  const ended = useConsoleEnded()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [problems, setProblems] = useState<{
    email?: string
    password?: string
  }>({})
  const [failure, setFailure] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const lock = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setFailure(null)
    const next = {
      email: email.trim() ? undefined : t("console.signIn.emailRequired"),
      password: password
        ? undefined
        : t("settings.profile.passwordDialog.currentRequired"),
    }
    setProblems(next)
    if (next.email || next.password) return
    lock.current = true
    setPending(true)
    try {
      await changeConsoleEmail(email.trim(), password)
      toast.success(t("console.profile.emailSent", { email: email.trim() }))
      onClose()
    } catch (error) {
      if (currentPasswordWrong(error)) {
        setPassword("")
        setProblems({
          password: t("settings.profile.passwordDialog.wrongCurrent"),
        })
      } else if (
        error instanceof ApiRequestError &&
        error.fieldErrors.new_email
      ) {
        setProblems({ email: error.fieldErrors.new_email })
      } else if (
        error instanceof ApiRequestError &&
        [401, 404].includes(error.status)
      ) {
        onClose()
        ended()
      } else setFailure(error)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="contents"
    >
      <DialogHeader>
        <DialogTitle>{t("console.profile.changeEmailTitle")}</DialogTitle>
        <DialogDescription>
          {t("console.profile.changeEmailNote")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-4">
          <FieldGroup density="form">
            <Field data-invalid={problems.email ? true : undefined}>
              <FieldLabel htmlFor={`${id}-email`}>
                {t("console.profile.newEmail")}
              </FieldLabel>
              <Input
                id={`${id}-email`}
                type="email"
                dir="ltr"
                autoComplete="email"
                autoFocus
                value={email}
                disabled={pending}
                aria-invalid={problems.email ? true : undefined}
                onChange={(event) => {
                  setEmail(event.target.value)
                  setProblems((current) => ({ ...current, email: undefined }))
                }}
              />
              <FieldError>{problems.email}</FieldError>
            </Field>
            <Field data-invalid={problems.password ? true : undefined}>
              <FieldLabel htmlFor={`${id}-password`}>
                {t("settings.profile.passwordDialog.current")}
              </FieldLabel>
              <AccountPasswordInput
                id={`${id}-password`}
                autoComplete="current-password"
                value={password}
                visible={visible}
                onVisibilityChange={setVisible}
                disabled={pending}
                aria-invalid={problems.password ? true : undefined}
                onChange={(event) => {
                  setPassword(event.target.value)
                  setProblems((current) => ({
                    ...current,
                    password: undefined,
                  }))
                }}
              />
              <FieldError>{problems.password}</FieldError>
            </Field>
          </FieldGroup>
          {failure ? (
            <ErrorAlert
              error={failure}
              title={t("console.profile.emailNotSent")}
            />
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onClose}
        >
          {t("console.cancel")}
        </Button>
        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? (
            <Spinner data-icon="inline-start" aria-hidden="true" />
          ) : null}
          {t("console.profile.sendLink")}
        </Button>
      </DialogFooter>
    </form>
  )
}

/**
 * Language, time zone and theme. Each choice applies here at once and is
 * saved to the account; a refused save puts the last saved one back.
 */
function ConsolePreferences({ operator }: { operator: ConsoleOperator }) {
  const t = useT()
  const { setPreferences } = useAppearance()
  const { setTheme } = useTheme()
  const save = useSaveProfile()
  const zones = useMemo(() => allZoneChoices(), [])
  const zoneLabel = (zone: string) =>
    zones.find((choice) => choice.zone === zone)?.label ?? zone

  function applyLocale(locale: ConsoleLocale) {
    setPreferences((current) =>
      current.language === locale ? current : { ...current, language: locale }
    )
  }

  async function choose(patch: ConsoleProfilePatch) {
    if (patch.locale) applyLocale(patch.locale)
    if (patch.theme) setTheme(patch.theme)
    try {
      await save(patch)
    } catch (error) {
      if (patch.locale) applyLocale(operator.locale)
      if (patch.theme) setTheme(operator.theme)
      toast.error(
        t("console.profile.notSaved", { reason: errorMessage(error) })
      )
    }
  }

  return (
    <SettingsGroup framed={false} title={t("settings.preferences.title")}>
      <SettingsFieldPair>
        <SettingsRow
          label={t("settings.appearance.language")}
          htmlFor="console-profile-language"
        >
          {(control) => (
            <AppSelect
              id="console-profile-language"
              aria-describedby={control["aria-describedby"]}
              value={operator.locale}
              options={LANGUAGE_OPTIONS.map((option) => ({ ...option }))}
              placeholder={t("settings.appearance.language")}
              onChange={(value) =>
                void choose({ locale: value as ConsoleLocale })
              }
            />
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settings.appearance.theme")}
          htmlFor="console-profile-theme"
        >
          {(control) => (
            <AppSelect
              id="console-profile-theme"
              aria-describedby={control["aria-describedby"]}
              value={operator.theme}
              options={THEMES.map((value) => ({
                value,
                label: t(`settings.appearance.theme.${value}`),
              }))}
              placeholder={t("settings.appearance.theme")}
              onChange={(value) =>
                void choose({ theme: value as ConsoleTheme })
              }
            />
          )}
        </SettingsRow>
      </SettingsFieldPair>
      <SettingsRow
        label={t("settings.preferences.timeZone")}
        htmlFor="console-profile-zone"
      >
        {() => (
          <Combobox<string>
            items={zones.map((choice) => choice.zone)}
            value={operator.time_zone}
            onValueChange={(zone) => {
              if (zone && zone !== operator.time_zone)
                void choose({ time_zone: zone })
            }}
            itemToStringLabel={zoneLabel}
            filter={(zone, search) =>
              zoneLabel(zone).toLowerCase().includes(search.toLowerCase())
            }
            autoHighlight
          >
            <ComboboxInput
              id="console-profile-zone"
              placeholder={t("console.profile.zoneSearch")}
              className="w-full"
              triggerLabel={t("console.profile.zoneShow")}
            />
            <ComboboxContent>
              <ComboboxEmpty>{t("console.profile.zoneNone")}</ComboboxEmpty>
              <ComboboxList>
                {(zone: string) => (
                  <ComboboxItem key={zone} value={zone}>
                    {zoneLabel(zone)}
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        )}
      </SettingsRow>
    </SettingsGroup>
  )
}

const EMAIL_CHOICES = [
  { key: "new_shop", label: "console.profile.emails.newShop" },
  { key: "long_wait", label: "console.profile.emails.longWait" },
  { key: "failed_email", label: "console.profile.emails.failedEmail" },
  { key: "daily_summary", label: "console.profile.emails.dailySummary" },
] as const satisfies readonly {
  key: keyof ConsoleNotifications
  label: MessageKey
}[]

/** Which Console emails come to this operator; each switch saves at once. */
function ConsoleEmailChoices({ operator }: { operator: ConsoleOperator }) {
  const t = useT()
  const queryClient = useQueryClient()
  const ended = useConsoleEnded()
  const [saving, setSaving] = useState<keyof ConsoleNotifications | null>(null)

  async function choose(key: keyof ConsoleNotifications, on: boolean) {
    setSaving(key)
    try {
      await updateConsoleNotifications({ [key]: on })
      await queryClient.invalidateQueries({ queryKey: consoleKeys.me })
      toast.success(t("console.profile.emails.saved"))
    } catch (error) {
      if (error instanceof ApiRequestError && [401, 404].includes(error.status))
        ended()
      else
        toast.error(
          t("console.profile.notSaved", { reason: errorMessage(error) })
        )
    } finally {
      setSaving(null)
    }
  }

  return (
    <SettingsGroup framed={false} title={t("console.profile.emails")}>
      {EMAIL_CHOICES.map((choice) => (
        <SettingsRow
          key={choice.key}
          inline
          label={t(choice.label)}
          htmlFor={`console-email-${choice.key}`}
        >
          {(control) => (
            <Switch
              {...control}
              checked={operator.notifications[choice.key]}
              disabled={saving !== null}
              onCheckedChange={(on) => void choose(choice.key, on)}
            />
          )}
        </SettingsRow>
      ))}
    </SettingsGroup>
  )
}
