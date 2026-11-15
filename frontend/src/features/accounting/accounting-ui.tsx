import { BookOpen01Icon } from "@hugeicons/core-free-icons"

import { DatabaseReadCell } from "@/components/database/database-cells"
import type { DatabaseColumn } from "@/components/database/database-model"
import { SectionTitle } from "@/components/workspace-heading"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import type { AccountBalance } from "@/lib/types"
import { amountColumn } from "./report-amount-column"
import { StatementDatabaseTable } from "./report-database-table"

export function InvalidReport({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Report data is unavailable</AlertTitle>
      <AlertDescription layout="inline-action">
        <span>
          Some balances are missing, so they were not counted as zero. Try
          again.
        </span>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** A statement's account column: the name opens its general ledger. */
function statementColumns(
  onOpenLedger: (accountId: string) => void
): DatabaseColumn<AccountBalance>[] {
  return [
    {
      id: "account",
      label: "Account",
      icon: BookOpen01Icon,
      width: 280,
      title: true,
      sortable: true,
      value: (row) => row.name,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="justify-start text-start whitespace-normal"
            onClick={() => onOpenLedger(row.account_id)}
            aria-label={`Open ${row.name} in general ledger`}
          >
            {row.name}
          </Button>{" "}
          <span className="text-xs text-muted-foreground">{row.code}</span>
        </DatabaseReadCell>
      ),
    },
    amountColumn("debit", "Debit", (row: AccountBalance) => row.debit),
    amountColumn("credit", "Credit", (row: AccountBalance) => row.credit),
  ]
}

/**
 * One statement section's account balances, read only and in the fixed
 * shape: accounts keep the report's order and Account, Debit, Credit stay
 * in that order for everyone.
 */
export function StatementTable({
  title,
  rows,
  onOpenLedger,
}: {
  title: string
  rows: AccountBalance[]
  onOpenLedger: (accountId: string) => void
}) {
  return (
    <section className="flex flex-col gap-2 border-t pt-4 first:border-t-0 first:pt-0">
      <SectionTitle level={3} size="sm">
        {title}
      </SectionTitle>
      <StatementDatabaseTable
        label={`${title} balances`}
        storageKey={`kawave.accounting.statement.${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.v1`}
        columns={statementColumns(onOpenLedger)}
        rows={rows}
        rowId={(row) => row.account_id}
        rowLabel={(row) => `${row.code} ${row.name}`}
        empty="No balances yet."
      />
    </section>
  )
}
