import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { toast } from "@/lib/toast"
import { UserGroupIcon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  RECORD_ROW_VALUE,
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  createCustomerGroup,
  fetchCustomerGroups,
  fetchPriceGroups,
  updateCustomerGroup,
} from "@/lib/api"
import { moneyDecimalsRule, parseStaffMoney } from "@/lib/money"
import { parseTermsDays } from "@/lib/payment-terms"
import { keys } from "@/lib/query-keys"
import { shopCurrency } from "@/lib/shop-location"

export function CustomerGroupsSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const groups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: open,
  })
  const priceGroups = useQuery({
    queryKey: keys.priceGroups,
    queryFn: fetchPriceGroups,
    enabled: open,
  })
  const [selectedId, setSelectedId] = useState("")
  const [name, setName] = useState("")
  const [priceGroupId, setPriceGroupId] = useState("")
  const [termsDays, setTermsDays] = useState("0")
  const [creditLimit, setCreditLimit] = useState("")
  const [active, setActive] = useState(true)
  const [formError, setFormError] = useState<string | null>(null)
  const selected = groups.data?.find((group) => group.id === selectedId)

  /* oxlint-disable react/set-state-in-effect -- hydrate an editable draft when group selection changes */
  useEffect(() => {
    if (!selected) {
      setName("")
      setPriceGroupId("")
      setTermsDays("0")
      setCreditLimit("")
      setActive(true)
      return
    }
    setName(selected.name)
    setPriceGroupId(selected.price_group_id ?? "")
    setTermsDays(String(selected.payment_terms_days))
    setCreditLimit(selected.credit_limit ?? "")
    setActive(selected.is_active)
    setFormError(null)
  }, [selected])
  /* oxlint-enable react/set-state-in-effect */

  // A group always has terms: blank is not a choice here.
  const parsedTerms = parseTermsDays(termsDays) ?? Number.NaN
  const termsValid = !Number.isNaN(parsedTerms)
  const creditValid =
    !creditLimit.trim() ||
    (parseStaffMoney(creditLimit) !== null &&
      !creditLimit.trim().startsWith("-"))
  const valid = name.trim().length > 0 && termsValid && creditValid
  const dirty = selected
    ? name !== selected.name ||
      priceGroupId !== (selected.price_group_id ?? "") ||
      termsDays !== String(selected.payment_terms_days) ||
      creditLimit !== (selected.credit_limit ?? "") ||
      active !== selected.is_active
    : Boolean(
        name.trim() ||
        priceGroupId ||
        termsDays !== "0" ||
        creditLimit ||
        !active
      )

  const save = useMutation({
    mutationFn: () => {
      if (!valid) {
        throw new Error(
          `Name, payment terms, and credit limit ${moneyDecimalsRule()} are required`
        )
      }
      const body = {
        name: name.trim(),
        price_group_id: priceGroupId || null,
        payment_terms_days: parsedTerms,
        credit_limit: creditLimit.trim() || null,
        is_active: active,
      }
      return selectedId
        ? updateCustomerGroup(selectedId, body)
        : createCustomerGroup(body)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: keys.customerGroups })
      setSelectedId(saved.id)
      toast.success(
        selectedId ? "Customer group updated" : "Customer group added"
      )
      setFormError(null)
    },
    onError: (error) => setFormError(errorMessage(error)),
  })

  const loadError = groups.error ?? priceGroups.error
  const pending = groups.isPending || priceGroups.isPending

  return (
    <RecordAddSheet
      icon={UserGroupIcon}
      open={open}
      onOpenChange={onOpenChange}
      title="Customer groups"
      description="Choose a price list and default payment terms for each customer group."
      dirty={dirty}
      pending={save.isPending}
      footer={
        <RecordAddFooter>
          <Button
            type="button"
            disabled={!valid || pending || save.isPending}
            onClick={() => save.mutate()}
          >
            {selectedId ? "Save customer group" : "Add customer group"}
          </Button>
        </RecordAddFooter>
      }
    >
      {pending ? <LoadingBlock label="Loading customer groups" /> : null}
      {loadError ? (
        <ErrorAlert
          error={loadError}
          title="Customer groups unavailable"
          recovery="Try again to manage group settings."
          onRetry={() =>
            void Promise.all([groups.refetch(), priceGroups.refetch()])
          }
          isRetrying={groups.isFetching || priceGroups.isFetching}
        />
      ) : null}
      {!pending && !loadError ? (
        <RecordSections>
          <RecordFieldSection title="Group">
            <RecordFieldRow label="Group" htmlFor="customer-group-record">
              <AppSelect
                id="customer-group-record"
                value={selectedId}
                onChange={setSelectedId}
                placeholder="Add a new customer group"
                options={(groups.data ?? []).map((group) => ({
                  value: group.id,
                  label: group.name,
                }))}
              />
              {selectedId ? (
                <Button
                  type="button"
                  variant="link"
                  size="text-link"
                  className="self-start"
                  onClick={() => setSelectedId("")}
                >
                  Add another group
                </Button>
              ) : null}
            </RecordFieldRow>
            <RecordFieldRow label="Name" htmlFor="customer-group-name">
              <Input
                id="customer-group-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="off"
              />
            </RecordFieldRow>
            <RecordFieldRow label="Price group" htmlFor="customer-group-price">
              <AppSelect
                id="customer-group-price"
                value={priceGroupId}
                onChange={setPriceGroupId}
                placeholder="Use default or base price"
                clearLabel="Use default or base price"
                options={(priceGroups.data ?? [])
                  .filter((group) => group.is_active)
                  .map((group) => ({
                    value: group.id,
                    label: `${group.name}${group.is_default ? " · default" : ""}`,
                  }))}
              />
              <FieldDescription>
                Customer group price first, then default group price, then base
                price.
              </FieldDescription>
            </RecordFieldRow>
            <RecordFieldRow label="Terms" htmlFor="customer-group-terms">
              <Input
                id="customer-group-terms"
                value={termsDays}
                onChange={(event) => setTermsDays(event.target.value)}
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={!termsValid}
              />
              <FieldDescription>
                In days. 0 means due immediately.
              </FieldDescription>
            </RecordFieldRow>
            <RecordFieldRow
              label="Credit limit"
              htmlFor="customer-group-credit-limit"
            >
              <Input
                id="customer-group-credit-limit"
                value={creditLimit}
                onChange={(event) => setCreditLimit(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
                aria-invalid={!creditValid}
                placeholder="Unlimited"
              />
              <FieldDescription>
                In {shopCurrency()}. Blank means unlimited. 0 blocks new
                on-account credit.
              </FieldDescription>
            </RecordFieldRow>
            <RecordFieldRow label="Active" htmlFor="customer-group-active">
              <span className={RECORD_ROW_VALUE}>
                <Checkbox
                  id="customer-group-active"
                  checked={active}
                  onCheckedChange={(checked) => setActive(checked === true)}
                />
              </span>
            </RecordFieldRow>
          </RecordFieldSection>
          {formError ? (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          ) : null}
        </RecordSections>
      ) : null}
    </RecordAddSheet>
  )
}
