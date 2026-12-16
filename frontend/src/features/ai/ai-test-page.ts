import type { AiOffer, AiPage } from "./ai-api"

/** Made-up plans for tests; the prices are not anybody's. */
export const TEST_PLANS: AiOffer[] = [
  {
    id: "p-small",
    kind: "plan",
    name: "Small test",
    questions: 100,
    currency: "QAR",
    price_1: "1.11",
    price_6: null,
    price_12: "12.12",
  },
  {
    id: "p-large",
    kind: "plan",
    name: "Large test",
    questions: 1_000,
    currency: "QAR",
    price_1: "2.22",
    price_6: null,
    price_12: null,
  },
  {
    id: "p-extra",
    kind: "extra",
    name: "Pack",
    questions: 50,
    currency: "QAR",
    price_1: "3.33",
    price_6: null,
    price_12: null,
  },
]

/** The AI settings of a shop that has not chosen anything yet. */
export const testAiPage = (over: Partial<AiPage> = {}): AiPage => ({
  version: 3,
  payer: "off",
  person_limit: null,
  month_limit: null,
  available: {
    kawave: true,
    own_key: true,
    providers: ["openai", "deepseek"],
  },
  plan: null,
  extra: { left: 0, ends_at: null },
  left: 0,
  request: null,
  how_to_pay: "Bank transfer to the test account",
  key: null,
  usage: {
    starts_at: "2026-11-30T21:00:00Z",
    ends_at: "2026-12-31T21:00:00Z",
    total: 0,
    people: [],
  },
  plans: TEST_PLANS,
  ...over,
})
