import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"

import {
  AccountAlert,
  AccountPage,
  AccountStep,
} from "@/components/account-page"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage } from "@/features/settings/settings-model"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { useBusinessAction } from "@/lib/use-business-action"

import type { ConnectRequest } from "./connect-request"
import { rememberConnect } from "./connect-return"
import { answerConnect, connectQuery } from "./integrations-api"
import { scopeLabel } from "./integrations-model"

/** Leaves Kawave for the app; the address always comes from the API. */
const leaveFor = (address: string) => window.location.assign(address)

/** The owner reads what an app asks for, and allows it or goes back. */
export function ConnectPage({ asked }: { asked: ConnectRequest }) {
  const t = useT()
  const { user, isLoading, isError, refreshSession } = useAuth()
  const navigate = useNavigate()
  const isOwner = user?.role === "owner"
  const complete = Boolean(asked.client_id)
  const question = useQuery({
    ...connectQuery(asked),
    enabled: isOwner && complete,
  })
  const pinned = useBusinessAction()
  const [answer, setAnswer] = useState<"allow" | "cancel" | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)

  // The app asked for what it cannot have: it is told so, not the person.
  const refused = question.data?.refused
  useEffect(() => {
    if (refused) leaveFor(refused)
  }, [refused])

  // The session ended while this was open: sign in and come back to it.
  // Nobody is known for a moment while the session is being read again.
  const checking = user === null && isLoading && !isError
  const signedOut = user === null && !checking
  useEffect(() => {
    if (!signedOut) return
    rememberConnect(asked)
    void navigate({ to: "/login", replace: true })
  }, [signedOut, asked, navigate])

  async function reply(allow: boolean) {
    if (lock.current) return
    lock.current = true
    setAnswer(allow ? "allow" : "cancel")
    setFailure(null)
    try {
      const { address } = await pinned(() => answerConnect(asked, allow))
      // Stays busy: the browser is on its way to the app.
      leaveFor(address)
    } catch (error) {
      // A read tells the shell when the session ended; an answer has to ask.
      if (error instanceof ApiRequestError && error.status === 401)
        void refreshSession().catch(() => undefined)
      setFailure(error)
      setAnswer(null)
      lock.current = false
    }
  }

  if (user && (!complete || !isOwner || question.isError))
    return (
      <AccountPage title={t("connect.title")}>
        <AccountStep
          title={t("connect.title")}
          secondary={<OtherShop asked={asked} />}
          action={
            <Button
              role="link"
              nativeButton={false}
              className="w-full"
              render={<Link to="/" />}
            >
              {t("connect.home")}
            </Button>
          }
        >
          <AccountAlert title={t("connect.loadFailed")}>
            {!complete
              ? t("connect.incomplete")
              : !isOwner
                ? t("connect.ownerOnly")
                : errorMessage(question.error)}
          </AccountAlert>
        </AccountStep>
      </AccountPage>
    )

  if (!user || !question.data || refused)
    return (
      <AccountPage title={t("connect.title")}>
        <div className="flex flex-1 items-center justify-center py-6">
          <Spinner />
        </div>
      </AccountPage>
    )

  const { name, shop, scopes, returns_to } = question.data
  return (
    <AccountPage title={t("connect.title")}>
      <AccountStep
        title={<span dir="auto">{t("connect.heading", { name })}</span>}
        action={
          <Button
            type="button"
            className="w-full"
            disabled={answer !== null}
            onClick={() => void reply(true)}
          >
            {answer === "allow" ? (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            ) : null}
            {t("connect.allow")}
          </Button>
        }
        secondary={
          <Button
            type="button"
            variant="ghost"
            disabled={answer !== null}
            onClick={() => void reply(false)}
          >
            {t("connect.cancel")}
          </Button>
        }
      >
        {failure ? (
          <AccountAlert title={t("connect.failed")}>
            {errorMessage(failure)}
          </AccountAlert>
        ) : null}
        <dl className="flex flex-col gap-4 text-sm [&_dt]:text-muted-foreground [&>div]:flex [&>div]:flex-col [&>div]:gap-1">
          <div>
            <dt>{t("connect.shop")}</dt>
            <dd>
              <bdi>{shop}</bdi>
            </dd>
          </div>
          <div>
            <dt>{t("connect.can")}</dt>
            <dd>
              <ul className="flex flex-col gap-1">
                {scopes.map((scope) => (
                  <li key={scope}>{scopeLabel(scope, t)}</li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt>{t("connect.signedInAs")}</dt>
            <dd>
              <bdi>{user.identity?.email ?? user.username}</bdi>
            </dd>
          </div>
          <div>
            <dt>{t("connect.returnsTo")}</dt>
            <dd>
              <bdi dir="ltr">{returns_to}</bdi>
            </dd>
          </div>
        </dl>
      </AccountStep>
    </AccountPage>
  )
}

/** The app may belong to another shop of the same person. */
function OtherShop({ asked }: { asked: ConnectRequest }) {
  const t = useT()
  const navigate = useNavigate()
  const { user } = useAuth()
  if (user?.identity?.kind !== "managed" || !asked.client_id) return null
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={() => {
        rememberConnect(asked)
        void navigate({ to: "/your-shops" })
      }}
    >
      {t("connect.otherShop")}
    </Button>
  )
}
