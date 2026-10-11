import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useAuth } from "@/lib/auth"
import { apiRequest } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"
import { Button } from "./ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog"
import { Field, FieldLabel } from "./ui/field"
import { NativeSelect, NativeSelectOption } from "./ui/native-select"
import { ErrorAlert, LoadingBlock } from "./query-state"
type BusinessChoice = {
  business_id: string
  display_name: string | null
  role: "admin" | "accountant" | "cashier"
}
export function BusinessSwitcher() {
  const auth = useAuth()
  const business = auth.user?.current_business
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(business?.business_id ?? "")
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const choices = useQuery({
    queryKey: businessQueryKey(["auth", "businesses"]),
    queryFn: ({ signal }) =>
      apiRequest<{ businesses: BusinessChoice[] }>(
        "GET",
        "/api/auth/businesses",
        { signal }
      ),
    enabled: open && auth.user?.identity?.kind === "managed",
    retry: false,
  })
  if (!business || auth.user?.identity?.kind !== "managed") return null
  return (
    <div className="flex min-w-0 flex-col gap-2 group-data-[collapsible=icon]:hidden">
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!pending) {
            setOpen(value)
            setSelected(business.business_id)
          }
        }}
      >
        <DialogTrigger
          render={<Button variant="outline" className="w-full justify-start" />}
        >
          <span className="truncate">
            {business.display_name || "Current shop"}
          </span>
          <span className="sr-only"> · Switch shop</span>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Switch shop</DialogTitle>
            <DialogDescription>
              Open drafts close when you switch. Saved documents stay with their
              shop. Confirm the shop before continuing.
            </DialogDescription>
          </DialogHeader>
          {choices.isPending ? (
            <LoadingBlock label="Loading available shops" />
          ) : choices.isError ? (
            <ErrorAlert
              error={choices.error}
              onRetry={() => void choices.refetch()}
            />
          ) : choices.data.businesses.length === 0 ? (
            <p className="text-sm">No active shops are available.</p>
          ) : (
            <Field>
              <FieldLabel htmlFor="business-choice">Shop</FieldLabel>
              <NativeSelect
                id="business-choice"
                value={selected}
                disabled={pending}
                onChange={(event) => setSelected(event.target.value)}
              >
                {choices.data.businesses.map((choice) => (
                  <NativeSelectOption
                    key={choice.business_id}
                    value={choice.business_id}
                  >
                    {choice.display_name || "Unnamed shop"} ·{" "}
                    {choice.role === "admin"
                      ? "Shop admin"
                      : choice.role === "accountant"
                        ? "Accountant"
                        : "Cashier"}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={
                pending ||
                selected === business.business_id ||
                !choices.data?.businesses.some(
                  (choice) => choice.business_id === selected
                )
              }
              onClick={async () => {
                if (lock.current) return
                lock.current = true
                setPending(true)
                try {
                  await auth.switchBusiness(selected)
                } catch {
                  /* Persistent AuthProvider notice survives the workspace replacement. */
                } finally {
                  lock.current = false
                  setPending(false)
                }
              }}
            >
              {pending ? "Switching…" : "Open selected shop"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {auth.switchError ? (
        <ErrorAlert
          error={auth.switchError}
          title="We couldn’t confirm the switch"
          recovery="Access was checked again. The shop name above is the shop you are signed in to."
        />
      ) : null}
    </div>
  )
}
