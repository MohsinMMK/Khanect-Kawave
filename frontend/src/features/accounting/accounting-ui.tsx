import { MoneyText } from "@/components/money-text"
import { SectionTitle } from "@/components/workspace-heading"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { AccountBalance } from "@/lib/types"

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
    <section className="border-t pt-4 first:border-t-0 first:pt-0">
      <SectionTitle level={3} size="sm" className="mb-2">
        {title}
      </SectionTitle>
      {rows.length === 0 ? (
        <Empty variant="compact" kind="nothing-yet">
          <EmptyHeader>
            <EmptyDescription>No balances yet.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Table grid>
          <TableHeader>
            <TableRow>
              <TableHead>Account</TableHead>
              <TableHead className="w-28 text-end">Debit</TableHead>
              <TableHead className="w-28 text-end">Credit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.account_id}>
                <TableCell>
                  <Button
                    type="button"
                    variant="link"
                    size="text-link"
                    className="max-w-72 justify-start text-start whitespace-normal"
                    onClick={() => onOpenLedger(row.account_id)}
                    aria-label={`Open ${row.name} in general ledger`}
                  >
                    {row.name}
                  </Button>
                  <span className="block text-xs text-muted-foreground">
                    {row.code}
                  </span>
                </TableCell>
                <TableCell variant="numeric">
                  <MoneyText value={row.debit} />
                </TableCell>
                <TableCell variant="numeric">
                  <MoneyText value={row.credit} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  )
}
