import {
  CancelCircleIcon,
  CheckmarkCircle02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, type UseQueryResult } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { useId, useRef, useState, type FormEvent } from "react"
import { toast } from "sonner"

import { AccountPasswordInput } from "@/components/account-fields"
import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert } from "@/components/query-state"
import {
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { SectionTitle } from "@/components/workspace-heading"
import { useAuth } from "@/lib/auth"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  PERMISSION_GROUP_LABELS,
  PERMISSION_GROUPS,
  PERMISSIONS,
  can,
} from "@/lib/permissions"
import {
  DISPLAY_NAME_MAX_CHARS,
  displayNameProblem,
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

import { ProfileGoogleRow } from "./profile-google"
import { ProfilePasswordDialog } from "./profile-password-dialog"
import { ProfileSessions } from "./profile-sessions"
import { SectionHeader } from "./settings-chrome"
import { confirmsWithGoogle, stepUpFailure, stepUpProof } from "./step-up"
import { GoogleStepUpNote } from "./google-step-up-note"
import { useReportSettingsDirty } from "./settings-dirty"
import { errorMessage } from "./settings-model"
import { ROLE_LABELS, businessRoleToRole, personInitials } from "./team-access"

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
  const [permissionsOpen, setPermissionsOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  if (!user) return null
  const googleOnly = confirmsWithGoogle(user)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SectionHeader
        section="profile"
        title={t("settings.section.profile")}
        description={t("settings.profile.description")}
      />

      <SettingsGroup title={t("settings.profile.you")}>
        {managed ? (
          <ProfileNameRow user={user} draft={nameDraft} />
        ) : (
          <SettingsRow
            label={t("settings.profile.username")}
            description={t("settings.profile.usernameHelp")}
          >
            <div className="flex min-w-0 items-center gap-3">
              <Avatar>
                <AvatarFallback>{personInitials(user.username)}</AvatarFallback>
              </Avatar>
              <span className="min-w-0 truncate text-sm" dir="auto">
                {user.username}
              </span>
            </div>
          </SettingsRow>
        )}
        {managed && user.identity?.email ? (
          <SettingsRow
            label={t("settings.profile.email")}
            description={t("settings.profile.emailHelp")}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="min-w-0 truncate text-sm" dir="ltr">
                {user.identity.email}
              </span>
              <Badge
                variant={user.identity.email_verified ? "secondary" : "outline"}
              >
                {user.identity.email_verified
                  ? t("settings.profile.verified")
                  : t("settings.profile.notVerified")}
              </Badge>
            </div>
          </SettingsRow>
        ) : null}
        <SettingsRow
          label={t("settings.profile.role")}
          description={
            managed
              ? t("settings.profile.roleHelp", { shop: shopName })
              : t("settings.profile.roleHelpLegacy")
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{t(ROLE_LABELS[user.role])}</Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPermissionsOpen(true)}
            >
              {t("settings.profile.whatYouCanDo")}
            </Button>
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t("settings.profile.signIn")}>
        <SettingsRow
          label={t("settings.profile.password")}
          note={
            googleOnly
              ? t("settings.profile.passwordNoneHelp")
              : t("settings.profile.passwordHelp")
          }
        >
          <div>
            {googleOnly ? (
              <Button variant="outline" render={<Link to="/create-password" />}>
                {t("settings.profile.setPassword")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() => setPasswordOpen(true)}
              >
                {t("settings.profile.changePassword")}
              </Button>
            )}
          </div>
        </SettingsRow>
        {managed ? <ProfileGoogleRow user={user} /> : null}
      </SettingsGroup>

      <ProfileSessions businesses={businesses.data?.businesses} />

      {managed ? (
        <ProfileShops user={user} shopName={shopName} businesses={businesses} />
      ) : null}

      <PermissionsSheet
        open={permissionsOpen}
        onOpenChange={setPermissionsOpen}
        user={user}
        shopName={managed ? shopName : null}
      />
      <ProfilePasswordDialog
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
      />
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
  const [name, setName] = useState(sessionName)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  // A newer session name (another tab, a refresh) replaces an untouched draft.
  if (sessionName !== seenName) {
    setSeenName(sessionName)
    if (name === baseline) {
      setBaseline(sessionName)
      setName(sessionName)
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
      setName(canonical)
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
    change: (value: string) => {
      setName(value)
      setFailure(null)
    },
    discard: () => {
      setName(baseline)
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

function ProfileNameRow({
  user,
  draft,
}: {
  user: AuthUser
  draft: DisplayNameDraft
}) {
  const t = useT()
  return (
    <SettingsRow
      label={t("settings.profile.name")}
      description={t("settings.profile.nameHelp")}
      htmlFor="profile-name"
      error={draft.rowError}
    >
      {(control) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar>
            <AvatarFallback>
              {personInitials(
                draft.name || user.identity?.email || user.username
              )}
            </AvatarFallback>
          </Avatar>
          <Input
            {...control}
            value={draft.name}
            autoComplete="name"
            disabled={draft.pending}
            onChange={(event) => draft.change(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                void draft.save()
              }
            }}
          />
        </div>
      )}
    </SettingsRow>
  )
}

/** Read-only list of what this person may do, from the session's effective set. */
function PermissionsSheet({
  open,
  onOpenChange,
  user,
  shopName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: AuthUser
  shopName: string | null
}) {
  const t = useT()
  const role = t(ROLE_LABELS[user.role])
  const headingId = useId()
  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("settings.profile.whatYouCanDo")}
      description={
        shopName
          ? t("settings.profile.permissions.description", {
              role,
              shop: shopName,
            })
          : t("settings.profile.permissions.descriptionLegacy", { role })
      }
      footer={
        <Button type="button" onClick={() => onOpenChange(false)}>
          {t("settings.profile.permissions.close")}
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        <p className="text-sm text-muted-foreground">
          {user.role === "owner"
            ? t("settings.profile.permissions.owner")
            : t("settings.profile.permissions.setByOwner")}
        </p>
        {PERMISSION_GROUPS.map((group) => {
          const items = PERMISSIONS.filter(
            (permission) => permission.group === group
          )
          const id = `${headingId}-${group}`
          return (
            <section key={group} aria-labelledby={id}>
              <SectionTitle id={id} level={3} size="sm">
                {t(PERMISSION_GROUP_LABELS[group])}
              </SectionTitle>
              <ul aria-labelledby={id} className="flex flex-col divide-y">
                {items.map((permission) => {
                  const allowed = can(user, permission.key)
                  return (
                    <li
                      key={permission.key}
                      data-permission={permission.key}
                      data-allowed={allowed}
                      className="flex items-start gap-3 py-3"
                    >
                      <HugeiconsIcon
                        icon={
                          allowed ? CheckmarkCircle02Icon : CancelCircleIcon
                        }
                        aria-hidden="true"
                        className={
                          allowed
                            ? "mt-0.5 size-4 shrink-0 text-primary"
                            : "mt-0.5 size-4 shrink-0 text-muted-foreground"
                        }
                      />
                      <div className="flex min-w-0 flex-col gap-1">
                        <p
                          className={
                            allowed
                              ? "text-sm font-medium"
                              : "text-sm font-medium text-muted-foreground"
                          }
                        >
                          {t(permission.label)}
                          <span className="sr-only">
                            {" · "}
                            {allowed
                              ? t("settings.profile.permissions.allowed")
                              : t("settings.profile.permissions.notAllowed")}
                          </span>
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {t(permission.description)}
                        </p>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
    </FormSheet>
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
    <SettingsGroup
      title={t("settings.profile.shops")}
      description={t("settings.profile.shopsHelp")}
    >
      {businesses.isPending ? (
        <div
          role="status"
          aria-label={t("settings.profile.shopsLoading")}
          className="flex flex-col gap-2 py-4"
        >
          <Skeleton className="h-5 w-1/2" />
        </div>
      ) : businesses.isError ? (
        <div className="py-4">
          <ErrorAlert
            error={businesses.error}
            title={t("settings.profile.shopsUnavailable")}
            onRetry={() => void businesses.refetch()}
            isRetrying={businesses.isFetching}
            retryLabel={t("settings.profile.retry")}
          />
        </div>
      ) : (
        <SettingsList
          aria-label={t("settings.profile.shops")}
          className="border-y-0"
        >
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
        <div className="py-4">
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
