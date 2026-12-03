//! A random shop day: seeded purchases, sales, returns, payments, stock
//! corrections and cancellations on a throwaway database. After every step
//! the books must still agree with themselves and with the stock.
//!
//! Replay one failing run with `KAWAVE_RANDOM_SEED=<seed>`.

use std::collections::BTreeMap;

use rust_decimal::Decimal;
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::domain::adjustments::{
    AdjustmentLineInput, StandaloneAdjustmentRequest, post_standalone_adjustment,
};
use crate::domain::commerce::{AccessoryIntake, AllocationInput, SettlementInput};
use crate::domain::payments::{MoneyRequest, post_customer_receipt, post_supplier_payment_dated};
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::returns::{
    PurchaseReturnRequest, SaleReturnAccessory, SaleReturnRequest, post_purchase_return,
    post_sale_return,
};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::domain::transaction_date::DateInput;
use crate::error::AppError;
use crate::money::{checked_line_amount, money_string, quantity_string};
use crate::test_random::{Dice, seeds};
use crate::test_support::{LIVE_DB, OwnedTestPostgres};

const SEEDS: [u64; 3] = [7, 20_261_114, 0x5EED_CAFE];
const STEPS: usize = 70;
/// Items 0 and 1 are counted in whole pieces; item 2 is sold loose, in
/// fractions, so line totals need rounding.
const ITEMS: [&str; 3] = ["day-piece-a", "day-piece-b", "day-loose"];
const LOOSE: usize = 2;
const CUSTOMERS: [&str; 2] = ["day-customer-a", "day-customer-b"];
const SUPPLIERS: [&str; 2] = ["day-supplier-a", "day-supplier-b"];
const PERIOD: &str = "day-period";

/// A posted sale or purchase of one item that later steps may return or cancel.
struct Trade {
    document: String,
    party: Option<String>,
    item: usize,
    quantity: Decimal,
    returned: Decimal,
    unit_amount: Decimal,
    on_account: bool,
    cancelled: bool,
    /// The step it was posted in.
    step: usize,
}

struct Day {
    pool: PgPool,
    actor: String,
    location: String,
    dice: Dice,
    seed: u64,
    step: usize,
    /// What the test expects to be on the shelf, per item.
    shelf: [Decimal; 3],
    /// The last step in which each item left the shelf.
    last_out: [Option<usize>; 3],
    sales: Vec<Trade>,
    purchases: Vec<Trade>,
    /// Receipts and payments, and stock corrections, that may be cancelled later.
    payments: Vec<String>,
    corrections: Vec<String>,
    done: BTreeMap<&'static str, u32>,
    refused: BTreeMap<&'static str, u32>,
}

fn tender(method: &str, amount: Decimal) -> Vec<SettlementInput> {
    vec![SettlementInput {
        method: method.into(),
        amount: money_string(amount),
        terminal_reference: None,
        cash_session_id: None,
    }]
}

impl Day {
    async fn open(pool: PgPool, seed: u64) -> Self {
        bootstrap_owner(&pool, "owner", "disposable-test-password")
            .await
            .unwrap();
        let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
        sqlx::raw_sql(
            "INSERT INTO accounting_periods (id,name,starts_on,ends_on,status,created_by_user_id)
             VALUES ('day-period','Random day','1900-01-01','2200-12-31','open',
                     (SELECT id FROM users WHERE username='owner'));
             INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
             VALUES ('day-customer-a','Day Customer A',TRUE,FALSE,TRUE),
                    ('day-customer-b','Day Customer B',TRUE,FALSE,TRUE),
                    ('day-supplier-a','Day Supplier A',FALSE,TRUE,TRUE),
                    ('day-supplier-b','Day Supplier B',FALSE,TRUE,TRUE);
             INSERT INTO catalog_base_units (id,name,symbol,is_active)
             VALUES ('day-unit','Piece','pc',TRUE);
             INSERT INTO products (id,name,is_active) VALUES ('day-product','Day Product',TRUE);
             INSERT INTO variants (
                 id,product_id,sku,name,tracking_mode,condition_default,
                 required_identifier_kind,is_active,base_unit_id,base_selling_price
             ) VALUES
               ('day-piece-a','day-product','DAY-A','Piece A','quantity','new',NULL,TRUE,'day-unit',10.00),
               ('day-piece-b','day-product','DAY-B','Piece B','quantity','new',NULL,TRUE,'day-unit',10.00),
               ('day-loose','day-product','DAY-L','Loose','quantity','new',NULL,TRUE,'day-unit',10.00);",
        )
        .execute(&pool)
        .await
        .unwrap();
        let location: String =
            sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id = 1")
                .fetch_one(&pool)
                .await
                .unwrap();
        Self {
            pool,
            actor,
            location,
            dice: Dice::new(seed),
            seed,
            step: 0,
            shelf: [Decimal::ZERO; 3],
            last_out: [None; 3],
            sales: Vec::new(),
            purchases: Vec::new(),
            payments: Vec::new(),
            corrections: Vec::new(),
            done: BTreeMap::new(),
            refused: BTreeMap::new(),
        }
    }

