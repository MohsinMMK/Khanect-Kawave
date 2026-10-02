import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  createCustomerGroup,
  fetchCustomerGroups,
  fetchPriceGroups,
  updateCustomerGroup,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"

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

  const parsedTerms = /^\d+$/.test(termsDays.trim())
    ? Number(termsDays.trim())
    : Number.NaN
  const termsValid = parsedTerms >= 0 && parsedTerms <= 3650
  const creditValid =
    !creditLimit.trim() || /^\d+(?:\.\d{1,2})?$/.test(creditLimit.trim())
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
          "Name, payment terms, and credit limit with up to 2 decimals are required"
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
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Customer groups"
      description="Assign one selling-price group and default customer payment term to each customer group."
      dirty={dirty}
      pending={save.isPending}
      footer={
        <Button
          type="button"
          disabled={!valid || pending || save.isPending}
          onClick={() => save.mutate()}
        >
          {selectedId ? "Save customer group" : "Add customer group"}
        </Button>
      }
    >
      {pending ? <LoadingBlock label="Loading customer groups" /> : null}
      {loadError ? (
        <ErrorAlert
          error={loadError}
          title="Customer groups unavailable"
          recovery="Retry to manage group settings."
          onRetry={() =>
            void Promise.all([groups.refetch(), priceGroups.refetch()])
          }
          isRetrying={groups.isFetching || priceGroups.isFetching}
        />
      ) : null}
      {!pending && !loadError ? (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="customer-group-record">Group</FieldLabel>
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
          </Field>
          <Field>
            <FieldLabel htmlFor="customer-group-name">Name</FieldLabel>
            <Input
              id="customer-group-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="customer-group-price">Price group</FieldLabel>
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
              When this group has no item price, Sell falls back to the default
              group and then the base price.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="customer-group-terms">
              Default payment terms (days)
            </FieldLabel>
            <Input
              id="customer-group-terms"
              value={termsDays}
              onChange={(event) => setTermsDays(event.target.value)}
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={!termsValid}
            />
            <FieldDescription>
              0 means due immediately. This stores terms only; credit-limit
              enforcement remains disabled until its policy is defined.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="customer-group-credit-limit">
              Default credit limit (QAR)
            </FieldLabel>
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
              Blank means unlimited. 0 blocks new on-account credit.
            </FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id="customer-group-active"
              checked={active}
              onCheckedChange={(checked) => setActive(checked === true)}
            />
            <FieldLabel htmlFor="customer-group-active">Active</FieldLabel>
          </Field>
          {formError ? (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          ) : null}
        </FieldGroup>
      ) : null}
    </FormSheet>
  )
}
