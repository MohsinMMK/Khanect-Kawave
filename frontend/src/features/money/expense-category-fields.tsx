import type { ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { OptionChip } from "@/components/database/database-cells"
import { InlineField } from "@/components/inline-field"
import { RecordRows } from "@/components/record-profile"
import { fetchAccounts, updateExpenseCategory } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { useBusinessAction } from "@/lib/use-business-action"
import type { Account, ExpenseCategory } from "@/lib/types"

/**
 * A saved expense category as open fields, as on every saved record (owner
 * decision, 21 Oct 2026): its name and expense account save on leave or
 * choice, with no edit button.
 */
export function ExpenseCategoryFields({
  category,
  canEdit,
  isExpenseAccount,
  menu,
}: {
  category: ExpenseCategory
  canEdit: boolean
  /** The accounts an expense category may post to, as the add form offers. */
  isExpenseAccount: (account: Account) => boolean
  /** Activate or deactivate, beside the name. */
  menu: ReactNode
}) {
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const offered = (accounts.data ?? []).filter(
    (account) => account.manual_posting_allowed && isExpenseAccount(account)
  )
  // An account no longer offered still reads as the category's own.
  const options = [
    ...(offered.some((account) => account.id === category.account_id)
      ? []
      : [
          {
            id: category.account_id,
            code: category.account_code,
            name: category.account_name,
          },
        ]),
    ...offered,
  ].map((account) => ({
    value: account.id,
    label: `${account.code} ${account.name}`,
  }))

  async function save(change: { name?: string; account_id?: string }) {
    // Pinned to the shop this screen opened for, like every field save.
    await businessAction(() =>
      updateExpenseCategory(category.id, {
        name: change.name ?? category.name,
        account_id: change.account_id ?? category.account_id,
      })
    )
    await queryClient.invalidateQueries({ queryKey: keys.expenseCategories })
  }

  return (
    <li role="group" aria-label={category.name} className="py-4 first:pt-0">
      <RecordRows>
        <InlineField
          label="Category"
          value={category.name}
          canEdit={canEdit}
          half
          validate={(value) =>
            value.trim() ? undefined : "Enter the category name."
          }
          onSave={(name) => save({ name: name.trim() })}
          actions={
            <>
              {category.is_active ? null : (
                <OptionChip
                  option={{
                    value: "inactive",
                    label: "Inactive",
                    tone: "secondary",
                  }}
                />
              )}
              {menu}
            </>
          }
        />
        <InlineField
          label="Expense account"
          value={category.account_id}
          display={`${category.account_code} ${category.account_name}`}
          editor={{ kind: "select", options }}
          canEdit={canEdit}
          half
          onSave={(account_id) => save({ account_id })}
        />
      </RecordRows>
    </li>
  )
}
