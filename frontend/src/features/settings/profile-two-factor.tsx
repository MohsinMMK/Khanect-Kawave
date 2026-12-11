import {
  Fragment,
  useId,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import { Copy01Icon, Download01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import QRCode from "react-qr-code"
import { toast } from "@/lib/toast"

import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert } from "@/components/query-state"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  OTPField,
  OTPFieldInput,
  OTPFieldSeparator,
} from "@/components/ui/otp-field"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  accountQueryKeys,
  beginTwoFactorSetup,
  disableTwoFactor,
  enableTwoFactor,
  fetchTwoFactorStatus,
  regenerateRecoveryCodes,
  TWO_FACTOR_CODE_MAX_CHARS,
  type TwoFactorSetup,
} from "@/lib/account-api"
import { ApiRequestError } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"

import { codeProblem } from "./two-factor-code"

/** An authenticator app code has six digits. */
const TWO_FACTOR_DIGITS = 6

type CodeDialog = "setup" | "disable" | "regenerate" | null

/**
 * Settings › Security › Two-factor sign-in. Turning the switch on opens
 * setup (scan the QR code or type the key, confirm one code, keep the
 * recovery codes); turning it off, and replacing recovery codes, each ask
 * for a current code first. Signing in with Google does not ask for a code.
 */
export function ProfileTwoFactor() {
  const t = useT()
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: accountQueryKeys.twoFactor(),
    queryFn: ({ signal }) => fetchTwoFactorStatus(signal),
    retry: false,
  })
  const [dialog, setDialog] = useState<CodeDialog>(null)
  const enabled = status.data?.enabled ?? false

  function refresh() {
    return queryClient.invalidateQueries({
      queryKey: accountQueryKeys.twoFactor(),
    })
  }

  function close() {
    setDialog(null)
    void refresh()
  }

  return (
    <SettingsGroup
      title={t("settings.twoFactor.title")}
      description={t("settings.twoFactor.help")}
    >
      {status.isPending ? (
        <Skeleton
          className="h-10 w-full"
          aria-label={t("settings.twoFactor.loading")}
        />
      ) : status.isError ? (
        <ErrorAlert
          title={t("settings.twoFactor.unavailable")}
          error={status.error}
          onRetry={() => void status.refetch()}
        />
      ) : (
        <>
          <SettingsRow
            inline
            label={t("settings.twoFactor.switch")}
            description={
              enabled
                ? t("settings.twoFactor.onShort")
                : t("settings.twoFactor.offHelp")
            }
          >
            {(control) => (
              <Switch
                {...control}
                checked={enabled}
                onCheckedChange={(next) =>
                  setDialog(next ? "setup" : "disable")
                }
              />
            )}
          </SettingsRow>
          {enabled ? (
            <SettingsRow
              inline
              label={t("settings.twoFactor.recoveryCodes")}
              description={t("settings.twoFactor.onHelp", {
                count: status.data.recovery_codes_left,
              })}
            >
              {(control) => (
                <Button
                  {...control}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDialog("regenerate")}
                >
                  {t("settings.twoFactor.newCodes")}
                </Button>
              )}
            </SettingsRow>
          ) : null}
        </>
      )}

      {/* Each success refreshes the switch under the dialog at once. */}
      <LockableDialog open={dialog === "setup"} onClose={close}>
        {(step) => <SetupSteps {...step} onChanged={() => void refresh()} />}
      </LockableDialog>
      <LockableDialog
        open={dialog === "disable" || dialog === "regenerate"}
        onClose={close}
      >
        {(step) => (
          <CodeSteps
            {...step}
            mode={dialog === "regenerate" ? "regenerate" : "disable"}
            onChanged={() => void refresh()}
          />
        )}
      </LockableDialog>
    </SettingsGroup>
  )
}

/**
 * The code field shared by every step. A six-digit code is coss's `OTPField`,
 * one box per digit with paste across the boxes; where a recovery code is also
 * accepted (its length and characters vary) it stays one text field.
 */
