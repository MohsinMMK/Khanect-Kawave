import { useEffect, useRef, useState } from "react"
import { Link } from "@tanstack/react-router"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  approveCustomerQuote,
  captureQuoteToken,
  clearQuoteToken,
  loadCustomerQuoteOnce,
  type CustomerQuote,
  type CustomerQuoteCommand,
  type QuoteApprovalReceipt,
} from "@/lib/quote-approval"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { newIdempotencyKey } from "@/lib/idempotency"
import { ApiRequestError } from "@/lib/http"
import { QuoteSnapshotView } from "./quote-snapshot"
export function CustomerQuotePage({
  businessId,
  quoteId,
}: {
  businessId: string
  quoteId: string
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const [token, setToken] = useState(captureQuoteToken)
  const [quote, setQuote] = useState<CustomerQuote | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [unavailable, setUnavailable] = useState(!token)
  const [loading, setLoading] = useState(Boolean(token))
  const [attempt, setAttempt] = useState(0)
  const [signer, setSigner] = useState("")
  const [consent, setConsent] = useState(false)
  const [validation, setValidation] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<QuoteApprovalReceipt | null>(null)
  const signerInput = useRef<HTMLInputElement>(null)
  const command = useRetainedCommand((body: CustomerQuoteCommand) => {
    if (!token) return Promise.reject(new Error("Link unavailable."))
    return approveCustomerQuote(businessId, quoteId, token, body)
  }, true)
  useEffect(() => {
    if (!token) return
    let current = true
    void loadCustomerQuoteOnce(businessId, quoteId, token)
      .then((result) => {
        if (!current) return
        if (result.quote_id !== quoteId)
          throw new Error("This link does not match the quotation.")
        setQuote(result)
        setLoading(false)
        setError(null)
      })
      .catch((failure) => {
        if (!current) return
        setLoading(false)
        if (
          failure instanceof ApiRequestError &&
          [400, 401, 403, 404, 410].includes(failure.status)
        ) {
          clearQuoteToken()
          setToken(null)
          setUnavailable(true)
        } else setError(failure)
      })
    return () => {
      current = false
    }
  }, [businessId, quoteId, token, attempt])
  async function approve() {
    if (!quote || !token) return
    if (!command.uncertain && (!signer.trim() || !consent)) {
      setValidation(
        !signer.trim()
          ? "Enter your name."
          : "Review and confirm the consent statement."
      )
      if (!signer.trim()) signerInput.current?.focus()
      else document.getElementById("customer-quote-consent")?.focus()
      return
    }
    setValidation(null)
    const result = command.uncertain
      ? await command.retry()
      : await command.run({
          idempotency_key: newIdempotencyKey("customer-quote-approve"),
          expected_version: quote.version,
          revision_id: quote.revision_id,
          snapshot_hash: quote.snapshot_hash,
          recipient_email: quote.recipient_email,
          signer_name: signer.trim(),
          consent: true,
          consent_version: quote.consent_version,
        })
    if (result) {
      if (
        result.business_id !== businessId ||
        result.quote_id !== quoteId ||
        result.revision_id !== quote.revision_id ||
        result.snapshot_hash !== quote.snapshot_hash
      ) {
        setError(
          new Error(
            "The approval response does not match this revision. Reopen the link to verify its state."
          )
        )
        return
      }
      clearQuoteToken()
      setToken(null)
      setReceipt(result)
    }
  }
  return (
    <main className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10">
      <meta name="referrer" content="no-referrer" />
      <header>
        <p className="font-heading text-lg font-semibold">Khanect Kawave</p>
        <h1 className="mt-4 font-heading text-2xl font-semibold">
          Review quotation
        </h1>
      </header>
      {receipt ? (
        <Alert>
          <AlertTitle>Quotation accepted</AlertTitle>
          <AlertDescription>
            Revision accepted on{" "}
            {new Date(receipt.accepted_at).toLocaleString()}. Stock, sale
            posting and payment follow separately.
          </AlertDescription>
        </Alert>
      ) : unavailable ? (
        <Alert>
          <AlertTitle>Quotation link unavailable</AlertTitle>
          <AlertDescription>
            This link is invalid, expired, revoked or no longer current. Ask the
            business for a new quotation link.
          </AlertDescription>
        </Alert>
      ) : loading ? (
        <LoadingBlock label="Loading quotation" />
      ) : error ? (
        <ErrorAlert
          error={error}
          title="Quotation unavailable"
          onRetry={() => {
            setLoading(true)
            setAttempt((value) => value + 1)
          }}
        />
      ) : quote ? (
        <>
          <QuoteSnapshotView quote={quote} />
          {quote.state === "pending" &&
          new Date(quote.expires_at).getTime() > now ? (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault()
                void approve()
              }}
            >
              <FieldGroup density="form-compact">
                <p className="text-sm">
                  Approval is bound to {quote.recipient_email} and revision{" "}
                  {quote.revision_number}.
                </p>
                {command.error ? (
                  <ErrorAlert
                    error={command.error}
                    recovery={
                      command.uncertain
                        ? "The result is uncertain. Retry uses the same revision, consent and request key."
                        : command.needsReview
                          ? "Reload this link and review the current revision before continuing."
                          : undefined
                    }
                  />
                ) : null}
                {command.needsReview ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={async () => {
                      if (!token) return
                      try {
                        const latest = await loadCustomerQuoteOnce(
                          businessId,
                          quoteId,
                          token
                        )
                        setQuote(latest)
                        setConsent(false)
                        command.reviewed()
                      } catch (failure) {
                        setError(failure)
                      }
                    }}
                  >
                    Reload for review
                  </Button>
                ) : null}
                {validation ? (
                  <p role="alert" className="text-sm text-destructive">
                    {validation}
                  </p>
                ) : null}
                <Field>
                  <FieldLabel htmlFor="customer-quote-signer">
                    Your name
                  </FieldLabel>
                  <Input
                    ref={signerInput}
                    id="customer-quote-signer"
                    autoComplete="name"
                    required
                    maxLength={160}
                    disabled={command.frozen}
                    value={signer}
                    onChange={(event) => setSigner(event.target.value)}
                  />
                </Field>
                <Field orientation="horizontal">
                  <Checkbox
                    id="customer-quote-consent"
                    checked={consent}
                    disabled={command.frozen}
                    onCheckedChange={setConsent}
                  />
                  <FieldLabel htmlFor="customer-quote-consent">
                    {quote.consent_text}
                  </FieldLabel>
                </Field>
                <Button
                  type="submit"
                  disabled={command.pending || command.needsReview}
                >
                  {command.pending
                    ? "Recording acceptance…"
                    : command.uncertain
                      ? "Retry original acceptance"
                      : "Accept this quotation"}
                </Button>
              </FieldGroup>
            </form>
          ) : (
            <Alert>
              <AlertTitle>Approval unavailable</AlertTitle>
              <AlertDescription>
                The quotation is{" "}
                {quote.state === "pending" ? "expired" : quote.state}. Ask the
                business for the next step.
              </AlertDescription>
            </Alert>
          )}
        </>
      ) : null}
      <footer>
        <Button variant="link" render={<Link to="/login" />}>
          Staff sign in
        </Button>
      </footer>
    </main>
  )
}
