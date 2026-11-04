import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useId, useRef, useState, type FormEvent } from "react"
import { toast } from "@/lib/toast"

import { AccountPasswordInput } from "@/components/account-fields"
import { GoogleButton } from "@/components/google-sign-in"
import { ErrorAlert } from "@/components/query-state"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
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
import { Badge } from "@/components/ui/badge"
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
import { Spinner } from "@/components/ui/spinner"
import { fetchLifecycleStatus } from "@/lib/account-lifecycle"
import { useAuth } from "@/lib/auth"
import { linkGoogle, unlinkGoogle } from "@/lib/google-sign-in"
import { keys } from "@/lib/query-keys"
import { useT } from "@/lib/i18n/i18n"
import { STALE } from "@/lib/query-policy"
import { notifySessionChanged } from "@/lib/session-notice"
import type { AuthUser } from "@/lib/types"

import { stepUpFailure } from "./step-up"

/**
 * Settings › Security › Sign in with Google, shown only when Google is
 * connected or offered. Connecting needs the current password, so a
 * person without one sees only the connected state. Disconnecting needs a
 * password to remain, and signs out every session.
 */
export function ProfileGoogleGroup({ user }: { user: AuthUser }) {
  const t = useT()
  const methods = user.identity?.sign_in
  const connected = methods?.google === true
  const hasPassword = methods?.password !== false
  const status = useQuery({
    queryKey: keys.publicLifecycleStatus,
    queryFn: ({ signal }) => fetchLifecycleStatus(signal),
    enabled: !connected,
    retry: false,
    staleTime: STALE.reference,
  })
  const [connectOpen, setConnectOpen] = useState(false)
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  if (!connected && status.data?.google_sign_in !== true) return null

  return (
    <SettingsGroup title={t("settings.security.google")}>
      <SettingsRow
        label={t("settings.profile.google")}
        note={
          connected
            ? hasPassword
              ? t("settings.profile.googleConnectedHelp")
              : t("settings.profile.googleOnlyHelp")
            : undefined
        }
      >
        {connected ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {t("settings.profile.googleConnected")}
            </Badge>
            {hasPassword ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setDisconnectOpen(true)}
              >
                {t("settings.profile.googleDisconnect")}
              </Button>
            ) : null}
          </div>
        ) : (
          <div>
            <GoogleButton onClick={() => setConnectOpen(true)}>
              {t("settings.profile.googleConnect")}
            </GoogleButton>
          </div>
        )}
      </SettingsRow>
      <ConnectGoogleDialog open={connectOpen} onOpenChange={setConnectOpen} />
      <DisconnectGoogleDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
      />
    </SettingsGroup>
  )
}

