import {
  Login03Icon,
  Logout03Icon,
  LockPasswordIcon,
  AlertCircleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react"
import { toast } from "@/lib/toast"

import { ErrorAlert } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
  SettingsRow,
} from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { ProfilePasswordForm } from "@/features/settings/profile-password-form"
import {
  SessionsGroup,
  type SessionSource,
} from "@/features/settings/profile-sessions"
import {
  AuthenticatorKey,
  CodeField,
  LockableDialog,
  RecoveryCodeList,
  type StepControls,
} from "@/features/settings/profile-two-factor"
import { codeProblem } from "@/features/settings/two-factor-code"
import { describeDevice } from "@/lib/device-label"
import { useT } from "@/lib/i18n/i18n"

import {
  changeConsolePassword,
  confirmConsoleAuthenticator,
  consoleGone,
  consoleKeys,
  consoleSignedOut,
  fetchConsoleSecurity,
  needsStepUp,
  replaceConsoleRecoveryCodes,
  signOutConsoleSession,
  signOutOtherConsoleSessions,
  startConsoleAuthenticator,
  stepUpConsole,
  type ConsoleNewAuthenticator,
  type ConsoleOperator,
  type ConsoleSecurity,
  type ConsoleSignInEvent,
} from "./console-api"
import {
  formatConsoleDate,
  formatConsoleDateTime,
  useConsoleWords,
} from "./console-format"
import { useConsoleEnded } from "./console-session"

const CONSOLE_SESSIONS: SessionSource<ConsoleSecurity> = {
  queryKey: consoleKeys.security,
  load: fetchConsoleSecurity,
  // The Console records the browser string as the device name.
  sessions: (data) =>
    data.sessions.map((session) => ({
      ...session,
      business_id: "console",
      user_agent: session.device_name,
    })),
  signOutOne: signOutConsoleSession,
  signOutOthers: signOutOtherConsoleSessions,
}

const HISTORY_ICONS: Record<ConsoleSignInEvent["action"], typeof Login03Icon> =
  {
    sign_in: Login03Icon,
    "sign_in.failed": AlertCircleIcon,
    sign_out: Logout03Icon,
  }

/** A request that failed because the session ended rereads the operator. */
function useEndedOn() {
  const ended = useConsoleEnded()
  return useCallback(
    (error: unknown): boolean => {
      if (!consoleGone(error) && !consoleSignedOut(error)) return false
      ended()
      return true
    },
    [ended]
  )
}

/**
 * Console › Security: the password (changed in place), the authenticator
 * app and recovery codes, the signed-in devices, and recent sign-ins. A
 * new password or authenticator ends every session, so the page then goes
 * to sign-in.
 */
export function ConsoleSecurityPage({
  operator,
}: {
  operator: ConsoleOperator
}) {
  const t = useT()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const security = useQuery({
    queryKey: consoleKeys.security,
    queryFn: ({ signal }) => fetchConsoleSecurity(signal),
    retry: false,
  })
  const endedOn = useEndedOn()
  useEffect(() => {
    if (security.isError) endedOn(security.error)
  }, [endedOn, security.error, security.isError])

  async function signedOutEverywhere(notice: string) {
    toast.success(notice)
    queryClient.removeQueries({ queryKey: consoleKeys.me })
    await navigate({ to: "/console/sign-in", replace: true })
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.security.title")}
        titleIcon={LockPasswordIcon}
      />

      <SettingsGroup framed={false} title={t("settings.profile.password")}>
        <ProfilePasswordForm
          change={async (current, next) => {
            try {
              await changeConsolePassword(current, next)
            } catch (error) {
              if (endedOn(error)) return
              throw error
            }
            await signedOutEverywhere(t("settings.profile.passwordChanged"))
          }}
        />
      </SettingsGroup>

      {security.isPending ? (
        <Skeleton
          className="h-24 w-full"
          aria-label={t("console.security.loading")}
        />
      ) : security.isError ? (
        <ErrorAlert
          title={t("console.security.loadFailed")}
          error={security.error}
          onRetry={() => void security.refetch()}
        />
      ) : (
        <>
          <AuthenticatorGroup
            security={security.data}
            zone={operator.time_zone}
            onReplaced={() =>
              void signedOutEverywhere(t("console.security.appReplaced"))
            }
          />
          <SessionsGroup
            source={CONSOLE_SESSIONS}
            description={t("console.security.sessionsHelp")}
          />
          <SignInHistory
            history={security.data.history}
            zone={operator.time_zone}
          />
        </>
      )}
    </div>
  )
}

