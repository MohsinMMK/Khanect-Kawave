import { useQuery, type UseQueryResult } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useId, useRef, useState, type FormEvent } from "react"
import { toast } from "sonner"

import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert } from "@/components/query-state"
import {
  SettingsFieldPair,
  SettingsGroup,
  SettingsList,
  SettingsListItem,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import { Alert, AlertDescription } from "@/components/ui/alert"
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
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/lib/auth"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  DISPLAY_NAME_MAX_CHARS,
  displayNameProblem,
  joinDisplayName,
  splitDisplayName,
  fetchActiveAdminCount,
  fetchMyBusinesses,
  leaveCurrentShop,
  profileQueryKeys,
  updateDisplayName,
  type LeaveShopCommand,
  type MyBusiness,
  type MyBusinessList,
} from "@/lib/profile-api"
import type { AuthUser } from "@/lib/types"

import { SectionHeader } from "./settings-chrome"
import { confirmsWithGoogle, stepUpFailure, stepUpProof } from "./step-up"
import { GoogleStepUpNote } from "./google-step-up-note"
import { useReportSettingsDirty } from "./settings-dirty"
import { errorMessage } from "./settings-model"
import { ProfilePhotoRow } from "./profile-photo"
import { ProfilePreferences } from "./profile-preferences"
import { ROLE_LABELS, businessRoleToRole } from "./team-access"

function nameProblemText(value: string, t: Translate): string | undefined {
  switch (displayNameProblem(value)) {
    case "required":
      return t("settings.profile.nameRequired")
    case "tooLong":
      return t("settings.profile.nameTooLong", { max: DISPLAY_NAME_MAX_CHARS })
    case "notAllowed":
      return t("settings.profile.nameNotAllowed")
    default:
      return undefined
  }
}

/** Settings › Profile: the signed-in person's own details (every role). */
export function ProfileSection() {
  const t = useT()
  const { user } = useAuth()
  const managed = user?.identity?.kind === "managed"
  const shopName =
    user?.current_business?.display_name || t("settings.profile.unnamedShop")
  const businesses = useQuery({
    queryKey: profileQueryKeys.businesses(),
    queryFn: ({ signal }) => fetchMyBusinesses(signal),
    enabled: managed,
    retry: false,
  })
  const nameDraft = useDisplayNameDraft(user)
  if (!user) return null

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SectionHeader section="profile" title={t("settings.section.profile")} />

      <SettingsGroup title={t("settings.profile.you")} hideTitle>
        <ProfilePhotoRow
          userId={user.id}
          name={
            (managed ? nameDraft.name : "") ||
            user.identity?.email ||
            user.username
          }
        />
        {managed ? (
          <ProfileNameRows draft={nameDraft} />
        ) : (
          <SettingsRow
            label={t("settings.profile.username")}
            htmlFor="profile-username"
          >
            {(control) => (
              <Input {...control} readOnly dir="ltr" value={user.username} />
            )}
          </SettingsRow>
        )}
        {managed && user.identity?.email ? (
          <SettingsRow
            label={t("settings.profile.email")}
            htmlFor="profile-email"
          >
            {(control) => (
              <InputGroup>
                <InputGroupInput
                  {...control}
                  readOnly
                  dir="ltr"
                  value={user.identity?.email ?? ""}
                />
                <InputGroupAddon align="inline-end">
                  <Badge
                    variant={
                      user.identity?.email_verified ? "secondary" : "outline"
                    }
                  >
                    {user.identity?.email_verified
                      ? t("settings.profile.verified")
                      : t("settings.profile.notVerified")}
                  </Badge>
                </InputGroupAddon>
              </InputGroup>
            )}
          </SettingsRow>
        ) : null}
      </SettingsGroup>

      <ProfilePreferences />

      {managed ? (
        <ProfileShops user={user} shopName={shopName} businesses={businesses} />
      ) : null}

      {managed ? (
        <SettingsSaveBar
          count={nameDraft.dirty ? 1 : 0}
          pending={nameDraft.pending}
          onSave={() => void nameDraft.save()}
          onDiscard={nameDraft.discard}
          saveDisabled={Boolean(nameDraft.problem)}
          error={nameDraft.barError}
        />
      ) : null}
    </div>
  )
}

/**
 * The managed person's display name draft: saved with the page save bar,
 * then the session is read again so the account menu shows the new name.
 */
