import { useNewSale } from "@/features/sell/use-new-sale"
import { useNavigate } from "@tanstack/react-router"
import {
  FileDollarIcon,
  Invoice01Icon,
  ShoppingCart01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { useT } from "@/lib/i18n/i18n"

/**
 * What Sales can start, for the phone dock's + and the sidebar's New ▾, so
 * the two lists never drift apart.
 */
export function SalesCreateItems({
  canAddParty,
  onChosen,
}: {
  canAddParty: boolean
  /** Runs after a choice, as closing the phone sheet. */
  onChosen?: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const { openSale } = useNewSale()
  const choose = (go: () => void) => () => {
    go()
    onChosen?.()
  }
  return (
    <DropdownMenuGroup>
      <DropdownMenuItem onClick={choose(() => openSale())}>
        <HugeiconsIcon
          icon={ShoppingCart01Icon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        {t("shell.newSale")}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={choose(() => void navigate(newInvoiceLink()))}>
        <HugeiconsIcon
          icon={Invoice01Icon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        {t("shell.newInvoice")}
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={choose(() => void navigate({ to: "/quotes/new", search: {} }))}
      >
        <HugeiconsIcon
          icon={FileDollarIcon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        {t("shell.newQuote")}
      </DropdownMenuItem>
      {canAddParty ? (
        <DropdownMenuItem
          onClick={choose(
            () => void navigate({ to: "/customers", search: { create: true } })
          )}
        >
          <HugeiconsIcon
            icon={UserGroupIcon}
            strokeWidth={1.8}
            aria-hidden="true"
          />
          {t("shell.addCustomer")}
        </DropdownMenuItem>
      ) : null}
    </DropdownMenuGroup>
  )
}
