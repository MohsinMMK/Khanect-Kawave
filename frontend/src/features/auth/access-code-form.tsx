import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

import { AccountStep } from "@/components/account-page"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  OTPField,
  OTPFieldInput,
  OTPFieldSeparator,
} from "@/components/ui/otp-field"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "@/lib/session-api"
import { notifySessionChanged } from "@/lib/session-notice"

import { enterAccessCode, waitingForAccess } from "./shop-access"

/** The waiting page checks for the owner's approval this often. */
export const ACCESS_RECHECK_MS = 10_000
const ACCESS_CODE_DIGITS = 6
const CODE_FORMAT = "Enter the 6-digit access code."
/** One id, so the code path and the approval watcher show one toast. */
const APPROVED_TOAST = "shop-access-approved"

function codeDigits(raw: string) {
  const digits = raw.replace(/[\s-]/g, "")
  return /^\d{6}$/.test(digits) ? digits : null
}

/**
 * The shop is set up and waits for the product owner. The owner either
 * approves it from their email, which this page notices on its own, or
 * hands the shop owner the 6-digit code to type here.
 */
export function AccessCodeForm({ children }: { children?: ReactNode } = {}) {
  const auth = useAuth()
  const navigate = useNavigate()
  const [code, setCode] = useState("")
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const session = useQuery({
    queryKey: keys.me,
    queryFn: readCurrentSession,
    staleTime: 0,
    retry: false,
    refetchInterval: ACCESS_RECHECK_MS,
    // Owners often wait with this tab in the background.
    refetchIntervalInBackground: true,
  })
  // The shop this page waits for; switching to another shop is not approval.
  // A form mounted on an open shop (mid-switch) has nothing to watch.
  const [waitingShop] = useState(() =>
    waitingForAccess(auth.user)
      ? auth.user?.current_business?.business_id
      : undefined
  )
  const approved =
    waitingShop !== undefined &&
    session.data != null &&
    session.data.current_business?.business_id === waitingShop &&
    !waitingForAccess(session.data)
  // The session ended (signed out elsewhere, or expired) while waiting.
  const signedOut = session.isSuccess && session.data === null

  useEffect(() => {
    if (!approved || lock.current) return
    lock.current = true
    toast.success("Your shop is approved", { id: APPROVED_TOAST })
    void navigate({ to: "/" })
  }, [approved, navigate])

  useEffect(() => {
    if (!signedOut || lock.current) return
    lock.current = true
    void navigate({ to: "/login" })
  }, [signedOut, navigate])

  const formatProblem = codeDigits(code) ? null : CODE_FORMAT
  const shownProblem = wrong ?? (attempted ? formatProblem : null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current) return
    setAttempted(true)
    setWrong(null)
    const digits = codeDigits(code)
    if (!digits) {
      input.current?.focus()
      return
    }
    lock.current = true
    setPending(true)
    setFailure(null)
    try {
      await enterAccessCode(digits)
      notifySessionChanged()
      await auth.refreshSession().catch(() => null)
      toast.success("Your shop is approved", { id: APPROVED_TOAST })
      await navigate({ to: "/" })
    } catch (error) {
      lock.current = false
      if (
        error instanceof ApiRequestError &&
        (error.code === "access_code_wrong" ||
          error.code === "rate_limited" ||
          error.code === "validation_failed")
      ) {
        setWrong(
          error.code === "access_code_wrong"
            ? "That code isn’t right. Check it and try again."
            : error.message
        )
        setCode("")
        requestAnimationFrame(() => input.current?.focus())
      } else setFailure(error)
    } finally {
      setPending(false)
    }
  }

  const shop = auth.user?.current_business?.display_name
  return (
    <AccountStep
      title="Your shop is waiting for approval"
      description={`${shop ? `${shop} is set up. ` : "Your shop is set up. "}Enter the code Khanect gave you, or wait here: this page opens on its own once your shop is approved.`}
      onSubmit={(event) => void submit(event)}
      action={
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Open my shop
        </Button>
      }
    >
      <FieldGroup density="form-compact">
        <Field data-invalid={Boolean(shownProblem) || undefined}>
          <FieldLabel htmlFor="shop-access-code">Access code</FieldLabel>
          <OTPField
            id="shop-access-code"
            name="access_code"
            dir="ltr"
            length={ACCESS_CODE_DIGITS}
            value={code}
            disabled={pending}
            onValueChange={(next) => {
              setCode(next)
              setWrong(null)
            }}
          >
            {Array.from({ length: ACCESS_CODE_DIGITS }, (_, index) => (
              <Fragment key={index}>
                {index === ACCESS_CODE_DIGITS / 2 ? (
                  <OTPFieldSeparator />
                ) : null}
                <OTPFieldInput
                  ref={index === 0 ? input : undefined}
                  autoFocus={index === 0}
                  aria-invalid={Boolean(shownProblem) || undefined}
                  aria-describedby={
                    shownProblem ? "shop-access-code-error" : undefined
                  }
                  aria-label={
                    index === 0
                      ? undefined
                      : `Digit ${index + 1} of ${ACCESS_CODE_DIGITS}`
                  }
                />
              </Fragment>
            ))}
          </OTPField>
          {shownProblem ? (
            <FieldError id="shop-access-code-error">{shownProblem}</FieldError>
          ) : null}
        </Field>
        {failure ? <ErrorAlert error={failure} /> : null}
      </FieldGroup>
      {children}
    </AccountStep>
  )
}
