import { Wallet01Icon } from "@hugeicons/core-free-icons"

import { FilterChecks } from "@/components/filter-fields"
import type { CustomerBalance } from "@/lib/types"
import { CUSTOMER_BALANCES } from "./customer-register-search"
import { customerBalanceLabel } from "./customer-register-views"

/** Balance chips for the Filter popover; none pressed means all. */
export function CustomerBalanceFilter({
  value,
  onChange,
}: {
  value: readonly CustomerBalance[]
  onChange: (value: CustomerBalance[]) => void
}) {
  return (
    <FilterChecks
      id="customer-balance-filter"
      icon={Wallet01Icon}
      label="Balance"
      value={value}
      onChange={onChange}
      options={CUSTOMER_BALANCES.map((state) => ({
        value: state,
        label: customerBalanceLabel(state),
      }))}
    />
  )
}
