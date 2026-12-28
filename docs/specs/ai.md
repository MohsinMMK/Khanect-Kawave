# AI answers: who pays, limits, look-ups and the answer stream

Governs: which AI answers a shop's agents and who pays for it, Kawave AI plans, payments and questions, a shop's own key, what an answer may look up, what leaves the server, the answer stream and every stop.
Implemented in: `backend/src/ai/` (`mod.rs` config and state, `models.rs`, `settings.rs`, `ledger.rs`, `keys.rs`, `plans.rs`, `notices.rs`, `names.rs`, `lookups.rs`, `run.rs`), `backend/src/domain/agents.rs`, `backend/src/http/ai.rs`, `backend/src/http/agents.rs`, `backend/src/auth/console/ai.rs`, `backend/src/http/console_ai.rs`, `backend/src/domain/plan_limits.rs` and `backend/src/auth/console/plans.rs` (questions in the shop's plan), control migrations 0026 and 0027; `frontend/src/features/ai/`, `frontend/src/features/agents/`, `frontend/src/features/console/console-ai.tsx`.
Related: [platform](platform.md), [api](../api.md), [policies](../policies.md), [development: environment variables](../development.md#environment-variables), [operations](../operations.md)

## Who pays

Each shop has one payer, kept in `ai_settings.payer`:

| Payer | Answers come from | Paid by |
| --- | --- | --- |
| `off` (default) | nothing; a question is refused | nobody |
| `kawave` | Kawave's key in the server environment | the shop, to Kawave: the questions in its shop plan, or a separate AI plan |
| `own_key` | the shop's own key for one provider (`openai` or `deepseek`) | the shop, to that provider; works on every shop plan, with no number of questions from Kawave |

- The payer is read once when a question is taken and never changes for that question. **Nothing ever falls back** from a shop's own key to Kawave's key, or the other way.
- `resolve_payer(shop, person)` is the only place that decides it, so a payer that belongs to one person can be added later. Signing in with a ChatGPT or Claude account is not offered: the providers do not open that to hosted apps without their approval ([backlog](../status.md#open-backlog)).
- The owner alone reads and changes these settings (role `owner`; no separate capability). Changing the payer and adding, replacing or removing a key need the current password or a Google confirmation ([step-up](platform.md#roles-and-capabilities)). Choosing limits does not.
- The shop key of every table is the managed `business_id`, or `legacy-public` for the original shop. A connection whose shop cannot be named has no AI. The original shop has no row in the Console's shop list, so a payment cannot be recorded for it: there Kawave AI is not offered (`available.kawave` is false, a request answers `ai_paused`, and it is left out of the Console's AI list) and only an own key works.

## Questions and allowances

- One question is one message a person sends. Only an **answered** question counts; a failed one is given back.
- An allowance is a number of questions with a start and an end. A paid plan of 1, 6 or 12 months gives one allowance per month; month *n* starts at the plan's start + *n* months, always counted from the first start (a plan bought on the 31st resets on the last day of a short month and on the 31st again after it). Unused questions do not roll over.
- Extra questions are one allowance of 12 months. A gift from Kawave is one allowance with its own end.
- A question takes from the questions in the shop's plan first, then from the active AI plan month that ends soonest, then from a gift, then from extra questions. Extra questions and gifts work without a plan.
- Paying again while a plan runs starts the new term when that plan ends, after any terms that already join it without a gap; with no plan running it starts now. The operator may also start it at once.
- At zero only AI answers stop. Nothing else in the shop changes.
- Limits the owner may set: most questions one person asks in a period, and, with an own key, most questions the shop asks in a month. The period is the month of the running AI plan for `kawave`, and the calendar month in the shop's time zone for `own_key` and for a shop with only included questions.
- A chat holds 200 messages, questions and answers together; a full one says to start a new chat. A person's searches through their chats are limited to 90 a minute (each page of results is one) and 3 seconds each.
- Fixed protection: one question at a time in a chat, 2 at a time per person, 3 per shop, 8 on the server, 30 taken per person in 10 minutes whatever became of them, and a daily ceiling (UTC day) for all shops together on Kawave's key that the operator sets. Failed and stopped questions count towards the last two.

### Questions in the shop's plan

Each shop plan ([Plans and limits](platform.md#plans-and-limits)) includes `ai_questions_per_month` Kawave AI questions: 0 for none, at most 100,000, never "no limit". An operator types it in Console › Plans; every plan starts at 0.

- They are for the calendar month in the shop's time zone, start full each month and do not roll over. The owner switches them on by choosing Kawave AI; the payer stays `off` until then.
- The number is always the one of the plan in force. A new number, plan or trial end counts at once, and what was used this month stays used. The stored allowance (`source` `included`) only counts use: it is written with the first question of the month. Moving the shop to another time zone never gives a second month.
- A shop whose plan includes questions is offered extra packs only: `plans` leaves the AI plans out and a request for one is 404. AI plans are for shops whose plan includes none. One already paid for goes on beside the included questions, and its end is not announced.
- When a trial ends this month and the default plan has none, `resets_at` is null.
- The original shop has no shop plan, so nothing is included.

### The ledger

`ai_usage` has one row per attempt: `held`, then exactly once `answered` or `released`.

1. **Take.** In one shop transaction: chat row lock, every check below, `ai_settings` row lock, then the question and its `held` row are written together. A refusal writes nothing.
2. **Ask.** A task of its own, outside any transaction and holding no connection. Closing the page does not stop it.
3. **Finish.** In one shop transaction: chat row lock, the answer is written and `held` becomes `answered` with tokens and cost. Both or neither.
4. **Give back.** Any failure, a time-out, an empty answer, a chat cleared, or a person who may no longer use agents: whatever was already shown is dropped and `held` becomes `released` with its stop code. Both changes are conditional on `held`, so a late finish and the sweep cannot both count.

The minute sweep releases rows held for more than 5 minutes (an answer is cut off at 2 minutes). Startup releases every held row: the server is one process, so nobody is still answering.

Lock order everywhere: chat row, then `ai_settings`, then plan, payment, allowance and usage rows. A question on Kawave AI locks `ai_service` last, right before the daily count and its own row, so a refused question never makes another shop wait.

## Control migrations 0026 and 0027

0027 adds `console_plans.ai_questions_per_month` and the `included` source. All in `kawave_control`, so a shop's export never holds a key.

| Table | Holds |
| --- | --- |
| `ai_service` | one row: `paused`, `how_to_pay` (text owners read), `daily_questions`, `version` |
| `ai_plans` | `kind` `plan` or `extra`, name, `questions` (a month, or once for extra), currency, `price_1`, `price_6`, `price_12` (null: not offered; extra uses `price_1`), `offered`, `position`, `version` |
| `ai_settings` | one row per shop: `payer`, `person_limit`, `month_limit`, `version`, who and when |
| `ai_requests` | an owner's request to pay: plan, months, price shown, a payment code such as `AI-1042`, `open`, `paid` or `cancelled`; one open per shop |
| `ai_payments` | append-only: shop, kind (`plan`, `extra`, `reversal`), plan, months, questions, amount, currency, method, reference, received date, request, operator, `reverses_payment_id` |
| `ai_allowances` | `source` (`plan`, `extra`, `gift`, `included`; one `included` a month), questions, start, end, payment, `cancelled_at` |
| `ai_usage` | shop, allowance, payer, provider, model, person, agent, chat, question id, status, stop code, look-ups used, tokens (in, cached, out), cost in millionths of a US dollar, times |
| `ai_keys` | one per shop: provider, sealed key, last four characters, who, when, last check, `ok`, `refused` or `no_credit` |
| `ai_notices` | which owner emails were already queued |

- A mistyped payment is corrected with a reversal, which cancels its allowances from that moment. Terms paid after it that have not started move forward, so a shop is never left with a paid plan that starts later than it should: their months are cancelled and given again, counted from the running plan's first start, or from now when none runs. A payment is never changed or deleted; a payment is reversed once; a reversal cannot be reversed.
- Usage keeps no question or answer text.

## A shop's own key

- Sealed with AES-256-GCM under `KHANECT_AI_SEAL_KEY`, bound to `business:<id>:ai:<provider>`, so a copied row does not open for another shop. Without that variable own keys are refused (`ai_own_key_unavailable`); a key is never stored unsealed.
- A new key is tried once with the provider before it is saved: a one-word request, not a list of models, so a restricted key works. 5 tries per shop in 10 minutes.
- No route returns a key. The owner sees the last four characters, who added it, when, and the last check.
- Removing a key deletes the row, and turns the payer `off` when it was `own_key`. Closing a shop deletes its key and cancels its open request. A saved key that no longer opens (the sealing key was lost or changed) reads as `refused`; its row is not changed, so the right sealing key brings it back.
- The provider addresses are fixed. `KHANECT_AI_OPENAI_URL` and `KHANECT_AI_DEEPSEEK_URL` accept only the official host over https, or a loopback address for tests.

## What an answer may look up

| Look-up | Agent area | Who | Same figures as |
| --- | --- | --- | --- |
| `sales_today` | `sales` | owner, accountant, cashier roles | Home |
| `sales_by_day` (up to 31 days, one row a day) | `sales` | as the daily sales report | the daily sales report; tips are in it, which Home leaves out |
| `who_owes` (a name or part of one, overdue only) | `money` | owner, accountant, cashier roles | money owed to the shop |
| `what_we_owe` | `purchases` | owner, accountant roles | money the shop owes |
| `low_stock` | `stock` | owner, accountant roles | Reorder planning; only items with a reorder rule |

- A look-up is offered only when the agent's `can_read` holds its area **and** the person asking passes the gate of the screen it mirrors. A look-up the person may not use is not mentioned to the AI; if it asks for one anyway it is told "not available". Kitchen and Housekeeping have none.
- Each runs in its own `READ ONLY` transaction with a 5 second limit and returns at most 20 rows with the full count and total (`sales_by_day`: one row a day). An answer uses at most 4 rounds and 8 look-ups, and a shop's answers use at most two database reads at once.
- `who_owes` by name looks for the whole display name, then the legal name, then the contact person, then part of a name. The answer says which one matched (`matched_by`) and how many names were found (`names_found`); a known party with nothing open is 0, an unknown name is "not found".
- The app suggests only questions one of these look-ups answers, whose area the agent may read and whose figures the person's job may see (`agent-suggestions.ts`).
- Agents read. No look-up, route or instruction lets an answer change a record, post or send.

## What leaves the server

Sent to the AI: the question, up to 10 earlier messages of the same chat, the agent's name, job, tone, instructions and "always know" text, today's date, the currency, and the rows the look-ups return. Never: the shop's name, staff names, ids, phone numbers or email addresses from records. `store: false` is set where the provider has it.

Names are replaced before anything is sent and put back in the answer:

- Customer and supplier names in look-up rows become codes such as `[[C1]]`.
- In typed text (the question, earlier messages, instructions and the "always know" text), whole names of the shop's customers and suppliers (display, legal and contact name), email addresses and numbers of 8 or more digits become codes. Letters are compared without case, accents or Arabic vowel marks. Dates, times and amounts stay, also beside each other or beside such a number. The same writing of a number always gets the same code, so each code gives back exactly what was typed.
- A name that fits several parties gets one code that means all of them, so the answer never picks a person by chance. Names that overlap are all hidden. Two parties with exactly the same display name cannot be told apart. A name nobody saved can hold one that is: "وسام حسن" reads as "and" and the customer "سام حسن".
- Earlier answers are hidden again before they are sent as earlier text, also with names that have changed since.
- Text that already looks like a code is changed before it is sent (`[[C1]]` becomes `((C1))`), so nobody can borrow a name. Names are read once per question, up to 200,000 customers and suppliers; past that the question fails and is given back, rather than sending names.
- **Not covered**, so sent as typed:
  - part of a name, a nickname, another spelling, or the words of a name in another order;
  - a name of one or two letters, a name with no letter in it, and a one-word name that is also an everyday word ("Cash") when typed in small letters;
  - a one-word Arabic name of up to three letters with a prefix joined to it, any name behind a joined "ك" ("like"), and any name that touches other letters;
  - a name split by a new line, the end of a sentence or a list sign;
  - numbers of up to 7 digits, longer ones split by letters, a new line, a table cell, a comma or a full stop with a space, digits written exactly like a date, time or amount, and numbers in words;
  - email addresses without the @ sign or split by a new line, the part of one in quotes or brackets, web addresses, and any other private detail a person types.
- Some ordinary words are hidden too: a word that is also a customer's name ("Rose"), an invoice number of 8 digits, plain figures side by side ("1500-2000"), or a date written with spaces beside a phone number. The answer shows the real words.

Item names and amounts are sent as they are.

Provider error text is never logged, stored or shown; only its stable code decides the stop. Rig's own log events are off whatever `RUST_LOG` says. Keys have no `Debug` output.

## Routes

Chat routes keep their checks ([platform](platform.md#roles-and-capabilities)).

| Route | Behaviour |
| --- | --- |
| `POST /api/agent-chats` `{agent_id, text, idempotency_key}` | 201 `{chat, messages:[question], answer}`; a replay answers 200 with the chat as it is now |
| `POST /api/agent-chats/{id}/messages` `{text, idempotency_key}` | 200 `{chat, messages:[question], answer}`; a replay returns that question, its answer if any, and `answer` |
| `GET /api/agent-chats/{id}` | `{chat, messages, answer}` |
| `GET /api/agent-chats/{id}/answer/{question_id}` | server-sent events, below |
| `POST /api/agent-chats/{id}/answer/{question_id}/retry` `{}` | asks the same saved question again; 200 `{answer}`. Only for the chat's last message with no answer |
| `POST /api/agent-chats/{id}/answer/{question_id}/stop` `{}` | stops it; 200 `{answer}`. Text already written is saved and counted; nothing written is given back |

`answer` is null, or the state of the last question: `{question_id, state: "writing"}` or `{question_id, state: "failed", code}`. `idempotency_key` is required. An assistant message has `lookups: [name]`. Every answer of these routes with `chat`, and the `done` event, also has `low`: `null`, or for an owner on Kawave AI with 20% or less of the questions left, `{left, resets_at}`.

A new message is allowed after a failed one. Then the failed question stays as it is and is sent as earlier text.

### Answer events

`ready` `{}` → any number of `lookup` `{id, name, state: "running"|"done"}` and `text` `{text}` (an addition) → one of `done` `{message, chat, low}` or `failed` `{code}`; then the stream ends. A reader who connects late first gets everything so far. A comment is sent every 15 seconds. If this process is not writing that question, the stream answers from the saved state. `text` never holds part of a code. `done` can come up to 10 seconds after the last text.

An answer is at most 4,000 characters. A longer one, or one the AI provider cuts after it wrote something, ends with one fixed sentence in English or Arabic that says it was cut short, and counts as answered; one cut before its last round wrote a word fails with `ai_empty`. Tokens and cost are null when the provider did not report them.

### Owner settings

| Route | Behaviour |
| --- | --- |
| `GET /api/ai` | the whole page, below |
| `PUT /api/ai/settings` `{payer, person_limit, month_limit, expected_version, current_password?, google_confirmation?}` | 200 the page. The proof is needed when `payer` changes. `own_key` without a key: `ai_no_key` |
| `POST /api/ai/requests` `{plan_id, months, idempotency_key}` | 201 the page (200 on a replay); extra questions send `months: 1`; replaces an open request; does not change the payer or start anything |
| `POST /api/ai/requests/{id}/cancel` `{}` | 200 the page |
| `PUT /api/ai/key` `{provider, key, current_password?, google_confirmation?}` | tries, seals and saves it and sets the payer `own_key`; 200 the page |
| `POST /api/ai/key/check` `{}` | tries the saved key; 200 the page |
| `POST /api/ai/key/remove` `{current_password?, google_confirmation?}` | 200 the page |

The page:

```
{ version, payer, person_limit, month_limit,
  available: { kawave: bool, own_key: bool, providers: ["openai","deepseek"] },
  included: null | { plan_name, questions, used, resets_at, ends_at },   // the shop's own plan; resets_at null when none follow
  plan: null | { name, months, starts_at, ends_at, resets_at, questions, used, state: "active"|"ending"|"ended", next_starts_at },
  extra: { left, ends_at },            // gifts and extra questions together; ends_at of the soonest
  left: int,                           // all questions left now on Kawave AI
  request: null | { id, code, kind, plan_name, months, questions, amount, currency, requested_at },
  how_to_pay: text,
  key: null | { provider, last_four, added_by, added_at, checked_at, status },
  usage: { starts_at, ends_at, total, people: [{ name, questions }] },
  plans: [{ id, kind, name, questions, currency, price_1, price_6, price_12 }] }
```

`ending` is 14 days or less with no later term paid. `ended` stays for 90 days. Plan months follow the shop's time zone. `available.kawave` needs Kawave's key and the service not paused. Amounts are decimal strings.

### Stops

Every code is a definite refusal: nothing was saved or counted, and the typed text stays in the box. `error.details` has `{owner: bool}`; only an owner reads why, others get `owner: false` and read that AI is not on or to ask the owner. The person limit, a pending answer and busy are told to everyone.

| Code | Status | When |
| --- | --- | --- |
| `ai_off` | 409 | payer `off` |
| `ai_paused` | 503 | Kawave AI is not set up on this server, or is paused, or the daily ceiling is reached |
| `ai_plan_ended` | 409 | no allowance is running and one has ended |
| `ai_no_plan` | 409 | payer `kawave`, the shop's plan includes none and nothing was ever paid or given |
| `ai_limit_reached` | 409 | all questions of the running allowances are used; details `resets_at`, null when nothing follows |
| `ai_person_limit` | 409 | the person's own limit; details `resets_at` |
| `ai_month_limit` | 409 | the shop's own-key limit; details `resets_at` |
| `ai_key_problem` | 409 | the saved key was refused or has no credit; details `status` |
| `ai_answer_pending` | 409 | the chat's last question is still being answered |
| `chat_full` | 409 | the chat has no room for a question and its answer; retrying its last question still works |
| `ai_busy` | 429 | 2 per person, 3 per shop, 8 on the server, 30 in 10 minutes, or 60 requests in a minute by one person (refused and repeated ones included) |

A question taken but not answered has a stop code in `answer.code` or `failed`: `ai_key_refused`, `ai_key_no_credit` (own key; both also mark the saved key), `ai_service_down`, `ai_too_slow`, `ai_empty`, `ai_interrupted` (the server restarted, or the question was held over 5 minutes), `ai_stopped`. Trouble with Kawave's own key is always `ai_service_down` to the shop and an error in the log.

Own-key form refusals (422): `ai_key_refused`, `ai_key_no_credit`, `ai_key_unreachable` (503), `ai_own_key_unavailable` (409), `ai_no_key` (409).

## Console

Any operator reads; every change is super-admin only and follows the [Console write pattern](platform.md#every-change).

| Route | Behaviour |
| --- | --- |
| `GET /api/console/ai` | `{service:{paused, how_to_pay, daily_questions, version, kawave_key_set, seal_key_set, asked_today}, plans, requests, shops, month:{questions, cost_micros}}`. A shop row: `business_id, shop_name, payer, plan_name, months, starts_at, ends_at, left, questions, status` (`active`, `ending`, `ended`, `own_key`, `waiting`, `included`, `none`; `included` is a shop on its plan's questions with no AI plan running). Month totals use the UTC month; the cost counts only questions on Kawave's key |
| `PUT /api/console/ai/service` | `{paused, how_to_pay, daily_questions, expected_version}` |
| `POST /api/console/ai/plans`, `PATCH /api/console/ai/plans/{id}` | add or change a plan or extra pack. Changing one never changes what was already paid for |
| `GET /api/console/shops/{id}/ai` | payer, time zone, `included` (`{plan_name, questions, used}` or null), allowances, payments, request, this month's questions and cost; never a key |
| `POST /api/console/shops/{id}/ai/payments` | `{plan_id, months, amount, currency, method, reference, received_on, request_id?, start: "after_current"\|"now"}`; gives the allowances, marks the request paid, and turns the payer `kawave` when it is `off`. `method` is `bank_transfer`, `cash`, `card` or `other`. An extra pack sends `months: 1` and starts now. `request_id` may come with another plan or length of the same kind; another kind is 400. A closed shop accepts only reversals |
| `POST /api/console/shops/{id}/ai/payments/{payment_id}/reverse` | adds the reversal, as a negative amount; `{payment_id, reverses_payment_id, moved: [{payment_id, starts_at, ends_at}]}` |
| `POST /api/console/shops/{id}/ai/gift` | `{questions, days}`: 1 to 100,000 questions for 1 to 366 days |

Kawave's key is set in the server environment only, as `KHANECT_AI_OPENAI_KEY`; no route reads, returns or accepts it.

## Emails to owners

Queued once each, in English, only when email is on and within 7 days of the event; plan emails only while the payer is `kawave`. A reversal or a gift sends none: payment recorded; plan ends in 14 and in 3 days with no later term; plan ended; 80% and 100% of a plan month, or of the month's included questions, used (told again when the plan's number changes; not while an AI plan runs beside them). A shop whose plan includes questions gets none about a plan ending. Own-key shops get one when a key stops working, again only after it has worked.

## Models

`KHANECT_AI_OPENAI_MODEL` and `KHANECT_AI_DEEPSEEK_MODEL` name the model (defaults `gpt-6-luna` and `deepseek-flash`). An agent's Fast, Balanced and Thorough choose how long that model thinks (low, medium, high; DeepSeek has no medium, so Balanced is high there), not a dearer model. OpenAI also gets a hashed id of the person, so misuse can be traced without naming anyone. An answer is at most 4,000 characters.
