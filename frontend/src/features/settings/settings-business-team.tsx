import { useEffect, useRef, useState, type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { RecordPanel } from "@/components/ui/record-panel"
import { BusinessScopeController } from "@/lib/business-scope"
import {
  businessAccessClient,
  type BusinessMember,
  type BusinessInvitation,
  type BusinessRole,
  type MemberStatus,
  type TeamCommand,
} from "@/lib/business-access"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"

type Selection =
  | { kind: "invite" }
  | { kind: "member"; member: BusinessMember }
  | { kind: "leave"; member: BusinessMember }
  | { kind: "resend"; invitation: BusinessInvitation }
  | { kind: "revoke"; invitation: BusinessInvitation }
const roles: BusinessRole[] = ["admin", "accountant", "cashier"]
const roleLabels: Record<BusinessRole, string> = {
  admin: "Admin",
  accountant: "Accountant",
  cashier: "Cashier",
}

/** Mounted with a business/staff key so changing authority discards the editor. */
export function BusinessTeamSection({
  businessId,
  staffId,
  currentEmail,
  canManage,
}: {
  businessId: string
  staffId: string
  currentEmail: string | null
  canManage: boolean
}) {
  const [controller] = useState(() => {
    const scope = new BusinessScopeController()
    scope.activate({ businessId, membershipId: staffId })
    return scope
  })
  const [client] = useState(() => businessAccessClient(controller.capture()))
  useEffect(() => {
    controller.setAvailable(true)
    return () => controller.setAvailable(false)
  }, [controller])
  const team = useQuery({
    queryKey: client.queryKey,
    queryFn: ({ signal }) => client.team(signal),
    enabled: canManage,
    retry: false,
  })
  const [selection, setSelection] = useState<Selection | null>(null)
  const [message, setMessage] = useState("")
  const lastTrigger = useRef<HTMLButtonElement | null>(null)
  const inviteTrigger = useRef<HTMLButtonElement | null>(null)
  function openReview(next: Selection, trigger: HTMLButtonElement) {
    lastTrigger.current = trigger
    setSelection(next)
  }
  function restoreFocus() {
    requestAnimationFrame(() => {
      const target = lastTrigger.current?.isConnected
        ? lastTrigger.current
        : inviteTrigger.current
      target?.focus()
    })
  }
  function closeReview() {
    setSelection(null)
    restoreFocus()
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="business-team-heading"
    >
      <SectionHeader
        id="business-team-heading"
        title="Team"
        description="Members and invitations for this business."
        action={
          canManage ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => void team.refetch()}
                disabled={team.isFetching}
              >
                Reload team
              </Button>
              {!selection ? (
                <Button
                  ref={inviteTrigger}
                  onClick={(event) =>
                    openReview({ kind: "invite" }, event.currentTarget)
                  }
                >
                  Invite member
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      {!canManage ? (
        <SettingsPermissionNotice>
          Only a business admin can view and manage this team.
        </SettingsPermissionNotice>
      ) : (
        <>
          {message ? (
            <p role="status" className="text-sm">
              {message}
            </p>
          ) : null}
          {selection ? (
            <TeamChangeForm
              key={JSON.stringify(selection)}
              selection={selection}
              change={client.change}
              onCancel={closeReview}
              onSaved={async (kind) => {
                setSelection(null)
                setMessage(
                  kind === "invite" || kind === "resend"
                    ? "Invitation request saved. Email delivery is separate."
                    : kind === "leave"
                      ? "You left this business. Sign in again to continue."
                      : "Access change saved. Affected sessions are revoked."
                )
                await team.refetch()
                restoreFocus()
              }}
            />
          ) : null}
          <QueryGate
            isPending={team.isPending}
            error={team.error}
            errorTitle="Team is unavailable"
            onRetry={() => void team.refetch()}
            isRetrying={team.isFetching}
          >
            {team.data ? (
              <>
                <RecordPanel>
                  <ul className="divide-y" aria-label="Business members">
                    {team.data.members.length === 0 ? (
                      <li className="p-4 text-sm text-muted-foreground">
                        No members were returned.
                      </li>
                    ) : (
                      team.data.members.map((member) => (
                        <li
                          key={member.identity_id}
                          className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-3"
                        >
                          <div className="min-w-0 text-sm">
                            <p className="font-medium" dir="auto">
                              {member.display_name || member.email}
                            </p>
                            <p className="break-all text-muted-foreground">
                              {member.email}
                            </p>
                            <p>
                              {roleLabels[member.role]} · {member.status}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={Boolean(selection)}
                              aria-label={`Change access for ${member.email}`}
                              onClick={(event) =>
                                openReview(
                                  { kind: "member", member },
                                  event.currentTarget
                                )
                              }
                            >
                              Change access
                            </Button>
                            {currentEmail?.toLowerCase() ===
                              member.email.toLowerCase() &&
                            member.status === "active" ? (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={Boolean(selection)}
                                onClick={(event) =>
                                  openReview(
                                    { kind: "leave", member },
                                    event.currentTarget
                                  )
                                }
                              >
                                Leave business
                              </Button>
                            ) : null}
                          </div>
                        </li>
                      ))
                    )}
                  </ul>
                </RecordPanel>
                <h3 className="font-medium">Invitations</h3>
                <RecordPanel>
                  <ul className="divide-y" aria-label="Business invitations">
                    {team.data.invitations.length === 0 ? (
                      <li className="p-4 text-sm text-muted-foreground">
                        No invitations yet. Invite a member to grant access.
                      </li>
                    ) : (
                      team.data.invitations.map((invitation) => (
                        <li
                          key={invitation.invitation_id}
                          className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-3"
                        >
                          <div className="min-w-0 text-sm">
                            <p className="font-medium break-all">
                              {invitation.email}
                            </p>
                            <p>
                              {roleLabels[invitation.role]} ·{" "}
                              {invitation.status}
                            </p>
                            <p className="text-muted-foreground">
                              Expires{" "}
                              {new Date(invitation.expires_at).toLocaleString()}
                            </p>
                          </div>
                          {invitation.status === "pending" ? (
                            <div className="flex flex-wrap gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={Boolean(selection)}
                                aria-label={`Resend invitation to ${invitation.email}`}
                                onClick={(event) =>
                                  openReview(
                                    { kind: "resend", invitation },
                                    event.currentTarget
                                  )
                                }
                              >
                                Resend
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={Boolean(selection)}
                                aria-label={`Revoke invitation to ${invitation.email}`}
                                onClick={(event) =>
                                  openReview(
                                    { kind: "revoke", invitation },
                                    event.currentTarget
                                  )
                                }
                              >
                                Revoke
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      ))
                    )}
                  </ul>
                </RecordPanel>
              </>
            ) : null}
          </QueryGate>
        </>
      )}
    </section>
  )
}

function TeamChangeForm({
  selection,
  change,
  onSaved,
  onCancel,
}: {
  selection: Selection
  change: ReturnType<typeof businessAccessClient>["change"]
  onSaved: (kind: TeamCommand["kind"]) => Promise<void>
  onCancel: () => void
}) {
  const [email, setEmail] = useState("")
  const [role, setRole] = useState<BusinessRole>(
    selection.kind === "member" ? selection.member.role : "cashier"
  )
  const [status, setStatus] = useState<MemberStatus>(
    selection.kind === "member" ? selection.member.status : "active"
  )
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState<TeamCommand | null>(null)
  const lock = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    form.current?.querySelector<HTMLInputElement>("input")?.focus()
    return () => {
      active.current = false
    }
  }, [])
  const conflict = error instanceof ApiRequestError && error.status === 409
  const name =
    selection.kind === "invite"
      ? "Invite member"
      : selection.kind === "member"
        ? `Change access for ${selection.member.email}`
        : selection.kind === "leave"
          ? "Leave business"
          : `${selection.kind === "resend" ? "Resend" : "Revoke"} invitation to ${selection.invitation.email}`
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current || conflict) return
    if (
      selection.kind === "member" &&
      !attempt &&
      role === selection.member.role &&
      status === selection.member.status
    ) {
      setError(new Error("Choose a different role or access status."))
      return
    }
    let command = attempt
    if (!command) {
      const key = newIdempotencyKey("team")
      if (selection.kind === "invite")
        command = {
          kind: "invite",
          email: email.trim(),
          role,
          idempotency_key: key,
        }
      else if (selection.kind === "member")
        command = {
          kind: "member",
          identity_id: selection.member.identity_id,
          role,
          status,
          expected_membership_version: selection.member.membership_version,
          idempotency_key: key,
        }
      else if (selection.kind === "leave")
        command = {
          kind: "leave",
          expected_membership_version: selection.member.membership_version,
          idempotency_key: key,
        }
      else
        command = {
          kind: selection.kind,
          invitation_id: selection.invitation.invitation_id,
          expected_version: selection.invitation.version,
          idempotency_key: key,
        }
    }
    lock.current = true
    setPending(true)
    setError(null)
    setAttempt(command)
    try {
      await change(command, password)
      if (active.current) await onSaved(command.kind)
    } catch (failure) {
      if (active.current) {
        setError(failure)
        if (
          failure instanceof ApiRequestError &&
          failure.status > 0 &&
          failure.status < 500 &&
          failure.status !== 409
        )
          setAttempt(null)
      }
    } finally {
      lock.current = false
      if (active.current) {
        setPending(false)
        setPassword("")
        setVisible(false)
      }
    }
  }
  return (
    <form
      ref={form}
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
      aria-label={name}
    >
      <h3 className="font-medium">{name}</h3>
      <p className="text-sm text-muted-foreground">
        {selection.kind === "invite" || selection.kind === "resend"
          ? selection.kind === "invite"
            ? "The recipient must accept before joining with the selected role."
            : "Resending invalidates the previous link. The recipient must accept the new invitation before joining."
          : selection.kind === "revoke"
            ? "The invitation link will stop working."
            : "Role and access changes revoke affected sessions. The last active admin cannot be removed, suspended or demoted."}
      </p>
      <FieldGroup density="form-compact">
        {selection.kind === "invite" ? (
          <Field>
            <FieldLabel htmlFor="member-email">Email address</FieldLabel>
            <Input
              id="member-email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              disabled={pending || Boolean(attempt)}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
        ) : null}
        {selection.kind === "invite" || selection.kind === "member" ? (
          <Field>
            <FieldLabel htmlFor="member-role">Role</FieldLabel>
            <NativeSelect
              id="member-role"
              value={role}
              disabled={pending || Boolean(attempt)}
              onChange={(event) => {
                const next = event.target.value
                if (roles.includes(next as BusinessRole))
                  setRole(next as BusinessRole)
              }}
            >
              {roles.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {roleLabels[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>
              Admins are coequal and can manage business settings and team
              access.
            </FieldDescription>
          </Field>
        ) : null}
        {selection.kind === "member" ? (
          <Field>
            <FieldLabel htmlFor="member-status">Access status</FieldLabel>
            <NativeSelect
              id="member-status"
              value={status}
              disabled={pending || Boolean(attempt)}
              onChange={(event) => {
                const next = event.target.value
                if (
                  next === "active" ||
                  next === "suspended" ||
                  next === "revoked"
                )
                  setStatus(next)
              }}
            >
              <NativeSelectOption value="active">Active</NativeSelectOption>
              <NativeSelectOption value="suspended">
                Suspended
              </NativeSelectOption>
              <NativeSelectOption value="revoked">Revoked</NativeSelectOption>
            </NativeSelect>
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor="team-current-password">
            Your current password
          </FieldLabel>
          <AccountPasswordInput
            id="team-current-password"
            autoComplete="current-password"
            required
            maxLength={200}
            value={password}
            disabled={pending || conflict}
            visible={visible}
            onVisibilityChange={setVisible}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
      </FieldGroup>
      {error ? (
        <ErrorAlert
          error={error}
          title="Team change was not confirmed"
          recovery={
            conflict
              ? "Access changed or this operation conflicts with the current team. Reload the team and review the change again; your proposed fields remain here."
              : undefined
          }
        />
      ) : null}
      {attempt && error && !conflict ? (
        <p role="status" className="text-sm">
          Retry uses the same request. Re-enter your password to confirm.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending || conflict}>
          {conflict
            ? "Review required"
            : pending
              ? "Saving"
              : attempt && error
                ? "Retry change"
                : selection.kind === "invite"
                  ? "Send invitation"
                  : "Confirm change"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onCancel}
        >
          Close review
        </Button>
      </div>
    </form>
  )
}
