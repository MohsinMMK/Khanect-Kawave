import { useId, useRef, useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { errorMessage } from "@/components/form-utils"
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
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { createMyBusiness, profileQueryKeys } from "@/lib/profile-api"

/**
 * Starts another shop owned by the signed-in person, then switches to it so
 * they set it up; it waits for access like a signup shop (owner decision,
 * 21 Oct 2026).
 */
export function CreateShopDialog({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const nameId = useId()
  const [name, setName] = useState("")
  const [nameMissing, setNameMissing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const lock = useRef(false)

  function close() {
    if (pending) return
    setName("")
    setNameMissing(false)
    setProblem(null)
    onClose()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setProblem(null)
    if (!name.trim()) {
      setNameMissing(true)
      return
    }
    setNameMissing(false)
    lock.current = true
    setPending(true)
    let businessId: string
    try {
      businessId = (await createMyBusiness(name.trim())).business_id
    } catch (error) {
      setProblem(errorMessage(error, t("shell.addShop.failed")))
      // The answer may be lost after the shop was made, so list it if so.
      void queryClient.invalidateQueries({
        queryKey: profileQueryKeys.businesses(),
      })
      lock.current = false
      setPending(false)
      return
    }
    // The shop exists now; a failed switch still lists it under Shops.
    void queryClient.invalidateQueries({
      queryKey: profileQueryKeys.businesses(),
    })
    try {
      await auth.switchBusiness(businessId)
      await navigate({ to: "/" })
    } catch {
      /* AuthProvider keeps the switch error; the shop menu shows it. */
    } finally {
      lock.current = false
      setPending(false)
      setName("")
      onClose()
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
        <form className="contents" onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{t("shell.addShop.title")}</DialogTitle>
            <DialogDescription>{t("shell.addShop.help")}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-6">
              <Field data-invalid={nameMissing ? true : undefined}>
                <FieldLabel htmlFor={nameId}>
                  {t("shell.addShop.name")}
                </FieldLabel>
                <Input
                  id={nameId}
                  dir="auto"
                  autoComplete="organization"
                  value={name}
                  disabled={pending}
                  aria-invalid={nameMissing ? true : undefined}
                  onChange={(event) => setName(event.target.value)}
                />
                {nameMissing ? (
                  <FieldError>{t("shell.addShop.nameRequired")}</FieldError>
                ) : null}
              </Field>
              {problem ? (
                <p role="alert" className="text-sm text-destructive">
                  {problem}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={close}
            >
              {t("shell.addShop.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {t("shell.addShop.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