function useDisplayNameDraft(user: AuthUser | null) {
  const t = useT()
  const auth = useAuth()
  const sessionName = user?.identity?.display_name ?? ""
  const [seenName, setSeenName] = useState(sessionName)
  const [baseline, setBaseline] = useState(sessionName)
  const [parts, setParts] = useState(() => splitDisplayName(sessionName))
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const name = joinDisplayName(parts.first, parts.last)
  // A newer session name (another tab, a refresh) replaces an untouched draft.
  if (sessionName !== seenName) {
    setSeenName(sessionName)
    if (name === baseline) {
      setBaseline(sessionName)
      setParts(splitDisplayName(sessionName))
    }
  }
  const dirty = name !== baseline
  const problem = dirty ? nameProblemText(name, t) : undefined
  const fieldError =
    failure instanceof ApiRequestError
      ? failure.fieldErrors.display_name
      : undefined
  useReportSettingsDirty("profile", dirty)

  async function save() {
    if (pending || !dirty || problem) return
    setPending(true)
    setFailure(null)
    try {
      const updated = await updateDisplayName(name)
      const canonical = updated?.identity?.display_name ?? name.trim()
      // seenName stays on the session's name, so the old name still in the
      // session until the refresh below cannot replace the saved draft.
      setBaseline(canonical)
      setParts(splitDisplayName(canonical))
      toast.success(t("settings.profile.nameSaved"))
      await auth.refreshSession().catch(() => null)
    } catch (error) {
      setFailure(error)
    } finally {
      setPending(false)
    }
  }

  return {
    name,
    first: parts.first,
    last: parts.last,
    change: (part: "first" | "last", value: string) => {
      setParts((current) => ({ ...current, [part]: value }))
      setFailure(null)
    },
    discard: () => {
      setParts(splitDisplayName(baseline))
      setFailure(null)
    },
    save,
    dirty,
    pending,
    rowError: problem ?? fieldError,
    problem,
    barError:
      failure && !fieldError
        ? t("settings.profile.nameNotSaved", { reason: errorMessage(failure) })
        : undefined,
  }
}

type DisplayNameDraft = ReturnType<typeof useDisplayNameDraft>

/** First and last name side by side; saved together as one display name. */
function ProfileNameRows({ draft }: { draft: DisplayNameDraft }) {
  const t = useT()
  const fields = [
    {
      part: "first",
      id: "profile-first-name",
      label: t("settings.profile.firstName"),
      autoComplete: "given-name",
      error: draft.rowError,
    },
    {
      part: "last",
      id: "profile-last-name",
      label: t("settings.profile.lastName"),
      autoComplete: "family-name",
      error: undefined,
    },
  ] as const
  return (
    <SettingsFieldPair>
      {fields.map((field) => (
        <SettingsRow
          key={field.part}
          label={field.label}
          htmlFor={field.id}
          error={field.error}
        >
          {(control) => (
            <Input
              {...control}
              value={draft[field.part]}
              autoComplete={field.autoComplete}
              disabled={draft.pending}
              onChange={(event) => draft.change(field.part, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void draft.save()
                }
              }}
            />
          )}
        </SettingsRow>
      ))}
    </SettingsFieldPair>
  )
}

/**
 * The shops a managed person belongs to, with Switch through the same
 * session switch as the sidebar shop switcher, and Leave this shop.
 */
function ProfileShops({
  user,
  shopName,
  businesses,
}: {
  user: AuthUser
  shopName: string
  businesses: UseQueryResult<MyBusinessList, Error>
}) {
  const t = useT()
  const auth = useAuth()
  const [target, setTarget] = useState<MyBusiness | null>(null)
  const [switching, setSwitching] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const lock = useRef(false)
  const currentId = user.current_business?.business_id
  const label = (business: MyBusiness) =>
    business.display_name || t("settings.profile.unnamedShop")

  async function confirmSwitch() {
    if (!target || lock.current) return
    lock.current = true
    setSwitching(true)
    try {
      await auth.switchBusiness(target.business_id)
    } catch {
      /* AuthProvider keeps the switch error; it is shown below the list. */
    } finally {
      lock.current = false
      setSwitching(false)
      setTarget(null)
    }
  }

  return (
    <SettingsGroup title={t("settings.profile.shops")}>
      {businesses.isPending ? (
        <div
          role="status"
          aria-label={t("settings.profile.shopsLoading")}
          className="flex flex-col gap-2"
        >
          <Skeleton className="h-5 w-1/2" />
        </div>
      ) : businesses.isError ? (
        <div>
          <ErrorAlert
            error={businesses.error}
            title={t("settings.profile.shopsUnavailable")}
            onRetry={() => void businesses.refetch()}
            isRetrying={businesses.isFetching}
            retryLabel={t("settings.profile.retry")}
          />
        </div>
      ) : (
        <SettingsList aria-label={t("settings.profile.shops")}>
          {businesses.data.businesses.map((business) => (
            <SettingsListItem
              key={business.business_id}
              title={<span dir="auto">{label(business)}</span>}
              description={t(ROLE_LABELS[businessRoleToRole(business.role)])}
              actions={
                business.business_id === currentId ? (
                  <Badge variant="secondary">
                    {t("settings.profile.currentShop")}
                  </Badge>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={switching}
                    aria-label={t("settings.profile.switchNamed", {
                      shop: label(business),
                    })}
                    onClick={() => setTarget(business)}
                  >
                    {t("settings.profile.switch")}
                  </Button>
                )
              }
            />
          ))}
        </SettingsList>
      )}
      {auth.switchError ? (
        <div>
          <ErrorAlert
            error={auth.switchError}
            title={t("settings.profile.switchFailed")}
            recovery={t("settings.profile.switchFailedHelp")}
          />
        </div>
      ) : null}
      <SettingsRow
        label={t("settings.profile.leave")}
        note={t("settings.profile.leaveHelp", { shop: shopName })}
      >
        <div>
          <Button
            type="button"
            variant="destructive"
            onClick={() => setLeaveOpen(true)}
          >
            {t("settings.profile.leave")}
          </Button>
        </div>
      </SettingsRow>

      <AlertDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !switching) setTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {target
                ? t("settings.profile.switchTitle", { shop: label(target) })
                : null}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.profile.switchDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={switching}>
              {t("settings.profile.switchCancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={switching}
              aria-busy={switching || undefined}
              onClick={() => void confirmSwitch()}
            >
              {switching ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                  {t("settings.profile.switching")}
                </>
              ) : target ? (
                t("settings.profile.switchConfirm", { shop: label(target) })
              ) : null}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <LeaveShopDialog
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        user={user}
        shopName={shopName}
      />
    </SettingsGroup>
  )
}