type AuthenticatorDialog = "replace" | "codes" | null

function AuthenticatorGroup({
  security,
  zone,
  onReplaced,
}: {
  security: ConsoleSecurity
  zone: string
  onReplaced: () => void
}) {
  const t = useT()
  const { language } = useConsoleWords()
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<AuthenticatorDialog>(null)
  const { enabled_at, recovery_codes_left } = security.authenticator

  function close() {
    setDialog(null)
    void queryClient.invalidateQueries({ queryKey: consoleKeys.security })
  }

  return (
    <SettingsGroup framed={false} title={t("console.security.authenticator")}>
      <SettingsRow
        label={t("console.security.app")}
        description={
          enabled_at
            ? t("console.security.appAdded", {
                date: formatConsoleDate(enabled_at, language, zone),
                count: recovery_codes_left,
              })
            : undefined
        }
      >
        {() => (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialog("codes")}
            >
              {t("settings.twoFactor.newCodes")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialog("replace")}
            >
              {t("console.security.replaceApp")}
            </Button>
          </div>
        )}
      </SettingsRow>

      <LockableDialog open={dialog === "codes"} onClose={close}>
        {(step) => <NewCodesSteps {...step} />}
      </LockableDialog>
      <LockableDialog open={dialog === "replace"} onClose={close}>
        {(step) => <ReplaceAppSteps {...step} onReplaced={onReplaced} />}
      </LockableDialog>
    </SettingsGroup>
  )
}

/**
 * Starts a protected action as the dialog opens. When the last code is more
 * than 10 minutes old the server asks for a fresh one first; after it the
 * action runs again.
 */
function useProtectedStart<Result>(
  start: () => Promise<Result>,
  onEnded: () => void
) {
  const [state, setState] = useState<
    | { kind: "starting" }
    | { kind: "code" }
    | { kind: "ready"; result: Result }
    | { kind: "failed"; error: unknown }
  >({ kind: "starting" })
  const endedOn = useEndedOn()
  const begun = useRef(false)

  async function run() {
    setState({ kind: "starting" })
    try {
      setState({ kind: "ready", result: await start() })
    } catch (error) {
      if (needsStepUp(error)) setState({ kind: "code" })
      else if (endedOn(error)) onEnded()
      else setState({ kind: "failed", error })
    }
  }

  useEffect(() => {
    if (begun.current) return
    begun.current = true
    void run()
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs once as the dialog opens
  }, [])

  return { state, retry: run }
}

/** The fresh-code form shown before a protected action. */
function StepUpForm({
  onConfirmed,
  onCancel,
  onEnded,
}: {
  onConfirmed: () => void
  onCancel: () => void
  onEnded: () => void
}) {
  const t = useT()
  const id = useId().replace(/[^\w-]/g, "")
  const endedOn = useEndedOn()
  const [code, setCode] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (!code.trim()) {
      setProblem(t("settings.twoFactor.codeRequired"))
      return
    }
    setPending(true)
    try {
      await stepUpConsole(code.trim())
      onConfirmed()
    } catch (error) {
      if (endedOn(error)) onEnded()
      else setProblem(codeProblem(error, t))
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      className="contents"
      onSubmit={(event) => void submit(event)}
    >
      <DialogHeader>
        <DialogTitle>{t("console.stepUp.title")}</DialogTitle>
        <DialogDescription>{t("console.stepUp.help")}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <CodeField
          id={`${id}-code`}
          value={code}
          onChange={(value) => {
            setCode(value)
            setProblem(null)
          }}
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
          onClick={onCancel}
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
          {t("console.stepUp.confirm")}
        </Button>
      </DialogFooter>
    </form>
  )
}

function Starting() {
  const t = useT()
  return (
    <DialogPanel>
      <div role="status" className="flex justify-center py-6">
        <Spinner aria-label={t("settings.twoFactor.loading")} />
      </div>
    </DialogPanel>
  )
}