export function CodeField({
  id,
  value,
  onChange,
  problem,
  allowRecovery,
  disabled,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  problem: string | null
  allowRecovery: boolean
  disabled: boolean
}) {
  const t = useT()
  return (
    <Field data-invalid={problem ? true : undefined}>
      <FieldLabel htmlFor={id}>
        {allowRecovery
          ? t("settings.twoFactor.codeOrRecovery")
          : t("settings.twoFactor.code")}
      </FieldLabel>
      {allowRecovery ? (
        <Input
          id={id}
          value={value}
          dir="ltr"
          autoComplete="one-time-code"
          inputMode="text"
          maxLength={TWO_FACTOR_CODE_MAX_CHARS}
          placeholder="123456"
          // Read-only rather than disabled so focus stays here and a wrong
          // code can be fixed without finding the field again.
          readOnly={disabled}
          aria-disabled={disabled || undefined}
          autoFocus
          aria-invalid={problem ? true : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <OTPField
          id={id}
          dir="ltr"
          length={TWO_FACTOR_DIGITS}
          value={value}
          // Read-only rather than disabled, as above.
          readOnly={disabled}
          onValueChange={onChange}
        >
          {Array.from({ length: TWO_FACTOR_DIGITS }, (_, index) => (
            <Fragment key={index}>
              {index === TWO_FACTOR_DIGITS / 2 ? <OTPFieldSeparator /> : null}
              <OTPFieldInput
                autoFocus={index === 0}
                aria-invalid={problem ? true : undefined}
                aria-label={
                  index === 0
                    ? undefined
                    : t("settings.twoFactor.digit", {
                        number: index + 1,
                        count: TWO_FACTOR_DIGITS,
                      })
                }
              />
            </Fragment>
          ))}
        </OTPField>
      )}
      {problem ? <FieldError>{problem}</FieldError> : null}
    </Field>
  )
}

/** Recovery codes with Copy and Download, shown once after they are made. */
export function RecoveryCodeList({ codes }: { codes: readonly string[] }) {
  const t = useT()
  const text = codes.join("\n")
  return (
    <div className="flex flex-col gap-3">
      <ul
        aria-label={t("settings.twoFactor.recoveryCodes")}
        className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-muted p-4 font-mono text-sm"
        dir="ltr"
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text)
              toast.success(t("settings.twoFactor.copied"))
            } catch {
              toast.error(t("settings.twoFactor.copyFailed"))
            }
          }}
        >
          <HugeiconsIcon icon={Copy01Icon} data-icon="inline-start" />
          {t("settings.twoFactor.copy")}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([`${text}\n`], { type: "text/plain" })
            )
            const link = document.createElement("a")
            link.href = url
            link.download = "khanect-recovery-codes.txt"
            link.click()
            URL.revokeObjectURL(url)
          }}
        >
          <HugeiconsIcon icon={Download01Icon} data-icon="inline-start" />
          {t("settings.twoFactor.download")}
        </Button>
      </div>
    </div>
  )
}

/** The QR code for an authenticator app, and its key to type instead. */
export function AuthenticatorKey({
  otpauthUri,
  secret,
}: {
  otpauthUri: string
  secret: string
}) {
  const t = useT()
  return (
    <>
      {/* QR codes stay black on white in every theme so phones read them. */}
      <div className="mx-auto flex rounded-lg bg-white p-3">
        <QRCode
          value={otpauthUri}
          size={160}
          aria-label={t("settings.twoFactor.qrLabel")}
        />
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">
          {t("settings.twoFactor.manualKey")}
        </p>
        <code
          dir="ltr"
          className="rounded-lg bg-muted px-3 py-2 font-mono text-sm break-all"
        >
          {secret}
        </code>
      </div>
    </>
  )
}

/** What a dialog's steps get from `LockableDialog`. */
export type StepControls = {
  /** Closes the dialog, also while it is locked. */
  onDone: () => void
  /** True while a request is in flight or recovery codes are on screen. */
  onLockedChange: (locked: boolean) => void
}

/**
 * A two-factor dialog that its steps can lock. While a request is in flight
 * or the one-time recovery codes are on screen, Escape, an outside press and
 * the close button do nothing, so only Done closes it: the server has
 * already changed by then, and closing would throw the codes away.
 */
export function LockableDialog({
  open,
  onClose,
  children,
}: {
  open: boolean
  onClose: () => void
  children: (step: StepControls) => ReactNode
}) {
  const [locked, setLocked] = useState(false)
  function done() {
    setLocked(false)
    onClose()
  }
  return (
    <Dialog
      open={open}
      disablePointerDismissal={locked}
      onOpenChange={(next) => {
        if (!next && !locked) onClose()
      }}
    >
      <DialogContent showCloseButton={!locked}>
        {/* Mounted only while open, so each opening starts fresh. */}
        {open ? children({ onDone: done, onLockedChange: setLocked }) : null}
      </DialogContent>
    </Dialog>
  )
}

