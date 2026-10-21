import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { SignInDivider } from "@/components/google-sign-in"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/lib/auth"
import { fetchMyBusinesses, type MyBusiness } from "@/lib/profile-api"
import { businessQueryKey } from "@/lib/session-runtime"

const ROLE_LABEL: Record<MyBusiness["role"], string> = {
  admin: "Owner",
  accountant: "Accountant",
  cashier: "Cashier",
}

/**
 * While one shop waits for approval or setup, the person can still open the
 * other shops they belong to that are already open. Nothing shows when there
 * are none.
 */
export function WaitingOtherShops({
  message = "Your other shops are open while you wait.",
}: {
  message?: string
} = {}) {
  const auth = useAuth()
  const navigate = useNavigate()
  const currentId = auth.user?.current_business?.business_id
  const [opening, setOpening] = useState<string | null>(null)
  const lock = useRef(false)
  const shops = useQuery({
    queryKey: businessQueryKey(["auth", "businesses"]),
    queryFn: ({ signal }) => fetchMyBusinesses(signal),
    enabled: auth.user?.identity?.kind === "managed",
    retry: false,
  })
  const others = (shops.data?.businesses ?? []).filter(
    (shop) => shop.business_id !== currentId && shop.access_pending !== true
  )
  if (others.length === 0) return null

  async function open(shop: MyBusiness) {
    if (lock.current) return
    lock.current = true
    setOpening(shop.business_id)
    try {
      await auth.switchBusiness(shop.business_id)
      await navigate({ to: "/" })
    } catch {
      /* AuthProvider keeps the switch error; it is shown below the list. */
    } finally {
      lock.current = false
      setOpening(null)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SignInDivider />
      <p className="text-sm text-muted-foreground">{message}</p>
      <ItemGroup>
        {others.map((shop) => (
          <Item key={shop.business_id} variant="outline" size="sm">
            <ItemContent>
              <ItemTitle>{shop.display_name || "Unnamed shop"}</ItemTitle>
              <ItemDescription>{ROLE_LABEL[shop.role]}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                type="button"
                variant="outline"
                aria-label={`Open ${shop.display_name || "Unnamed shop"}`}
                disabled={opening !== null}
                onClick={() => void open(shop)}
              >
                {opening === shop.business_id ? (
                  <Spinner data-icon="inline-start" />
                ) : null}
                Open
              </Button>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
      {auth.switchError ? (
        <ErrorAlert
          error={auth.switchError}
          title="We couldn’t open that shop"
          recovery="Access was checked again. Try again, or wait here for approval."
        />
      ) : null}
    </div>
  )
}
