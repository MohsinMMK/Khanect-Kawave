import { HugeiconsIcon } from "@hugeicons/react"
import {
  Coins01Icon,
  CreditCardIcon,
  Money01Icon,
  MoneyExchange01Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { LineCardRow } from "@/components/line-card"
import { AmountFigure, MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { RecordPanel } from "@/components/ui/record-panel"
import { Input } from "@/components/ui/input"
import { quickCashNotes } from "@/features/money/cash-shift"
import {
  displayQuantity,
  formatMoney,
  moneyAtLeast,
  moneyDecimalsRule,
  moneyEqual,
  moneyPositive,
  parseStaffMoney,
  zeroMoney,
} from "@/lib/money"
import type { SettlementDraft } from "@/lib/settlement"
import { shopCurrency } from "@/lib/shop-location"
import type { CashSessionView } from "@/lib/types"

import { CheckoutPanel, CheckoutQuestion } from "./checkout-question"
import { salePaymentIcons } from "./checkout-payment"
import { suggestedCash } from "./checkout-steps"
import { SaleCustomerBalance } from "./sale-customer-balance"
import {
  saleCashChange,
  salePaymentLabels,
  saleTillLabel,
  type SaleAppliedPayment,
  type SalePaymentMethod,
} from "./sale-payments"

const QUESTIONS: Record<SalePaymentMethod, string> = {
  cash: "How much cash did they give?",
  card: "Take the card payment",
  bank: "Take the bank transfer",
  on_account: "Put it on their account",
}

/** The payments already taken, each with a way to take it back. */
export function CheckoutPaymentsTaken({
  payments,
  onRemove,
}: {
  payments: readonly SaleAppliedPayment[]
  onRemove: (payment: SaleAppliedPayment) => void
}) {
  if (!payments.length) return null
  return (
    <RecordPanel
      variant="muted"
      render={<ul />}
      aria-label="Payments taken"
      padding="fields"
      className="flex flex-col"
    >
      {payments.map((payment) => (
        <li
          key={payment.id}
          className="flex min-h-12 min-w-0 items-center gap-3 border-t text-sm first:border-t-0"
        >
          <HugeiconsIcon
            icon={salePaymentIcons[payment.method]}
            size={16}
            aria-hidden="true"
            className="shrink-0 text-muted-foreground"
          />
          <span className="min-w-0 flex-1">
            {salePaymentLabels[payment.method]}
          </span>
          <MoneyText value={payment.amount} />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-me-2"
            onClick={() => onRemove(payment)}
            aria-label={`Remove ${salePaymentLabels[payment.method]} payment of ${shopCurrency()} ${payment.amount}`}
          >
            Remove
          </Button>
        </li>
      ))}
    </RecordPanel>
  )
}

/** One reference covers every card payment in the sale. */
function TerminalReferenceRow({
  settlement,
  onChange,
}: {
  settlement: SettlementDraft
  onChange: (next: SettlementDraft) => void
}) {
  return (
    <>
      <LineCardRow icon={CreditCardIcon} label="Terminal reference" field>
        <Input
          id="sell-terminal-reference"
          aria-label="Terminal reference"
          aria-describedby="sell-terminal-reference-hint"
          className="w-40 text-end"
          placeholder="From the card slip"
          value={settlement.terminal_reference}
          onChange={(event) =>
            onChange({ ...settlement, terminal_reference: event.target.value })
          }
          autoComplete="off"
        />
      </LineCardRow>
      <div className="pb-3">
        <FieldDescription id="sell-terminal-reference-hint">
          Never enter a card number.
        </FieldDescription>
      </div>
    </>
  )
}

/** Where cash goes; a question only when there is a choice to make. */
function TillRow({
  settlement,
  onChange,
  sessions,
  required,
}: {
  settlement: SettlementDraft
  onChange: (next: SettlementDraft) => void
  sessions: readonly CashSessionView[]
  /** A resumed sale's till closed, so it must be chosen again. */
  required: boolean
}) {
  const open = sessions.filter((session) => session.status === "open")
  if (!open.length)
    return (
      <p className="py-3 text-xs text-muted-foreground">
        {required
          ? "No open till. This held sale's till is closed, so replace the cash payment."
          : "No open till. You can still take cash; it just isn't linked to a till."}
      </p>
    )
  if (open.length === 1 && !required) return null
  return (
    <LineCardRow icon={Wallet01Icon} label="Till" field>
      <AppSelect
        id="sell-cash-session"
        aria-label="Till"
        value={settlement.cash_session_id}
        width="fit"
        onChange={(cash_session_id) => {
          if (cash_session_id) onChange({ ...settlement, cash_session_id })
        }}
        placeholder="Open till"
        options={open.map((session) => ({
          value: session.id,
          label: saleTillLabel(session),
        }))}
      />
    </LineCardRow>
  )
}

/** Asked only after the server refuses a sale over the credit limit. */
function CreditReasonField({
  reason,
  onChange,
}: {
  reason: string
  onChange: (reason: string) => void
}) {
  return (
    <Field>
      <FieldLabel htmlFor="sale-credit-override">
        Reason for extra credit
      </FieldLabel>
      <Input
        id="sale-credit-override"
        value={reason}
        onChange={(event) => onChange(event.target.value)}
        maxLength={500}
        autoComplete="off"
        aria-describedby="sale-credit-override-hint"
      />
      <FieldDescription id="sale-credit-override-hint">
        Needed only when the owner allows a sale above the customer’s limit.
      </FieldDescription>
    </Field>
  )
}

type AmountStepProps = {
  settlement: SettlementDraft
  onSettlementChange: (next: SettlementDraft) => void
  sessions: readonly CashSessionView[]
  requireTillSelection: boolean
  appliedPayments: readonly SaleAppliedPayment[]
  onRemovePayment: (payment: SaleAppliedPayment) => void
  /** The owner may go over the customer's limit, with a reason. */
  creditReason: { value: string; onChange: (reason: string) => void } | null
}

/** Step 3: the amount. */
export function CheckoutAmountStep({
  settlement,
  onSettlementChange,
  sessions,
  requireTillSelection,
  appliedPayments,
  onRemovePayment,
  creditReason,
  method,
  onPayAnotherWay,
  amount,
  amountEditable,
  onAmountChange,
  remaining,
  received,
  onReceivedChange,
  partyId,
  customerName,
  onChooseCustomer,
}: AmountStepProps & {
  method: SalePaymentMethod
  onPayAnotherWay: () => void
  amount: string
  /** The sale is being split, so this payment's amount can be changed. */
  amountEditable: boolean
  onAmountChange: (amount: string) => void
  /** What is left to pay; null while the total is worked out. */
  remaining: string | null
  received: string
  onReceivedChange: (received: string) => void
  partyId: string
  customerName: string | undefined
  onChooseCustomer: () => void
}) {
  const invalidAmount =
    !moneyEqual(amount, zeroMoney()) &&
    (!parseStaffMoney(amount) ||
      !moneyPositive(amount) ||
      !remaining ||
      !moneyAtLeast(remaining, amount))
  const due = moneyPositive(amount)
    ? (parseStaffMoney(amount) ?? zeroMoney())
    : zeroMoney()
  const cash = method === "cash"
  const change = cash && received ? saleCashChange(received, due) : null
  const short = change?.startsWith("-") ?? false
  const quick =
    cash && moneyPositive(due) ? suggestedCash(due, quickCashNotes()) : []
  const givenMatches = (value: string) => {
    const given = parseStaffMoney(received)
    const offered = parseStaffMoney(value)
    return Boolean(given && offered && moneyEqual(given, offered))
  }
  return (
    <>
      <CheckoutQuestion>{QUESTIONS[method]}</CheckoutQuestion>
      <CheckoutPaymentsTaken
        payments={appliedPayments}
        onRemove={onRemovePayment}
      />
      <CheckoutPanel>
        <LineCardRow
          icon={salePaymentIcons[method]}
          label={salePaymentLabels[method]}
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-me-2"
            onClick={() => onPayAnotherWay()}
          >
            Pay another way
          </Button>
        </LineCardRow>
        {amountEditable ? (
          <>
            <LineCardRow icon={Money01Icon} label="Amount paid" field>
              <Input
                id="sell-next-payment"
                aria-label="Amount paid"
                aria-invalid={invalidAmount || undefined}
                aria-describedby={
                  invalidAmount ? "sell-next-payment-error" : undefined
                }
                className="w-32 text-end"
                value={amount}
                onChange={(event) => onAmountChange(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                inputMode="decimal"
                autoComplete="off"
              />
            </LineCardRow>
            {invalidAmount ? (
              <div className="pb-3 text-end">
                <FieldError id="sell-next-payment-error">
                  Enter a positive amount up to the balance due.
                </FieldError>
              </div>
            ) : null}
          </>
        ) : cash ? null : (
          <LineCardRow icon={Money01Icon} label="To pay">
            {remaining ? <MoneyText value={amount} /> : "Checking total…"}
          </LineCardRow>
        )}
        {cash ? (
          <>
            <LineCardRow icon={Coins01Icon} label="Cash given" field>
              <Input
                id="sell-cash-received"
                aria-label="Cash given"
                className="w-32 text-end"
                disabled={!moneyPositive(due)}
                value={received}
                onChange={(event) => onReceivedChange(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
                placeholder="Optional"
                aria-describedby="sell-cash-received-result"
              />
            </LineCardRow>
            {moneyPositive(due) ? (
              <div
                role="group"
                aria-label="Quick cash"
                className="grid auto-cols-fr grid-flow-col gap-2 pb-3"
              >
                {[due, ...quick].map((value, index) => (
                  <Button
                    key={value}
                    type="button"
                    variant="choice"
                    size="lg"
                    aria-pressed={givenMatches(value)}
                    aria-label={
                      index === 0
                        ? undefined
                        : `${shopCurrency()} ${displayQuantity(value)}`
                    }
                    onClick={() => onReceivedChange(value)}
                  >
                    {index === 0 ? "Exact" : displayQuantity(value)}
                  </Button>
                ))}
              </div>
            ) : null}
            <div id="sell-cash-received-result" aria-live="polite">
              {!received ? null : change === null ? (
                // A plain line: the result box is already polite live text,
                // so an alert here would interrupt while the cash is typed.
                <p className="pb-3 text-xs text-destructive-foreground">
                  Enter the cash given {moneyDecimalsRule()}.
                </p>
              ) : (
                <LineCardRow
                  icon={MoneyExchange01Icon}
                  label={short ? "Still needed" : "Change to give"}
                >
                  <AmountFigure
                    className={
                      short ? "text-destructive-foreground" : "text-success"
                    }
                  >
                    {formatMoney(short ? change.slice(1) : change)}
                  </AmountFigure>
                </LineCardRow>
              )}
            </div>
          </>
        ) : null}
        {method === "card" || moneyPositive(settlement.card || zeroMoney()) ? (
          <TerminalReferenceRow
            settlement={settlement}
            onChange={onSettlementChange}
          />
        ) : null}
        {cash || requireTillSelection ? (
          <TillRow
            settlement={settlement}
            onChange={onSettlementChange}
            sessions={sessions}
            required={requireTillSelection}
          />
        ) : null}
        {method === "on_account" ? (
          partyId ? (
            <div className="flex min-w-0 flex-col gap-1 border-t py-3 text-sm">
              <span>{customerName ?? "Customer"} pays later.</span>
              <span className="text-muted-foreground">
                <SaleCustomerBalance partyId={partyId} />
              </span>
            </div>
          ) : (
            <div className="flex min-w-0 items-center justify-between gap-3 border-t py-3 text-sm">
              <span>An on-account sale needs a customer.</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onChooseCustomer()}
              >
                Choose customer
              </Button>
            </div>
          )
        ) : null}
      </CheckoutPanel>
      {creditReason && method === "on_account" ? (
        <CreditReasonField
          reason={creditReason.value}
          onChange={creditReason.onChange}
        />
      ) : null}
    </>
  )
}

/** Nothing is left to pay: the payments taken, ready to complete. */
export function CheckoutSettledStep({
  settlement,
  onSettlementChange,
  sessions,
  requireTillSelection,
  appliedPayments,
  onRemovePayment,
  creditReason,
  onAccount,
  changeDue,
  overpaid,
}: AmountStepProps & {
  onAccount: boolean
  changeDue: string
  /** Payments over the total, after the cart changed under them. */
  overpaid: string | null
}) {
  const card = moneyPositive(settlement.card || zeroMoney())
  const till = requireTillSelection
  const change = moneyPositive(changeDue)
  return (
    <>
      <CheckoutQuestion
        description={
          overpaid ? (
            <p role="status">
              The payments are <MoneyText value={overpaid} /> more than the
              total. Remove a payment, then take what is left.
            </p>
          ) : !appliedPayments.length ? (
            <p>Discount covers the full sale. No payment is needed.</p>
          ) : undefined
        }
      >
        {overpaid
          ? "Paid too much"
          : appliedPayments.length
            ? "Ready to complete"
            : "Nothing to pay"}
      </CheckoutQuestion>
      <CheckoutPaymentsTaken
        payments={appliedPayments}
        onRemove={onRemovePayment}
      />
      {card || till || change ? (
        <CheckoutPanel>
          {change ? (
            <LineCardRow icon={MoneyExchange01Icon} label="Change to give">
              <AmountFigure className="text-success">
                {formatMoney(changeDue)}
              </AmountFigure>
            </LineCardRow>
          ) : null}
          {card ? (
            <TerminalReferenceRow
              settlement={settlement}
              onChange={onSettlementChange}
            />
          ) : null}
          {till ? (
            <TillRow
              settlement={settlement}
              onChange={onSettlementChange}
              sessions={sessions}
              required
            />
          ) : null}
        </CheckoutPanel>
      ) : null}
      {creditReason && onAccount ? (
        <CreditReasonField
          reason={creditReason.value}
          onChange={creditReason.onChange}
        />
      ) : null}
    </>
  )
}