/** A leave result the server confirmed: this person's membership, revoked. */
function confirmedLeave(
  value: unknown,
  user: AuthUser,
  command: LeaveShopCommand
): boolean {
  if (!value || typeof value !== "object") return false
  const result = value as Record<string, unknown>
  return (
    result.status === "revoked" &&
    result.membership_version === command.expected_membership_version + 1 &&
    (user.business_context?.identity_id == null ||
      result.identity_id === user.business_context.identity_id)
  )
}

/**
 * Leave this shop behind a password check. Owners who manage the team see
 * up front when they are its only owner; the server refuses that case too.
 * An uncertain answer keeps the same request for an identical retry.
 */
function LeaveShopDialog({
  open,
  onOpenChange,
  user,
  shopName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: AuthUser
  shopName: string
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
  const command = useRef<LeaveShopCommand | null>(null)
  const lock = useRef(false)
  const managesTeam = Boolean(user.capabilities?.includes("member_manage"))
  const admins = useQuery({
    queryKey: profileQueryKeys.team(),
    queryFn: ({ signal }) => fetchActiveAdminCount(signal),
    enabled: open && managesTeam,
    retry: false,
    staleTime: 0,
  })
  const lastOwner =
    managesTeam && user.role === "owner" && admins.data !== undefined
      ? admins.data <= 1
      : false
  const membershipVersion = user.business_context?.membership_version ?? null
  const withGoogle = confirmsWithGoogle(user)
  const passwordError =
    attempted && !withGoogle && !password
      ? t("settings.profile.leavePasswordRequired")
      : undefined

  function close() {
    if (pending) return
    setPassword("")
    setVisible(false)
    setAttempted(false)
    setFailure(null)
    command.current = null
    onOpenChange(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current || lastOwner || membershipVersion === null) return
    setAttempted(true)
    if (!withGoogle && !password) return
    lock.current = true
    setPending(true)
    setFailure(null)
    const attempt = (command.current ??= {
      expected_membership_version: membershipVersion,
      idempotency_key: newIdempotencyKey("leave"),
    })
    try {
      // Opens the Google window inside this submit when there is no password.
      const proof = await stepUpProof(withGoogle, password)
      const result = await leaveCurrentShop(attempt, proof)
      if (!confirmedLeave(result, user, attempt))
        throw new Error(t("settings.profile.leaveUnconfirmed"))
      command.current = null
      toast.success(t("settings.profile.left", { shop: shopName }))
      onOpenChange(false)
      await auth.refreshSession().catch(() => null)
      await navigate({ to: "/" })
    } catch (error) {
      // A definite refusal frees the request; anything else keeps it so the
      // retry is the identical command.
      if (isDefiniteRejection(error, { 409: ["last_active_admin"] }))
        command.current = null
      setFailure(stepUpFailure(error, withGoogle, t))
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
              {t("settings.profile.leaveTitle", { shop: shopName })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.profile.leaveDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {lastOwner ? (
            <Alert>
              <AlertDescription>
                {t("settings.profile.leaveLastOwner")}
              </AlertDescription>
            </Alert>
          ) : withGoogle ? (
            <GoogleStepUpNote />
          ) : (
            <Field data-invalid={Boolean(passwordError)}>
              <FieldLabel htmlFor={`${id}-password`}>
                {t("settings.profile.leavePassword")}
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
          )}
          {failure ? (
            <ErrorAlert
              error={failure}
              title={t("settings.profile.leaveNotDone")}
            />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>
              {t("settings.profile.leaveCancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              type="submit"
              variant="destructive"
              disabled={pending || lastOwner || membershipVersion === null}
              aria-busy={pending || undefined}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                  {t("settings.profile.leaving")}
                </>
              ) : (
                t("settings.profile.leaveConfirm")
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}