    fn place(&self, action: &str) -> String {
        format!(
            "seed {}, step {}, {action} (replay with KAWAVE_RANDOM_SEED={})",
            self.seed, self.step, self.seed
        )
    }

    fn key(&self, action: &str) -> String {
        format!("day-{}-{}-{action}", self.seed, self.step)
    }

    fn quantity(&mut self, item: usize, most: Decimal) -> Decimal {
        if item == LOOSE {
            let steps = i64::try_from((most * Decimal::from(1000)).trunc()).unwrap();
            Decimal::new(self.dice.between(1, steps.max(1)), 3)
        } else {
            Decimal::from(
                self.dice
                    .between(1, i64::try_from(most.trunc()).unwrap().max(1)),
            )
        }
    }

    // ---- what must always be true -------------------------------------

    /// Everything a refused or replayed action must leave untouched.
    async fn fingerprint(&self) -> String {
        sqlx::query_scalar(
            "SELECT concat_ws('|',
                (SELECT count(*) FROM documents),
                (SELECT count(*) FROM journals),
                (SELECT count(*) FROM journal_lines),
                (SELECT coalesce(sum(debit_amount),0) FROM journal_lines),
                (SELECT count(*) FROM stock_cost_events),
                (SELECT coalesce(sum(quantity),0) FROM stock_cost_events),
                (SELECT coalesce(sum(value_amount),0) FROM stock_cost_events),
                (SELECT count(*) FROM subledger_entries),
                (SELECT coalesce(sum(open_amount),0) FROM subledger_entries),
                (SELECT count(*) FROM allocations),
                (SELECT coalesce(sum(amount),0) FROM allocations))",
        )
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    async fn account_balance(&self, purpose: &str) -> Decimal {
        sqlx::query_scalar(
            "SELECT coalesce(sum(jl.debit_amount - jl.credit_amount),0)
             FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
             WHERE a.account_purpose = $1",
        )
        .bind(purpose)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    async fn open_total(&self, kind: &str) -> Decimal {
        sqlx::query_scalar(
            "SELECT coalesce(sum(open_amount),0) FROM subledger_entries WHERE entry_kind = $1",
        )
        .bind(kind)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    async fn on_shelf(&self, item: usize) -> (Decimal, Decimal) {
        sqlx::query_as(
            "SELECT coalesce(sum(quantity),0), coalesce(sum(value_amount),0)
             FROM stock_cost_events
             WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
        )
        .bind(ITEMS[item])
        .bind(&self.location)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    async fn check_the_books(&self, action: &str) {
        let place = self.place(action);
        let unbalanced: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM (
                 SELECT journal_id FROM journal_lines GROUP BY journal_id
                 HAVING sum(debit_amount) <> sum(credit_amount)
             ) AS uneven",
        )
        .fetch_one(&self.pool)
        .await
        .unwrap();
        assert_eq!(unbalanced, 0, "{place}: a journal does not balance");

        let mut stock_value = Decimal::ZERO;
        for (item, name) in ITEMS.iter().enumerate() {
            let (quantity, value) = self.on_shelf(item).await;
            assert_eq!(quantity, self.shelf[item], "{place}: quantity of {name}");
            assert!(value >= Decimal::ZERO, "{place}: {name} is worth {value}");
            if quantity.is_zero() {
                assert_eq!(value, Decimal::ZERO, "{place}: value left on no {name}");
            }
            stock_value += value;
        }
        let all_stock_value: Decimal = sqlx::query_scalar(
            "SELECT coalesce(sum(value_amount),0) FROM stock_cost_events WHERE device_id IS NULL",
        )
        .fetch_one(&self.pool)
        .await
        .unwrap();
        assert_eq!(
            all_stock_value, stock_value,
            "{place}: stock value outside the shop"
        );
        assert_eq!(
            self.account_balance("inventory_accessory").await,
            stock_value,
            "{place}: the stock account and the stock value differ"
        );
        assert_eq!(
            self.account_balance("ar").await,
            self.open_total("receivable").await,
            "{place}: customers owe a different amount than the ledger says"
        );
        assert_eq!(
            -self.account_balance("ap").await,
            self.open_total("payable").await,
            "{place}: suppliers are owed a different amount than the ledger says"
        );
        let negative_open: i64 =
            sqlx::query_scalar("SELECT count(*) FROM subledger_entries WHERE open_amount < 0")
                .fetch_one(&self.pool)
                .await
                .unwrap();
        assert_eq!(negative_open, 0, "{place}: an open amount went below zero");
    }

    /// Records the outcome. A refusal must have changed nothing.
    async fn settle<T>(
        &mut self,
        action: &'static str,
        before: &str,
        outcome: Result<T, AppError>,
        must_post: bool,
    ) -> Option<T> {
        match outcome {
            Ok(value) => {
                *self.done.entry(action).or_default() += 1;
                Some(value)
            }
            Err(error) => {
                let place = self.place(action);
                assert!(!must_post, "{place}: refused: {error:?}");
                assert!(error.status.is_client_error(), "{place}: {error:?}");
                assert_eq!(
                    self.fingerprint().await,
                    before,
                    "{place}: a refusal changed data"
                );
                *self.refused.entry(action).or_default() += 1;
                None
            }
        }
    }

    // ---- the actions ----------------------------------------------------

    fn purchase_request(
        &self,
        key: String,
        item: usize,
        quantity: Decimal,
        cost: Decimal,
        supplier: &str,
        method: &str,
    ) -> PurchaseRequest {
        PurchaseRequest {
            idempotency_key: key,
            period_id: PERIOD.into(),
            party_id: supplier.into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: ITEMS[item].into(),
                quantity: quantity_string(quantity),
                unit_cost: money_string(cost),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: tender(method, checked_line_amount(quantity, cost).unwrap()),
        }
    }

    async fn buy(&mut self) {
        let item = self.dice.between(0, 2) as usize;
        let quantity = self.quantity(item, Decimal::from(40));
        let cost = self.dice.decimal(1, 99_999, 2);
        let supplier = *self.dice.pick(&SUPPLIERS);
        let on_account = self.dice.chance(60);
        let method = if on_account {
            "on_account"
        } else {
            "bank_transfer"
        };
        let before = self.fingerprint().await;
        let key = self.key("buy");
        let request = self.purchase_request(key.clone(), item, quantity, cost, supplier, method);
        let outcome = post_purchase(&self.pool, &self.actor, request).await;
        let Some(posted) = self.settle("purchase", &before, outcome, true).await else {
            return;
        };
        self.shelf[item] += quantity;
        // Sending the same purchase again must add nothing.
        let after = self.fingerprint().await;
        let request = self.purchase_request(key, item, quantity, cost, supplier, method);
        let again = post_purchase(&self.pool, &self.actor, request)
            .await
            .unwrap();
        assert_eq!(again.id, posted.id, "{}", self.place("purchase replay"));
        assert_eq!(
            self.fingerprint().await,
            after,
            "{}",
            self.place("purchase replay")
        );
        self.purchases.push(Trade {
            document: posted.id,
            party: Some(supplier.into()),
            item,
            quantity,
            returned: Decimal::ZERO,
            unit_amount: cost,
            on_account,
            cancelled: false,
            step: self.step,
        });
    }

    fn sale_request(
        &self,
        key: String,
        item: usize,
        quantity: Decimal,
        price: Decimal,
        customer: Option<&str>,
        settlements: Vec<SettlementInput>,
    ) -> SaleRequest {
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: key,
            period_id: PERIOD.into(),
            party_id: customer.map(str::to_string),
            memo: None,
            discount_amount: None,
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some(ITEMS[item].into()),
                service_id: None,
                quantity: Some(quantity_string(quantity)),
                unit_price: money_string(price),
                pack_version_id: None,
                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements,
            due_on: None,
            payment_terms_days: None,
        }
    }

    async fn sell(&mut self) {
        let Some(item) = self.item_in_stock() else {
            return self.buy().await;
        };
        let quantity = self.quantity(item, self.shelf[item]);
        let price = self.dice.decimal(1, 199_999, 2);
        let total = checked_line_amount(quantity, price).unwrap();
        let on_account = self.dice.chance(50);
        let customer = (on_account || self.dice.chance(50)).then(|| *self.dice.pick(&CUSTOMERS));
        let method = if on_account {
            "on_account"
        } else {
            "bank_transfer"
        };
        let before = self.fingerprint().await;
        let key = self.key("sell");
        let request = self.sale_request(
            key.clone(),
            item,
            quantity,
            price,
            customer,
            tender(method, total),
        );
        let outcome = post_sale(&self.pool, &self.actor, true, request).await;
        let Some(posted) = self.settle("sale", &before, outcome, true).await else {
            return;
        };
        self.shelf[item] -= quantity;
        self.last_out[item] = Some(self.step);
        let after = self.fingerprint().await;
        let request = self.sale_request(
            key.clone(),
            item,
            quantity,
            price,
            customer,
            tender(method, total),
        );
        let again = post_sale(&self.pool, &self.actor, true, request)
            .await
            .unwrap();
        assert_eq!(again.id, posted.id, "{}", self.place("sale replay"));
        // The same key with a different price is a conflict, not a second sale.
        let changed = self.sale_request(
            key,
            item,
            quantity,
            price + Decimal::ONE,
            customer,
            tender(
                method,
                checked_line_amount(quantity, price + Decimal::ONE).unwrap(),
            ),
        );
        let conflict = post_sale(&self.pool, &self.actor, true, changed).await;
        assert!(
            conflict.is_err(),
            "{}",
            self.place("sale replay with a new price")
        );
        assert_eq!(
            self.fingerprint().await,
            after,
            "{}",
            self.place("sale replay")
        );
        self.sales.push(Trade {
            document: posted.id,
            party: customer.map(str::to_string),
            item,
            quantity,
            returned: Decimal::ZERO,
            unit_amount: price,
            on_account,
            cancelled: false,
            step: self.step,
        });
    }

    fn item_in_stock(&mut self) -> Option<usize> {
        let stocked: Vec<usize> = (0..ITEMS.len())
            .filter(|item| self.shelf[*item] >= Decimal::ONE)
            .collect();
        (!stocked.is_empty()).then(|| *self.dice.pick(&stocked))
    }

    /// Selling more than the shelf holds, or paying the wrong total, is refused.
    async fn sell_what_cannot_be_sold(&mut self) {
        let item = self.dice.between(0, 2) as usize;
        let price = self.dice.decimal(1, 9_999, 2);
        let (quantity, paid) = if self.shelf[item] >= Decimal::ONE && self.dice.chance(50) {
            let quantity = Decimal::ONE;
            (quantity, price + Decimal::new(1, 2))
        } else {
            let quantity = self.shelf[item].trunc() + Decimal::from(self.dice.between(1, 5));
            (quantity, checked_line_amount(quantity, price).unwrap())
        };
        let before = self.fingerprint().await;
        let request = self.sale_request(
            self.key("oversell"),
            item,
            quantity,
            price,
            None,
            tender("bank_transfer", paid),
        );
        let outcome = post_sale(&self.pool, &self.actor, true, request).await;
        assert!(
            outcome.is_err(),
            "{}",
            self.place("a sale that must be refused")
        );
        self.settle("refused sale", &before, outcome, false).await;
    }

    async fn customer_returns(&mut self) {
        let candidates: Vec<usize> = (0..self.sales.len())
            .filter(|index| {
                let sale = &self.sales[*index];
                !sale.cancelled && sale.item != LOOSE && sale.returned < sale.quantity
            })
            .collect();
        if candidates.is_empty() {
            return self.sell().await;
        }
        let index = *self.dice.pick(&candidates);
        let (item, left, price, document, on_account) = {
            let sale = &self.sales[index];
            (
                sale.item,
                sale.quantity - sale.returned,
                sale.unit_amount,
                sale.document.clone(),
                sale.on_account,
            )
        };
        let quantity = self.quantity(item, left);
        // Take it off the bill while the bill is big enough, else refund it.
        // One time in six the other way is tried, which may be refused.
        let owed = self.open_amount(&document, "receivable").await;
        let fits_the_bill = on_account && owed >= quantity * price;
        let usual = self.dice.chance(84);
        let method = if fits_the_bill == usual {
            "on_account"
        } else {
            "bank_transfer"
        };
        let before = self.fingerprint().await;
        let outcome = post_sale_return(
            &self.pool,
            &self.actor,
            SaleReturnRequest {
                idempotency_key: self.key("customer-return"),
                period_id: PERIOD.into(),
                original_sale_id: document,
                memo: None,
                devices: None,
                accessories: Some(vec![SaleReturnAccessory {
                    variant_id: ITEMS[item].into(),
                    quantity: quantity_string(quantity),
                    options_key: None,
                }]),
                services: None,
                settlements: tender(method, quantity * price),
            },
        )
        .await;
        if self
            .settle("customer return", &before, outcome, usual)
            .await
            .is_some()
        {
            self.shelf[item] += quantity;
            self.sales[index].returned += quantity;
        }
    }

    async fn return_to_supplier(&mut self) {
        let candidates: Vec<usize> = (0..self.purchases.len())
            .filter(|index| {
                let purchase = &self.purchases[*index];
                !purchase.cancelled
                    && purchase.item != LOOSE
                    && purchase.returned < purchase.quantity
                    && self.shelf[purchase.item] >= Decimal::ONE
            })
            .collect();
        if candidates.is_empty() {
            return self.buy().await;
        }
        let index = *self.dice.pick(&candidates);
        let (item, left, cost, document) = {
            let purchase = &self.purchases[index];
            (
                purchase.item,
                purchase.quantity - purchase.returned,
                purchase.unit_amount,
                purchase.document.clone(),
            )
        };
        let quantity = self.quantity(item, left.min(self.shelf[item]));
        let owed = self.open_amount(&document, "payable").await;
        let fits_the_bill = owed >= quantity * cost;
        let usual = self.dice.chance(84);
        let method = if fits_the_bill == usual {
            "on_account"
        } else {
            "bank_transfer"
        };
        let before = self.fingerprint().await;
        let outcome = post_purchase_return(
            &self.pool,
            &self.actor,
            PurchaseReturnRequest {
                idempotency_key: self.key("supplier-return"),
                period_id: PERIOD.into(),
                original_purchase_id: document,
                memo: None,
                devices: None,
                accessories: Some(vec![SaleReturnAccessory {
                    variant_id: ITEMS[item].into(),
                    quantity: quantity_string(quantity),
                    options_key: None,
                }]),
                settlements: tender(method, quantity * cost),
            },
        )
        .await;
        if self
            .settle("supplier return", &before, outcome, usual)
            .await
            .is_some()
        {
            self.shelf[item] -= quantity;
            self.last_out[item] = Some(self.step);
            self.purchases[index].returned += quantity;
        }
    }

    async fn open_amount(&self, document: &str, kind: &str) -> Decimal {
        sqlx::query_scalar(
            "SELECT coalesce(sum(open_amount),0) FROM subledger_entries
             WHERE document_id = $1 AND entry_kind = $2",
        )
        .bind(document)
        .bind(kind)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    /// A customer pays, or the shop pays a supplier, part or all of one bill.
    /// One time in five the payment is for more than the bill and is refused.
    async fn pay(&mut self, customer_side: bool) {
        let (action, kind): (&'static str, &str) = if customer_side {
            ("customer payment", "receivable")
        } else {
            ("supplier payment", "payable")
        };
        let trades = if customer_side {
            &self.sales
        } else {
            &self.purchases
        };
        let mut bill = None;
        for trade in trades
            .iter()
            .filter(|trade| trade.on_account && !trade.cancelled)
        {
            let open = self.open_amount(&trade.document, kind).await;
            if open > Decimal::ZERO {
                bill = Some((trade.document.clone(), trade.party.clone().unwrap(), open));
                if self.dice.chance(50) {
                    break;
                }
            }
        }
        let Some((document, party, open)) = bill else {
            return if customer_side {
                self.sell().await
            } else {
                self.buy().await
            };
        };
        let too_much = self.dice.chance(20);
        let amount = if too_much {
            open + Decimal::new(1, 2)
        } else {
            let cents = i64::try_from(open * Decimal::ONE_HUNDRED).unwrap();
            Decimal::new(self.dice.between(1, cents), 2)
        };
        let request = MoneyRequest {
            commission_amount: None,
            idempotency_key: self.key("pay"),
            period_id: PERIOD.into(),
            party_id: party,
            memo: None,
            settlements: tender("bank_transfer", amount),
            allocations: Some(vec![AllocationInput {
                document_id: document.clone(),
                amount: money_string(amount),
            }]),
        };
        let before = self.fingerprint().await;
        let outcome = if customer_side {
            post_customer_receipt(&self.pool, &self.actor, request).await
        } else {
            post_supplier_payment_dated(&self.pool, &self.actor, request, DateInput::default())
                .await
        };
        if too_much {
            assert!(
                outcome.is_err(),
                "{}",
                self.place("paying more than the bill")
            );
        }
        if let Some(posted) = self.settle(action, &before, outcome, !too_much).await {
            assert_eq!(
                self.open_amount(&document, kind).await,
                open - amount,
                "{}",
                self.place(action)
            );
            self.payments.push(posted.id);
        }
    }

    async fn correct_stock(&mut self) {
        let item = self.dice.between(0, 2) as usize;
        let found = self.shelf[item] < Decimal::ONE || self.dice.chance(50);
        let quantity = if found {
            self.quantity(item, Decimal::from(10))
        } else {
            self.quantity(item, self.shelf[item])
        };
        let before = self.fingerprint().await;
        let outcome = post_standalone_adjustment(
            &self.pool,
            &self.actor,
            StandaloneAdjustmentRequest {
                idempotency_key: self.key("correct"),
                period_id: PERIOD.into(),
                location_id: None,
                reason_code: if found { "found_stock" } else { "damage" }.into(),
                note: None,
                lines: vec![AdjustmentLineInput {
                    variant_id: ITEMS[item].into(),
                    device_id: None,
                    quantity_change: quantity_string(if found { quantity } else { -quantity }),
                    unit_cost: found.then(|| money_string(self.dice.decimal(1, 99_999, 2))),
                    supplier_lot_code: None,
                    expiry_date: None,
                    supplier_id: None,
                    shortage_lots: None,
                }],
            },
        )
        .await;
        if let Some(posted) = self
            .settle("stock correction", &before, outcome, true)
            .await
        {
            self.shelf[item] += if found { quantity } else { -quantity };
            if !found {
                self.last_out[item] = Some(self.step);
            }
            self.corrections.push(posted.document_id);
        }
    }

    /// True when nothing has been returned or paid against the trade and, for
    /// a purchase, none of that item has left the shelf since it arrived.
    async fn untouched(&self, trade: &Trade, sale_side: bool) -> bool {
        if !trade.returned.is_zero() {
            return false;
        }
        if !sale_side && self.last_out[trade.item].is_some_and(|out| out >= trade.step) {
            return false;
        }
        let kind = if sale_side { "receivable" } else { "payable" };
        let total = checked_line_amount(trade.quantity, trade.unit_amount).unwrap();
        !trade.on_account || self.open_amount(&trade.document, kind).await == total
    }

    /// Cancelling an untouched sale or purchase must go through and move the
    /// stock back by exactly what it moved. A touched one may be refused.
    async fn cancel(&mut self) {
        let before = self.fingerprint().await;
        let choice = self.dice.between(0, 3);
        let request = ReverseRequest {
            idempotency_key: self.key("cancel"),
            period_id: PERIOD.into(),
            memo: Some("Random day cancellation".into()),
        };
        if choice >= 2 {
            let action = if choice == 2 {
                "cancel payment"
            } else {
                "cancel stock correction"
            };
            let count = if choice == 2 {
                self.payments.len()
            } else {
                self.corrections.len()
            };
            if count == 0 {
                return;
            }
            let index = self.dice.between(0, count as i64 - 1) as usize;
            let document = if choice == 2 {
                self.payments.remove(index)
            } else {
                self.corrections.remove(index)
            };
            let outcome = reverse_document(&self.pool, &self.actor, &document, request).await;
            if self.settle(action, &before, outcome, false).await.is_some() {
                // A cancelled stock correction moves stock; read the shelf again.
                for item in 0..ITEMS.len() {
                    let now = self.on_shelf(item).await.0;
                    if now < self.shelf[item] {
                        self.last_out[item] = Some(self.step);
                    }
                    self.shelf[item] = now;
                }
            }
            return;
        }
        let sale_side = choice == 1;
        let trades = if sale_side {
            &self.sales
        } else {
            &self.purchases
        };
        let mut candidates: Vec<usize> = (0..trades.len())
            .filter(|index| !trades[*index].cancelled)
            .collect();
        let mut clean = Vec::new();
        for index in &candidates {
            if self.untouched(&trades[*index], sale_side).await {
                clean.push(*index);
            }
        }
        // Mostly cancel an untouched one; sometimes try one that may be refused.
        let must_post = !clean.is_empty() && self.dice.chance(75);
        if must_post {
            candidates = clean;
        }
        if candidates.is_empty() {
            return;
        }
        let index = *self.dice.pick(&candidates);
        let trades = if sale_side {
            &self.sales
        } else {
            &self.purchases
        };
        let (document, item, quantity, returned) = {
            let trade = &trades[index];
            (
                trade.document.clone(),
                trade.item,
                trade.quantity,
                trade.returned,
            )
        };
        let outcome = reverse_document(&self.pool, &self.actor, &document, request).await;
        let action = if sale_side {
            "cancel sale"
        } else {
            "cancel purchase"
        };
        if self
            .settle(action, &before, outcome, must_post)
            .await
            .is_some()
        {
            let moved = quantity - returned;
            if sale_side {
                self.shelf[item] += moved;
                self.sales[index].cancelled = true;
            } else {
                self.shelf[item] -= moved;
                self.last_out[item] = Some(self.step);
                self.purchases[index].cancelled = true;
            }
        }
    }

    async fn run(&mut self) {
        for step in 0..STEPS {
            self.step = step;
            let action = match self.dice.between(1, 100) {
                1..=20 => "buy",
                21..=45 => "sell",
                46..=53 => "refused sale",
                54..=63 => "customer return",
                64..=70 => "supplier return",
                71..=79 => "customer payment",
                80..=86 => "supplier payment",
                87..=91 => "stock correction",
                _ => "cancel",
            };
            match action {
                "buy" => self.buy().await,
                "sell" => self.sell().await,
                "refused sale" => self.sell_what_cannot_be_sold().await,
                "customer return" => self.customer_returns().await,
                "supplier return" => self.return_to_supplier().await,
                "customer payment" => self.pay(true).await,
                "supplier payment" => self.pay(false).await,
                "stock correction" => self.correct_stock().await,
                _ => self.cancel().await,
            }
            self.check_the_books(action).await;
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_random_shop_day_keeps_books_and_stock_in_agreement() {
    let _guard = LIVE_DB.lock().await;
    let mut done: BTreeMap<&'static str, u32> = BTreeMap::new();
    let mut refused: BTreeMap<&'static str, u32> = BTreeMap::new();
    let seeds = seeds(&SEEDS);
    for seed in &seeds {
        let postgres = OwnedTestPostgres::spawn();
        let (_, pool) = postgres.router().await;
        let mut day = Day::open(pool, *seed).await;
        day.run().await;
        for (action, count) in &day.done {
            *done.entry(*action).or_default() += count;
        }
        for (action, count) in &day.refused {
            *refused.entry(*action).or_default() += count;
        }
    }
    println!("random shop day posted {done:?}, refused {refused:?}");
    if seeds.len() == SEEDS.len() {
        // The fixed seeds must really exercise every kind of action.
        for action in [
            "purchase",
            "sale",
            "customer return",
            "supplier return",
            "customer payment",
            "supplier payment",
            "stock correction",
            "cancel sale",
            "cancel purchase",
        ] {
            assert!(
                done.get(action).copied().unwrap_or(0) > 0,
                "no {action} was posted"
            );
        }
        for action in ["refused sale", "customer payment", "supplier payment"] {
            assert!(
                refused.get(action).copied().unwrap_or(0) > 0,
                "no {action} was refused"
            );
        }
    }
}
