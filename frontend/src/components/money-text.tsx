import { formatQar } from "@/lib/money"

export function MoneyText({ value }: { value: string }) {
  return <span className="font-medium tabular-nums">{formatQar(value)}</span>
}
