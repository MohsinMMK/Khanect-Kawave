import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import {
  Cash01Icon,
  CashierIcon,
  CreditCardPosIcon,
  Money03Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"
import { RecordFieldRow, RecordFieldSection } from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  moneyAtLeast,
  moneyEqual,
  moneyPositive,
  parseStaffMoney,
} from "@/lib/money"
import type { SettlementDraft } from "@/lib/settlement"
import type { CashSessionView } from "@/lib/types"
import {
  saleCashChange,
  salePaymentLabels,
  saleTillOptionLabel,
  type SalePaymentMethod,
  type SaleAppliedPayment,
} from "./sale-payments"

const METHODS: SalePaymentMethod[] = ["cash", "card", "bank", "on_account"]

export function SalePaymentFields({
  value,
  onChange,
  appliedPayments,
  onRemove,
  method,
  onMethodChange,
  amount,
  onAmountChange,
  remaining,
  onApply,
  canApply,
  received,
  onReceivedChange,
  sessions,
  requireTillSelection = false,
  totalError,
}: {
  appliedPayments: readonly SaleAppliedPayment[]
  onRemove: (payment: SaleAppliedPayment) => void
  value: SettlementDraft
  onChange: (value: SettlementDraft) => void
  method: SalePaymentMethod
  onMethodChange: (method: SalePaymentMethod) => void
  amount: string
  onAmountChange: (amount: string) => void
  remaining: string | null
  onApply: () => void
  canApply: boolean
  received: string
  onReceivedChange: (received: string) => void
  requireTillSelection?: boolean
  totalError?: string | null
  sessions: readonly CashSessionView[]
}) {
  const nextCash = method === "cash" && moneyPositive(amount) ? amount : "0.00"
  const change = saleCashChange(received, nextCash)
  const invalidAmount =
    !moneyEqual(amount, "0.00") &&
    (!parseStaffMoney(amount) ||
      !moneyPositive(amount) ||
      !remaining ||
      !moneyAtLeast(remaining, amount))
  const missingReference =
    ((method === "card" && moneyPositive(amount)) ||
      moneyPositive(value.card)) &&
    !value.terminal_reference.trim()
  const openSessions = sessions.filter((session) => session.status === "open")
  return (
    <section aria-label="Sale payments" className="flex min-w-0 flex-col gap-4">
      <div aria-live="polite">
        <h3>Applied payments</h3>
        {appliedPayments.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {appliedPayments.map((payment) => (
              <li
                key={payment.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {salePaymentLabels[payment.method]} ·{" "}
                  <MoneyText value={payment.amount} />
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onRemove(payment)}
                  aria-label={`Remove ${salePaymentLabels[payment.method]} payment of QAR ${payment.amount}`}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p>No payments applied yet.</p>
        )}
        <p>
          Balance due ·{" "}
          {remaining ? (
            <MoneyText value={remaining} />
          ) : totalError ? (
            "Fix the manual discount."
          ) : (
            "Checking total…"
          )}
        </p>
      </div>
      <RecordFieldSection title="Next payment">
        <RecordFieldRow
          labelWidth="wide"
          icon={Wallet01Icon}
          label="Payment method"
          htmlFor="sell-payment-method"
        >
          <AppSelect
            id="sell-payment-method"
            placeholder="Choose payment method"
            value={method}
            onChange={(next) => {
              if (METHODS.includes(next as SalePaymentMethod))
                onMethodChange(next as SalePaymentMethod)
            }}
            options={METHODS.map((paymentMethod) => ({
              value: paymentMethod,
              label: salePaymentLabels[paymentMethod],
            }))}
          />
        </RecordFieldRow>
        <RecordFieldRow
          labelWidth="wide"
          icon={Money03Icon}
          label="Amount paid"
          htmlFor="sell-next-payment"
          invalid={invalidAmount}
        >
          <Input
            id="sell-next-payment"
            aria-invalid={invalidAmount}
            value={amount}
            onChange={(event) => onAmountChange(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
          />
          <FieldDescription>
            In QAR, by {salePaymentLabels[method].toLowerCase()}. Starts with
            the balance due; add it here, or continue to review to apply it.
          </FieldDescription>
          {invalidAmount ? (
            <FieldError>
              Enter a positive amount up to the balance due.
            </FieldError>
          ) : null}
        </RecordFieldRow>
        {method === "card" || value.card ? (
          <RecordFieldRow
            labelWidth="wide"
            icon={CreditCardPosIcon}
            label="Terminal reference"
            htmlFor="sell-terminal-reference"
            invalid={missingReference}
          >
            <Input
              id="sell-terminal-reference"
              aria-invalid={missingReference}
              value={value.terminal_reference}
              onChange={(event) =>
                onChange({ ...value, terminal_reference: event.target.value })
              }
              autoComplete="off"
            />
            <FieldDescription>
              Use one reference for all card payments in this sale. Never enter
              a card number.
            </FieldDescription>
          </RecordFieldRow>
        ) : null}
        {method === "cash" ? (
          <>
            <RecordFieldRow
              labelWidth="wide"
              icon={Cash01Icon}
              label="Cash handed over"
              htmlFor="sell-cash-received"
            >
              <Input
                id="sell-cash-received"
                disabled={!moneyPositive(amount)}
                value={received}
                onChange={(event) => onReceivedChange(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
                placeholder="Optional"
                aria-describedby="sell-cash-received-hint"
              />
              <div className="flex flex-wrap gap-2" aria-label="Quick cash">
                {[10, 50, 100, 200, 500].map((note) => (
                  <Button
                    key={note}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!moneyPositive(amount)}
                    onClick={() => onReceivedChange(`${note}.00`)}
                  >
                    QAR {note}
                  </Button>
                ))}
              </div>
              <FieldDescription id="sell-cash-received-hint" aria-live="polite">
                {!received ? (
                  "Optional, in QAR. Enter it to see the change to give back."
                ) : change === null ? (
                  "Enter the cash handed over with up to 2 decimals."
                ) : change.startsWith("-") ? (
                  <>
                    Still needed · <MoneyText value={change.slice(1)} />
                  </>
                ) : (
                  <>
                    Change · <MoneyText value={change} />
                  </>
                )}
              </FieldDescription>
            </RecordFieldRow>
          </>
        ) : null}
        {method === "cash" ||
        moneyPositive(value.cash) ||
        requireTillSelection ? (
          <RecordFieldRow
            labelWidth="wide"
            icon={CashierIcon}
            label="Till"
            htmlFor="sell-cash-session"
          >
            <AppSelect
              id="sell-cash-session"
              value={value.cash_session_id}
              onChange={(cash_session_id) => {
                if (cash_session_id) onChange({ ...value, cash_session_id })
              }}
              placeholder="Open till"
              options={openSessions.map((session) => ({
                value: session.id,
                label: saleTillOptionLabel(session, openSessions),
              }))}
            />
            <FieldDescription>
              {openSessions.length > 1
                ? "Choose an open till for this cash payment."
                : requireTillSelection
                  ? openSessions.length
                    ? "Choose an open till for this cash payment."
                    : "No open till. This held sale's till is closed, so replace the cash payment."
                  : openSessions.length
                    ? "Cash goes into the selected till. If only one till is open, it is picked for you."
                    : "No open till. You can still take cash; it just isn't linked to a till."}
            </FieldDescription>
          </RecordFieldRow>
        ) : null}
      </RecordFieldSection>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={!canApply}
        onClick={onApply}
      >
        Add payment
      </Button>
    </section>
  )
}
