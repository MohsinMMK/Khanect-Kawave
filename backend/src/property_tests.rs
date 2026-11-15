//! Randomised checks of the money and stock-cost maths. No database.
//!
//! Each test draws thousands of amounts from a seed and checks a rule that
//! must hold for every one of them, at 0, 2 and 3 decimal currencies.

use rust_decimal::Decimal;

use crate::domain::cost::{accessory_issue_value, moving_weighted_average};
use crate::money::{
    MoneyError, checked_line_amount, checked_percent_amount, minor_unit, money_string, parse_money,
    round_money, with_scale,
};
use crate::test_random::{Dice, seeds};

const SEEDS: [u64; 3] = [1, 20_261_114, 0xC0FF_EE00];
const SCALES: [u32; 3] = [0, 2, 3];
const ROUNDS: usize = 2_000;

/// Runs `check` for every seed at every currency scale.
async fn for_every_seed_and_scale(check: impl Fn(&mut Dice, u32, &str)) {
    for seed in seeds(&SEEDS) {
        for scale in SCALES {
            with_scale(scale, async {
                let mut dice = Dice::new(seed);
                check(&mut dice, scale, &format!("seed {seed}, {scale} decimals"));
            })
            .await;
        }
    }
}

fn half_unit() -> Decimal {
    minor_unit() / Decimal::TWO
}

#[tokio::test]
async fn money_text_reads_back_as_the_same_amount() {
    for_every_seed_and_scale(|dice, scale, run| {
        for _ in 0..ROUNDS {
            let amount = dice.decimal(-999_999_999_999, 999_999_999_999, scale);
            let text = money_string(amount);
            let decimals = text.split_once('.').map_or(0, |(_, part)| part.len());
            assert_eq!(decimals, scale as usize, "{run}: {text}");
            assert_eq!(parse_money(&text), Ok(amount), "{run}: {text}");
        }
    })
    .await;
}

#[tokio::test]
async fn an_amount_with_too_many_decimals_is_refused_not_rounded() {
    for_every_seed_and_scale(|dice, scale, run| {
        for _ in 0..ROUNDS {
            let mut units = dice.between(-9_999_999, 9_999_999);
            if units % 10 == 0 {
                units += 1;
            }
            let text = Decimal::new(units, scale + 1).to_string();
            assert_eq!(
                parse_money(&text),
                Err(MoneyError::Scale(scale)),
                "{run}: {text}"
            );
        }
    })
    .await;
}

#[tokio::test]
async fn rounding_is_nearest_stable_and_the_same_for_both_signs() {
    for_every_seed_and_scale(|dice, scale, run| {
        for _ in 0..ROUNDS {
            let exact = dice.decimal(-9_999_999_999, 9_999_999_999, scale + 3);
            let rounded = round_money(exact);
            assert!(
                (rounded - exact).abs() <= half_unit(),
                "{run}: {exact} -> {rounded}"
            );
            assert_eq!(round_money(rounded), rounded, "{run}: {exact}");
            assert_eq!(round_money(-exact), -rounded, "{run}: {exact}");
            // A tie goes away from zero.
            let tie = dice.decimal(0, 9_999_999, scale) + half_unit();
            assert_eq!(round_money(tie), tie + half_unit(), "{run}: {tie}");
            assert_eq!(round_money(-tie), -tie - half_unit(), "{run}: -{tie}");
        }
    })
    .await;
}

#[tokio::test]
async fn a_line_total_is_the_exact_product_rounded_once() {
    for_every_seed_and_scale(|dice, scale, run| {
        for _ in 0..ROUNDS {
            let quantity = dice.decimal(1, 99_999_999, 4);
            let price = dice.decimal(0, 99_999_999, scale);
            let total = checked_line_amount(quantity, price).expect("fits");
            assert!(
                (total - quantity * price).abs() <= half_unit(),
                "{run}: {quantity} x {price} = {total}"
            );
            assert!(total >= Decimal::ZERO, "{run}: {quantity} x {price}");
            // One whole unit costs exactly its price.
            assert_eq!(
                checked_line_amount(Decimal::ONE, price),
                Some(price),
                "{run}"
            );
        }
    })
    .await;
}