/** Password first, then the Google window; the dialog waits for its answer. */
function ConnectGoogleDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const auth = useAuth()
  const id = useId().replace(/[^\w-]/g, "")
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const waiting = useRef<AbortController | null>(null)
  const passwordError =
    attempted && !password
      ? t("settings.profile.passwordDialog.currentRequired")
      : undefined

  function close() {
    waiting.current?.abort()
    waiting.current = null
    setPassword("")
    setVisible(false)
    setAttempted(false)
    setFailure(null)
    onOpenChange(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (waiting.current) return
    setAttempted(true)
    if (!password) return
    const controller = new AbortController()
    waiting.current = controller
    setPending(true)
    setFailure(null)
    try {
      // Opens the Google window inside this submit, before any await.
      await linkGoogle(password, controller.signal)
      if (controller.signal.aborted) return
      toast.success(t("settings.profile.googleConnectedToast"))
      await auth.refreshSession().catch(() => null)
      close()
    } catch (error) {
      if (!controller.signal.aborted) setFailure(stepUpFailure(error, false, t))
    } finally {
      if (waiting.current === controller) waiting.current = null
      setPending(false)
      setPassword("")
      setVisible(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) close()
      }}
    >
      <DialogContent>
        <form
          noValidate
          onSubmit={(event) => void submit(event)}
          className="contents"
        >
          <DialogHeader>
            <DialogTitle>{t("settings.profile.googleConnect")}</DialogTitle>
            <DialogDescription>
              {t("settings.profile.googleConnectDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-4">
              <Field data-invalid={Boolean(passwordError)}>
                <FieldLabel htmlFor={`${id}-password`}>
                  {t("settings.profile.passwordDialog.current")}
                </FieldLabel>
                <AccountPasswordInput
                  id={`${id}-password`}
                  autoComplete="current-password"
                  value={password}
                  disabled={pending}
                  visible={visible}
                  onVisibilityChange={setVisible}
                  aria-invalid={Boolean(passwordError) || undefined}
                  aria-describedby={
                    passwordError ? `${id}-password-error` : undefined
                  }
                  onChange={(event) => setPassword(event.target.value)}
                />
                <FieldError id={`${id}-password-error`}>
                  {passwordError}
                </FieldError>
              </Field>
              {failure ? (
                <ErrorAlert
                  error={failure}
                  title={t("settings.profile.googleNotConnected")}
                />
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {t("settings.profile.googleCancel")}
            </Button>
            {pending ? (
              <Button type="submit" disabled aria-busy>
                <Spinner data-icon="inline-start" aria-hidden="true" />
                {t("settings.profile.googleWaiting")}
              </Button>
            ) : (
              <GoogleButton type="submit">
                {t("settings.profile.googleConnectSubmit")}
              </GoogleButton>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Disconnect behind the password; every session ends, this one too. */
function DisconnectGoogleDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
  const id = useId().replace(/[^\w-]/g, "")
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)
  const passwordError =
    attempted && !password
      ? t("settings.profile.passwordDialog.currentRequired")
      : undefined

  function close() {
    if (pending) return
    setPassword("")
    setVisible(false)
    setAttempted(false)
    setFailure(null)
    onOpenChange(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setAttempted(true)
    if (!password) return
    lock.current = true
    setPending(true)
    setFailure(null)
    try {
      const result = await unlinkGoogle(password)
      if (result?.signed_out !== true)
        throw new Error(t("settings.profile.passwordDialog.unconfirmed"))
      onOpenChange(false)
      toast.success(t("settings.profile.googleDisconnectedToast"))
      notifySessionChanged()
      await auth.refreshSession().catch(() => null)
      await navigate({ to: "/login" })
    } catch (error) {
      setFailure(stepUpFailure(error, false, t))
    } finally {
      lock.current = false
      setPending(false)
      setPassword("")
      setVisible(false)
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (!value) close()
      }}
    >
      <AlertDialogContent>
        <form
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings.profile.googleDisconnectTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.profile.googleDisconnectDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field data-invalid={Boolean(passwordError)}>
            <FieldLabel htmlFor={`${id}-password`}>
              {t("settings.profile.passwordDialog.current")}
            </FieldLabel>
            <AccountPasswordInput
              id={`${id}-password`}
              autoComplete="current-password"
              value={password}
              disabled={pending}
              visible={visible}
              onVisibilityChange={setVisible}
              aria-invalid={Boolean(passwordError) || undefined}
              aria-describedby={
                passwordError ? `${id}-password-error` : undefined
              }
              onChange={(event) => setPassword(event.target.value)}
            />
            <FieldError id={`${id}-password-error`}>{passwordError}</FieldError>
          </Field>
          {failure ? (
            <ErrorAlert
              error={failure}
              title={t("settings.profile.googleNotDisconnected")}
            />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>
              {t("settings.profile.googleCancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              type="submit"
              variant="destructive"
              disabled={pending}
              aria-busy={pending || undefined}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                  {t("settings.profile.googleDisconnecting")}
                </>
              ) : (
                t("settings.profile.googleDisconnect")
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}