function NewCodesSteps({ onDone, onLockedChange }: StepControls) {
  const t = useT()
  const { state, retry } = useProtectedStart(
    replaceConsoleRecoveryCodes,
    onDone
  )
  const codes = state.kind === "ready" ? state.result.recovery_codes : null
  // The old codes stopped working: only Done closes until these are kept.
  useEffect(() => onLockedChange(codes !== null), [codes, onLockedChange])

  if (state.kind === "starting") return <Starting />
  if (state.kind === "code")
    return (
      <StepUpForm
        onConfirmed={() => void retry()}
        onCancel={onDone}
        onEnded={onDone}
      />
    )
  if (state.kind === "failed")
    return (
      <DialogPanel>
        <ErrorAlert
          title={t("settings.twoFactor.failed")}
          error={state.error}
          onRetry={() => void retry()}
        />
      </DialogPanel>
    )
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("settings.twoFactor.saveCodesTitle")}</DialogTitle>
        <DialogDescription>
          {t("settings.twoFactor.saveCodesHelp")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <RecoveryCodeList codes={state.result.recovery_codes} />
      </DialogPanel>
      <DialogFooter>
        <Button type="button" onClick={onDone}>
          {t("settings.twoFactor.done")}
        </Button>
      </DialogFooter>
    </>
  )
}

function ReplaceAppSteps({
  onDone,
  onLockedChange,
  onReplaced,
}: StepControls & { onReplaced: () => void }) {
  const t = useT()
  const { state, retry } = useProtectedStart<ConsoleNewAuthenticator>(
    startConsoleAuthenticator,
    onDone
  )

  if (state.kind === "starting") return <Starting />
  if (state.kind === "code")
    return (
      <StepUpForm
        onConfirmed={() => void retry()}
        onCancel={onDone}
        onEnded={onDone}
      />
    )
  if (state.kind === "failed")
    return (
      <DialogPanel>
        <ErrorAlert
          title={t("settings.twoFactor.failed")}
          error={state.error}
          onRetry={() => void retry()}
        />
      </DialogPanel>
    )
  return (
    <ConfirmNewApp
      authenticator={state.result}
      onCancel={onDone}
      onLockedChange={onLockedChange}
      onReplaced={() => {
        onDone()
        onReplaced()
      }}
    />
  )
}

function ConfirmNewApp({
  authenticator,
  onCancel,
  onLockedChange,
  onReplaced,
}: {
  authenticator: ConsoleNewAuthenticator
  onCancel: () => void
  onLockedChange: (locked: boolean) => void
  onReplaced: () => void
}) {
  const t = useT()
  const id = useId().replace(/[^\w-]/g, "")
  const [code, setCode] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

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
      await confirmConsoleAuthenticator(code.trim())
      onReplaced()
    } catch (error) {
      setProblem(codeProblem(error, t))
      onLockedChange(false)
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      className="contents"
      onSubmit={(event) => void submit(event)}
    >
      <DialogHeader>
        <DialogTitle>{t("console.security.replaceApp")}</DialogTitle>
        <DialogDescription>
          {t("console.security.replaceHelp")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <AuthenticatorKey
            otpauthUri={authenticator.otpauth_uri}
            secret={authenticator.secret}
          />
          <CodeField
            id={`${id}-code`}
            value={code}
            onChange={(value) => {
              setCode(value)
              setProblem(null)
            }}
            problem={problem}
            allowRecovery={false}
            disabled={pending}
          />
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onCancel}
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
          {t("console.security.useNewApp")}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** The last sign-ins, sign-outs and refused attempts, newest first. */
function SignInHistory({
  history,
  zone,
}: {
  history: readonly ConsoleSignInEvent[]
  zone: string
}) {
  const t = useT()
  const { language } = useConsoleWords()

  function device(event: ConsoleSignInEvent): string {
    const label = describeDevice(event.device_name)
    const name = t(`settings.security.device.${label.device}`)
    return label.browser ? `${name} · ${label.browser}` : name
  }

  return (
    <SettingsGroup framed={false} title={t("console.security.history")}>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("console.security.historyNone")}
        </p>
      ) : (
        <SettingsList aria-label={t("console.security.history")}>
          {history.map((event) => (
            <SettingsListItem
              key={`${event.occurred_at}-${event.action}`}
              media={
                <SettingsListIcon
                  className={
                    event.action === "sign_in.failed"
                      ? "text-destructive"
                      : undefined
                  }
                >
                  <HugeiconsIcon icon={HISTORY_ICONS[event.action]} />
                </SettingsListIcon>
              }
              title={t(`console.security.event.${event.action}`)}
              description={[
                formatConsoleDateTime(event.occurred_at, language, zone),
                device(event),
                event.client_ip,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
        </SettingsList>
      )}
    </SettingsGroup>
  )
}