#[tokio::test]
async fn a_percent_stays_inside_its_base_and_grows_with_the_percent() {
    for_every_seed_and_scale(|dice, scale, run| {
        for _ in 0..ROUNDS {
            let base = dice.decimal(0, 999_999_999, scale);
            let low = dice.decimal(0, 10_000, 2);
            let high = dice.decimal(0, 10_000, 2).max(low);
            let low_amount = checked_percent_amount(base, low).expect("fits");
            let high_amount = checked_percent_amount(base, high).expect("fits");
            assert!(
                low_amount <= high_amount,
                "{run}: {base} at {low}% and {high}%"
            );
            assert!(
                Decimal::ZERO <= low_amount && high_amount <= base,
                "{run}: {base} at {low}% and {high}%"
            );
            assert_eq!(
                checked_percent_amount(base, Decimal::ZERO),
                Some(Decimal::ZERO)
            );
            assert_eq!(
                checked_percent_amount(base, Decimal::ONE_HUNDRED),
                Some(base)
            );
        }
    })
    .await;
}

/// One item's stock at one location, moved the way the posting code moves it.
#[tokio::test]
async fn stock_value_is_never_lost_made_up_or_left_behind() {
    for_every_seed_and_scale(|dice, scale, run| {
        for pool in 0..40 {
            let (mut quantity, mut value) = (Decimal::ZERO, Decimal::ZERO);
            let (mut received, mut issued) = (Decimal::ZERO, Decimal::ZERO);
            for step in 0..60 {
                let place = format!("{run}, pool {pool}, step {step}");
                if quantity.is_zero() || dice.chance(40) {
                    let quantity_scale = *dice.pick(&[0, 0, 1, 4]);
                    let quantity_in = dice.decimal(1, 500_000, quantity_scale);
                    let unit_cost = dice.decimal(0, 500_000, scale);
                    let (new_quantity, new_value, average) =
                        moving_weighted_average(quantity, value, quantity_in, unit_cost)
                            .expect(&place);
                    let inbound = round_money(quantity_in * unit_cost);
                    assert_eq!(new_quantity, quantity + quantity_in, "{place}");
                    assert_eq!(new_value, value + inbound, "{place}");
                    // The average is the value spread over the quantity, to the nearest unit.
                    assert!(
                        (average * new_quantity - new_value).abs() <= new_quantity * half_unit(),
                        "{place}: {new_value} over {new_quantity} gave {average}"
                    );
                    received += inbound;
                    (quantity, value) = (new_quantity, new_value);
                } else {
                    let quantity_out = if dice.chance(25) {
                        quantity
                    } else {
                        // Whole steps of the quantity scale, at most what is on hand.
                        let steps = (quantity * Decimal::from(10_000)).trunc();
                        let taken =
                            Decimal::from(dice.between(1, i64::try_from(steps).expect("small")));
                        taken / Decimal::from(10_000)
                    };
                    let average = round_money(value / quantity);
                    let out_value = accessory_issue_value(quantity_out, quantity, value, average)
                        .expect(&place);
                    assert!(
                        Decimal::ZERO <= out_value && out_value <= value,
                        "{place}: took {out_value} from {value}"
                    );
                    issued += out_value;
                    quantity -= quantity_out;
                    value -= out_value;
                    if quantity.is_zero() {
                        assert_eq!(value, Decimal::ZERO, "{place}: value left on no stock");
                    }
                }
                assert!(
                    quantity >= Decimal::ZERO && value >= Decimal::ZERO,
                    "{place}"
                );
                assert_eq!(received, issued + value, "{place}");
            }
            // Taking more than there is, is refused.
            assert!(
                accessory_issue_value(quantity + Decimal::ONE, quantity, value, Decimal::ZERO)
                    .is_err(),
                "{run}, pool {pool}"
            );
        }
    })
    .await;
}
