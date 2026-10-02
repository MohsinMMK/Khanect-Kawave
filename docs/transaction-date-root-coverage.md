# Transaction date production root coverage

Source map on authorized base 9bedf9c; implemented edits pending compile/DB verification. Every listed root acquires the date guard after idempotency replay and before economic reads/locks. Never put admission only in late ledger insertion.

| File | Root | Boundary |
| --- | --- | --- |
| `opening.rs` | `post_opening` | `post_opening_dated`; bank/control/stock opening; historical cash/card rejected |
| `purchase.rs` | `post_purchase` | `post_purchase_dated`; historical supplier bank/on-account only |
| `sale.rs` | `post_sale_authorized` | `post_sale_authorized_dated`; historical direct bank/on-account only |
| `payments.rs` | `post_money` | dated envelope; four historical bank operations; refunds remain today |
| `payments.rs` | `post_expense` | today only |
| `posting.rs` | `post_accountant_journal` | today only; separate replay canonicalization |
| `payment_credits.rs` | `transition_credit_note` | admit only issue; draft cancel remains metadata |
| `returns.rs` | `post_sale_return` | today only |
| `returns.rs` | `post_purchase_return` | today only |
| `reversal.rs` | `reverse_document` | today only; preserve unwind dependencies |
| `adjustments.rs` | `post_standalone_adjustment` | today only |
| `cash.rs` | `open_session` | nonzero opening guarded; zero-opening metadata does not advance |
| `cash.rs` | `move_cash` | today only |
| `cash.rs` | `close_session` | guard before balances; only financial effects advance |
| `card.rs` | `post_card_settlement` | today only |
| `devices.rs` | `write_off` | today only |
| `stocktakes.rs` | `approve_and_post` | today only |
| `trade_in.rs` | `post_trade_in` | today only; nested sale/purchase inherit |
| `transfers.rs` | `dispatch_transfer` | replay before cursor before location/header/stock |
| `transfers.rs` | `receive_transfer` | same; stock-only leg covered |
| `transfers.rs` | `return_transfer` | same; stock-only leg covered |
| `transfers.rs` | `loss_transfer` | today only; loss GL/stock nested context |
| `purchase_orders.rs` | `receive_purchase_order` | today only; nested purchase context |
| `sales_work.rs` | `fulfill_sales_work_authorized` | today only BEFORE work row; nested accepted-quote sale context |

Shared required-context backstops: ledger post_ledger_with_issue_identity and post_zero_effect_ledger; stock insert_stock_event_with_value and insert_stock_event_no_doc; nested sale post_sale_tx_with_reservation_owner; nested purchase post_purchase_tx_with_accessory_value_overrides; adjustment post_adjustment_document; subledger insert_entry_snapshot/allocate. INSERT triggers enforce every new economic date and parent binding; existing economic facts are untouched.

Metadata excluded: quote create/issue/revise/accept, credit draft create/cancel, fulfillment.rs delivery/pickup lifecycle, warranty claim create/update, catalog/party/profile/settings, transfer create/draft-cancel, stocktake create/count/rebase, reservations and read-only previews. Draft transfer cancellation only transitions draft->cancelled and has no stock/GL branch in this base. Device identifier corrections/release-hold preserve their metadata behavior and do not post a financial/stock event. No historical date support is inferred for these operations.

Nonzero cash-session opening is an additional financial bootstrap effect outside journals and therefore guarded; zero opening remains metadata. Common initialization includes nonzero opening cash so a prior current till cannot falsely be treated as financially empty.

Classify zero-value economic sale/journal shells as economic. Stock-only transfers without document/journal IDs require the same validated context. Fulfillment's financial root is sales_work::fulfill_sales_work_authorized, not fulfillment.rs.

Coverage is a reviewed source matrix plus required tests, not proof of completed runtime validation. Any newly discovered economic writer must be reported and assigned before adding a narrow edit.
