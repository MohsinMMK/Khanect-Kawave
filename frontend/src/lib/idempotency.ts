import { useCallback, useState } from "react"

export function newIdempotencyKey(prefix: string): string {
  const token = crypto.randomUUID().replaceAll("-", "")
  const key = `${prefix}-${token}`
  return key.slice(0, 80)
}

export function useIdempotencyKey(prefix: string) {
  const [key, setKey] = useState(() => newIdempotencyKey(prefix))
  const rotate = useCallback(() => {
    setKey(newIdempotencyKey(prefix))
  }, [prefix])
  return { key, rotate }
}
