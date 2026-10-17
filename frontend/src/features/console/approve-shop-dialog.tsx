import { useQueryClient } from "@tanstack/react-query"
import { useId, useRef, useState, type FormEvent } from "react"

import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { ApiRequestError } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "@/lib/session-api"
import { useT } from "@/lib/i18n/i18n"
import type { StepUpProof } from "@/lib/google-sign-in"
import { GoogleStepUpNote } from "@/features/settings/google-step-up-note"
import {
  stepUpFailure,
  stepUpProof,
  useConfirmsWithGoogle,
} from "@/features/settings/step-up"

import { consoleGone, consoleKeys, type ConsoleShop } from "./console-api"
import { ownerWithEmail } from "./console-format"

/**
 * Approving a shop lets its owner in, so it asks for the same proof as the
 * other sensitive changes: the current password, or a Google confirmation for
 * a person who has none (`features/settings/step-up.ts`).
 */
export function ApproveShopDialog({
  shop,
  open,
  onOpenChange,
  approve,
}: {
  shop: ConsoleShop
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Sends the approval; resolves once the server has answered. */
  approve: (proof: StepUpProof) => Promise<void>
}) {
  const t = useT()
  const withGoogle = useConfirmsWithGoogle()
  const id = useId().replace(/[^\w-]/g, "")
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [passwordProblem, setPasswordProblem] = useState<string | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)
  const passwordRef = useRef<HTMLInputElement>(null)
  const queryClient = useQueryClient()

  /** True only when a fresh session read says nobody is signed in. */
  async function sessionEnded(): Promise<boolean> {
    try {
      const session = await queryClient.fetchQuery({
        queryKey: keys.me,
        queryFn: readCurrentSession,
        staleTime: 0,
      })
      return session === null
    } catch {
      // Unknown: keep the refused-proof wording, the likelier cause.
      return false
    }
  }

  function reset() {
    setPassword("")
    setVisible(false)
    setPasswordProblem(null)
    setFailure(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setFailure(null)
    setPasswordProblem(null)
    if (!withGoogle && !password) {
      setPasswordProblem(t("settings.profile.passwordDialog.currentRequired"))
      passwordRef.current?.focus()
      return
    }
    lock.current = true
    setPending(true)
    try {
      // Opens the Google window inside this submit when there is no password.
      const proof = await stepUpProof(withGoogle, password)
      await approve(proof)
      reset()
    } catch (error) {
      if (consoleGone(error)) {
        // A shop is never deleted, so a 404 here means the Console itself is
        // gone. Close and reread: the page then shows it is unavailable.
        reset()
        onOpenChange(false)
        void queryClient.invalidateQueries({ queryKey: consoleKeys.shops })
        void queryClient.invalidateQueries({ queryKey: keys.me })
        return
      }
      if (
        error instanceof ApiRequestError &&
        error.status === 401 &&
        (await sessionEnded())
      ) {
        // The server answers a refused proof and a session that has ended
        // with the same 401 `unauthenticated`, so the session is read again
        // to tell them apart. That read signs the tab out the usual way
        // (the shell then offers Sign in); the dialog only says so meanwhile.
        setPassword("")
        setFailure(new Error(t("console.approve.signedOut")))
        return
      }
      const shown = stepUpFailure(error, withGoogle, t)
      if (error instanceof ApiRequestError && error.status === 401) {
        setPassword("")
        if (withGoogle) setFailure(shown)
        else {
          setPasswordProblem(
            shown instanceof Error
              ? shown.message
              : t("settings.profile.passwordDialog.wrongCurrent")
          )
          passwordRef.current?.focus()
        }
      } else setFailure(shown)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (pending) return
        if (!value) reset()
        onOpenChange(value)
      }}
    >
      <DialogContent>
        <form
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>
              {t("console.approve.title", { name: shop.shop_name })}
            </DialogTitle>
            <DialogDescription>
              {t("console.approve.description", {
                owner: ownerWithEmail(shop, "sentence"),
              })}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup density="form">
            {withGoogle ? (
              <GoogleStepUpNote />
            ) : (
              <Field data-invalid={Boolean(passwordProblem)}>
                <FieldLabel htmlFor={`${id}-password`}>
                  {t("settings.team.change.currentPassword")}
                </FieldLabel>
                <AccountPasswordInput
                  ref={passwordRef}
                  id={`${id}-password`}
                  autoComplete="current-password"
                  required
                  maxLength={256}
                  value={password}
                  disabled={pending}
                  visible={visible}
                  onVisibilityChange={setVisible}
                  aria-invalid={Boolean(passwordProblem) || undefined}
                  aria-describedby={
                    passwordProblem ? `${id}-password-error` : undefined
                  }
                  onChange={(event) => {
                    setPassword(event.target.value)
                    setPasswordProblem(null)
                  }}
                />
                <FieldError id={`${id}-password-error`}>
                  {passwordProblem}
                </FieldError>
              </Field>
            )}
          </FieldGroup>
          {failure ? (
            <ErrorAlert error={failure} title={t("console.approve.failed")} />
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                reset()
                onOpenChange(false)
              }}
            >
              {t("console.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending}
              aria-busy={pending || undefined}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                  {t("console.approve.approving")}
                </>
              ) : (
                t("console.approveShop")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