function SetupSteps({
  onDone,
  onLockedChange,
  onChanged,
}: StepControls & {
  /** Two-factor sign-in was turned on. */
  onChanged: () => void
}) {
  const t = useT()
  const codeId = useId()
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null)
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [code, setCode] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [codes, setCodes] = useState<string[] | null>(null)

  /** The password first; a right one answers with a new secret. */
  async function start() {
    if (!password) {
      setProblem(t("settings.profile.passwordDialog.currentRequired"))
      return
    }
    setPending(true)
    try {
      setSetup(await beginTwoFactorSetup(password))
      setPassword("")
      setProblem(null)
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) {
        setPassword("")
        setProblem(t("settings.profile.passwordDialog.wrongCurrent"))
      } else setProblem(codeProblem(error, t))
    } finally {
      setPending(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (!setup) {
      await start()
      return
    }
    if (!code.trim()) {
      setProblem(t("settings.twoFactor.codeRequired"))
      return
    }
    setPending(true)
    onLockedChange(true)
    try {
      const result = await enableTwoFactor(code)
      // Stays locked: the codes are shown once, until Done.
      setCodes(result.recovery_codes)
      setProblem(null)
      onChanged()
      toast.success(t("settings.twoFactor.enabled"))
    } catch (error) {
      setProblem(codeProblem(error, t))
      onLockedChange(false)
    } finally {
      setPending(false)
    }
  }

  if (codes) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("settings.twoFactor.saveCodesTitle")}</DialogTitle>
          <DialogDescription>
            {t("settings.twoFactor.saveCodesHelp")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <RecoveryCodeList codes={codes} />
        </DialogPanel>
        <DialogFooter>
          <Button type="button" onClick={onDone}>
            {t("settings.twoFactor.done")}
          </Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <form className="contents" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{t("settings.twoFactor.setupTitle")}</DialogTitle>
        <DialogDescription>
          {setup
            ? t("settings.twoFactor.setupHelp")
            : t("settings.twoFactor.passwordHelp")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {!setup ? (
          <Field data-invalid={problem ? true : undefined}>
            <FieldLabel htmlFor={`${codeId}-password`}>
              {t("settings.team.change.currentPassword")}
            </FieldLabel>
            <AccountPasswordInput
              id={`${codeId}-password`}
              autoComplete="current-password"
              autoFocus
              maxLength={256}
              value={password}
              disabled={pending}
              visible={visible}
              onVisibilityChange={setVisible}
              aria-invalid={problem ? true : undefined}
              onChange={(event) => setPassword(event.target.value)}
            />
            {problem ? <FieldError>{problem}</FieldError> : null}
          </Field>
        ) : (
          <div className="flex flex-col gap-4">
            <AuthenticatorKey
              otpauthUri={setup.otpauth_uri}
              secret={setup.secret}
            />
            <CodeField
              id={codeId}
              value={code}
              onChange={setCode}
              problem={problem}
              allowRecovery={false}
              disabled={pending}
            />
          </div>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onDone}
        >
          {t("settings.twoFactor.cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          {setup
            ? t("settings.twoFactor.turnOn")
            : t("settings.twoFactor.continue")}
        </Button>
      </DialogFooter>
    </form>
  )
}

function CodeSteps({
  mode,
  onDone,
  onLockedChange,
  onChanged,
}: StepControls & {
  mode: "disable" | "regenerate"
  /** Two-factor sign-in was turned off, or the recovery codes replaced. */
  onChanged: () => void
}) {
  const t = useT()
  const codeId = useId()
  const [code, setCode] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [codes, setCodes] = useState<string[] | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (!code.trim()) {
      setProblem(t("settings.twoFactor.codeRequired"))
      return
    }
    setPending(true)
    onLockedChange(true)
    try {
      if (mode === "disable") {
        await disableTwoFactor(code)
        onChanged()
        toast.success(t("settings.twoFactor.disabled"))
        onDone()
      } else {
        const result = await regenerateRecoveryCodes(code)
        // Stays locked: the new codes are shown once, until Done.
        setCodes(result.recovery_codes)
        setProblem(null)
        onChanged()
      }
    } catch (error) {
      setProblem(codeProblem(error, t))
      onLockedChange(false)
    } finally {
      setPending(false)
    }
  }

  if (codes) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("settings.twoFactor.saveCodesTitle")}</DialogTitle>
          <DialogDescription>
            {t("settings.twoFactor.newCodesSaved")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <RecoveryCodeList codes={codes} />
        </DialogPanel>
        <DialogFooter>
          <Button type="button" onClick={onDone}>
            {t("settings.twoFactor.done")}
          </Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <form className="contents" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>
          {mode === "disable"
            ? t("settings.twoFactor.disableTitle")
            : t("settings.twoFactor.newCodesTitle")}
        </DialogTitle>
        <DialogDescription>
          {mode === "disable"
            ? t("settings.twoFactor.disableHelp")
            : t("settings.twoFactor.newCodesHelp")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <CodeField
          id={codeId}
          value={code}
          onChange={setCode}
          problem={problem}
          allowRecovery
          disabled={pending}
        />
      </DialogPanel>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onDone}
        >
          {t("settings.twoFactor.cancel")}
        </Button>
        <Button
          type="submit"
          variant={mode === "disable" ? "destructive" : "default"}
          disabled={pending}
        >
          {pending ? <Spinner data-icon="inline-start" /> : null}
          {mode === "disable"
            ? t("settings.twoFactor.turnOff")
            : t("settings.twoFactor.makeCodes")}
        </Button>
      </DialogFooter>
    </form>
  )
}
