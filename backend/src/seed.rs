use sqlx::PgPool;

struct AccountSeed {
    code: &'static str,
    name: &'static str,
    nature: &'static str,
    report_group: &'static str,
    account_purpose: &'static str,
    is_control: bool,
    manual_posting_allowed: bool,
}

/// Builtin essential chart. Idempotent. No opening balances.
const CHART: &[AccountSeed] = &[
    AccountSeed {
        code: "1000",
        name: "Cash on hand",
        nature: "asset",
        report_group: "current_assets",
        account_purpose: "cash",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "1010",
        name: "Bank",
        nature: "asset",
        report_group: "current_assets",
        account_purpose: "bank",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "1020",
        name: "Card clearing",
        nature: "asset",
        report_group: "current_assets",
        account_purpose: "card_clearing",
        is_control: true,
        manual_posting_allowed: false,
    },
    AccountSeed {
        code: "1100",
        name: "Customer receivables",
        nature: "asset",
        report_group: "current_assets",
        account_purpose: "ar",
        is_control: true,
        manual_posting_allowed: false,
    },
    AccountSeed {
        code: "1200",
        name: "Device inventory",
        nature: "asset",
        report_group: "current_assets",
        account_purpose: "inventory_device",
        is_control: true,
        manual_posting_allowed: false,
    },
    AccountSeed {
        code: "1210",
        name: "Accessory inventory",
        nature: "asset",
        report_group: "current_assets",
        account_purpose: "inventory_accessory",
        is_control: true,
        manual_posting_allowed: false,
    },
    AccountSeed {
        code: "1300",
        name: "Supplier advances",
        nature: "asset",
        report_group: "current_assets",
        account_purpose: "supplier_advance",
        is_control: true,
        manual_posting_allowed: false,
    },
    AccountSeed {
        code: "2000",
        name: "Supplier payables",
        nature: "liability",
        report_group: "current_liabilities",
        account_purpose: "ap",
        is_control: true,
        manual_posting_allowed: false,
    },
    AccountSeed {
        code: "2100",
        name: "Customer deposits",
        nature: "liability",
        report_group: "current_liabilities",
        account_purpose: "customer_deposit",
        is_control: true,
        manual_posting_allowed: false,
    },
    AccountSeed {
        code: "3000",
        name: "Owner capital",
        nature: "equity",
        report_group: "equity",
        account_purpose: "capital",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "3100",
        name: "Retained earnings",
        nature: "equity",
        report_group: "equity",
        account_purpose: "retained_earnings",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "4000",
        name: "Device revenue",
        nature: "revenue",
        report_group: "income",
        account_purpose: "revenue_device",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "4010",
        name: "Accessory revenue",
        nature: "revenue",
        report_group: "income",
        account_purpose: "revenue_accessory",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "4020",
        name: "Service revenue",
        nature: "revenue",
        report_group: "income",
        account_purpose: "revenue_service",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "4100",
        name: "Sales returns",
        nature: "revenue",
        report_group: "income",
        account_purpose: "contra_revenue_returns",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "4110",
        name: "Sales discounts",
        nature: "revenue",
        report_group: "income",
        account_purpose: "contra_revenue_discounts",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "5000",
        name: "Device cost of goods sold",
        nature: "expense",
        report_group: "cogs",
        account_purpose: "cogs_device",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "5010",
        name: "Accessory cost of goods sold",
        nature: "expense",
        report_group: "cogs",
        account_purpose: "cogs_accessory",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "6000",
        name: "Operating expenses",
        nature: "expense",
        report_group: "operating_expenses",
        account_purpose: "opex",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "6100",
        name: "Card settlement fees",
        nature: "expense",
        report_group: "operating_expenses",
        account_purpose: "card_fees",
        is_control: false,
        manual_posting_allowed: true,
    },
    AccountSeed {
        code: "4200",
        name: "Inventory gain",
        nature: "revenue",
        report_group: "income",
        account_purpose: "inventory_gain",
        is_control: false,
        manual_posting_allowed: false,
    },
    AccountSeed {
        code: "6200",
        name: "Inventory loss",
        nature: "expense",
        report_group: "operating_expenses",
        account_purpose: "inventory_loss",
        is_control: false,
        manual_posting_allowed: false,
    },
];

/// Standard structural seed on a pool. SQL/values identical to
/// `seed_on_connection`; this wrapper preserves the existing API.
pub async fn seed(pool: &PgPool) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO shop_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING")
        .execute(pool)
        .await?;

    sqlx::query("SELECT provision_inventory_posting_accounts()")
        .execute(pool)
        .await?;
    // Older test schemas stop before 0122, which adds this function.
    sqlx::query(
        "DO $$ BEGIN
           IF to_regprocedure('provision_table_service_accounts()') IS NOT NULL THEN
             PERFORM provision_table_service_accounts();
           END IF;
         END $$",
    )
    .execute(pool)
    .await?;
    for account in CHART {
        if matches!(account.account_purpose, "inventory_loss" | "inventory_gain") {
            continue;
        }
        let id = format!("acct-{}", account.code);
        sqlx::query(
            "INSERT INTO accounts (
                id, code, name, nature, report_group, account_purpose,
                is_control, manual_posting_allowed, is_system, is_active
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,TRUE)
            ON CONFLICT (code) DO NOTHING",
        )
        .bind(&id)
        .bind(account.code)
        .bind(account.name)
        .bind(account.nature)
        .bind(account.report_group)
        .bind(account.account_purpose)
        .bind(account.is_control)
        .bind(account.manual_posting_allowed)
        .execute(pool)
        .await?;
    }

    Ok(())
}

/// Same structural seed on one explicitly held connection (provisioning
/// holds a session advisory lock on this connection through migrate/seed,
/// so no pooled checkout can interleave schema work). SQL, seeds and values
/// are statement-identical to `seed`; only the executor differs.
/// `&mut *conn` reborrows per statement because `&mut PgConnection` is not
/// `Copy` and no blanket `Executor` impl covers `&mut E`.
pub async fn seed_on_connection(conn: &mut sqlx::PgConnection) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO shop_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING")
        .execute(&mut *conn)
        .await?;

    sqlx::query("SELECT provision_inventory_posting_accounts()")
        .execute(&mut *conn)
        .await?;
    // Older test schemas stop before 0122, which adds this function.
    sqlx::query(
        "DO $$ BEGIN
           IF to_regprocedure('provision_table_service_accounts()') IS NOT NULL THEN
             PERFORM provision_table_service_accounts();
           END IF;
         END $$",
    )
    .execute(&mut *conn)
    .await?;
    for account in CHART {
        if matches!(account.account_purpose, "inventory_loss" | "inventory_gain") {
            continue;
        }
        let id = format!("acct-{}", account.code);
        sqlx::query(
            "INSERT INTO accounts (
                id, code, name, nature, report_group, account_purpose,
                is_control, manual_posting_allowed, is_system, is_active
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,TRUE)
            ON CONFLICT (code) DO NOTHING",
        )
        .bind(&id)
        .bind(account.code)
        .bind(account.name)
        .bind(account.nature)
        .bind(account.report_group)
        .bind(account.account_purpose)
        .bind(account.is_control)
        .bind(account.manual_posting_allowed)
        .execute(&mut *conn)
        .await?;
    }

    Ok(())
}
