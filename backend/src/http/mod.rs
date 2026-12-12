use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::middleware;
use axum::routing::{get, patch, post, put};
use tower_http::compression::CompressionLayer;
use tower_http::compression::predicate::{DefaultPredicate, NotForContentType, Predicate};
use tower_http::trace::{MakeSpan, TraceLayer};

use crate::AppState;
use crate::auth::require_write_origin;
use crate::config::{
    MAX_BODY_BYTES, MAX_BRAND_JSON_BYTES, MAX_LOGO_JSON_BYTES, MAX_PARTY_IMPORT_JSON_BYTES,
    MAX_VARIANT_IMAGE_JSON_BYTES,
};

mod account;
mod accounts;
mod agents;
mod auth;
pub(crate) mod business;
mod business_access;
mod business_setup;
mod calendar;
mod catalog;
mod catalog_media;
mod catalog_registers;
mod console;
mod credit_notes;
mod custom_properties;
mod database_views;
mod day_lists;
mod dining_tables;
pub(crate) mod document_delivery;
mod document_figures;
mod fulfillment;
mod google_auth;
mod health;
mod hotel;
mod inventory;
mod invoice_drafts;
mod invoice_followup;
mod item_options;
mod journals;
mod kitchen;
mod label_printers;
mod locations;
mod lots;
mod money_registers;
mod parties;
mod periods;
mod pos;
mod pos_held_carts;
mod pos_quick_keys;
mod pricing;
mod purchase_orders;
pub(crate) mod quote_approval;
mod recipes;
mod reorder;
mod sales_channels;
mod sales_work;
mod settings;
mod settings_data;
mod shop_access;
mod shop_notices;
mod staff_permissions;
mod stocktakes;
mod support;
mod users;

pub fn router(state: AppState) -> Router {
    router_with_document_dependencies(
        state,
        document_delivery::DocumentDeliveryDependencies {
            snapshot_source: std::sync::Arc::new(
                crate::document_delivery::snapshot_adapter::LedgerSnapshotSource,
            ),
            renderer: None,
            // Test-only app (production uses `app_with_document_runtime`):
            // requests are accepted so live tests can queue and drive
            // `process_one` with their own renderer and transport.
            delivery_enabled: true,
        },
    )
}

pub(crate) fn router_with_document_dependencies(
    state: AppState,
    dependencies: document_delivery::DocumentDeliveryDependencies,
) -> Router {
    Router::new()
        .route("/api/health", get(health::health))
        .route("/api/ready", get(health::ready))
        .route("/api/openapi.json", get(health::openapi))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/auth/me", get(auth::me))
        .route("/api/business/team", get(business_access::team))
        .route(
            "/api/business/onboarding",
            get(business_setup::get).put(business_setup::save),
        )
        .route(
            "/api/business/onboarding/complete",
            post(business_setup::complete),
        )
        .route("/api/console/summary", get(console::summary))
        .route("/api/console/overview", get(console::overview))
        .route("/api/console/activity", get(console::activity))
        .route(
            "/api/console/activity/export",
            get(console::activity_export),
        )
        .route("/api/console/operators", get(console::operators))
        .route("/api/console/sign-ins", get(console::sign_ins))
        .route("/api/console/email", get(console::email))
        .route("/api/console/email/test", post(console::email_test))
        .route("/api/console/system", get(console::system_view))
        .route("/api/console/shops", get(console::shops))
        .route("/api/console/shops/{business_id}", get(console::shop))
        .route(
            "/api/console/shops/{business_id}/approve",
            post(console::approve),
        )
        .route(
            "/api/console/shops/{business_id}/decline",
            post(console::decline),
        )
        .route(
            "/api/console/shops/{business_id}/ask-details",
            post(console::ask_details),
        )
        .route(
            "/api/console/shops/{business_id}/resend-approver",
            post(console::resend_approver),
        )
        .route(
            "/api/console/shops/{business_id}/suspend",
            post(console::suspend),
        )
        .route(
            "/api/console/shops/{business_id}/reactivate",
            post(console::reactivate),
        )
        .route(
            "/api/console/shops/{business_id}/close",
            post(console::close),
        )
        .route(
            "/api/console/shops/{business_id}/offer-export",
            post(console::offer_export),
        )
        .route(
            "/api/console/shops/{business_id}/sign-out",
            post(console::sign_out_shop),
        )
        .route(
            "/api/console/shops/{business_id}/retry-creation",
            post(console::retry_creation),
        )
        .route(
            "/api/console/shops/{business_id}/internal",
            post(console::set_internal),
        )
        .route(
            "/api/console/shops/{business_id}/notes",
            get(console::notes).post(console::add_note),
        )
        .route(
            "/api/console/shops/{business_id}/notes/{note_id}/pin",
            post(console::pin_note),
        )
        .route(
            "/api/console/shops/{business_id}/people/{identity_id}/role",
            post(console::member_role),
        )
        .route(
            "/api/console/shops/{business_id}/people/{identity_id}/permissions",
            post(console::member_permissions),
        )
        .route(
            "/api/console/shops/{business_id}/people/{identity_id}/remove",
            post(console::member_remove),
        )
        .route(
            "/api/console/shops/{business_id}/people/{identity_id}/make-owner",
            post(console::member_make_owner),
        )
        .route(
            "/api/console/shops/{business_id}/invitations/{invitation_id}/resend",
            post(console::invitation_resend),
        )
        .route(
            "/api/console/shops/{business_id}/invitations/{invitation_id}/revoke",
            post(console::invitation_revoke),
        )
        .route(
            "/api/console/shops/{business_id}/allowances/{limit}",
            put(console::shop_allowance),
        )
        .route(
            "/api/console/plans",
            get(console::plan_list).post(console::plan_create),
        )
        .route("/api/console/plans/{plan_id}", patch(console::plan_update))
        .route(
            "/api/console/plans/{plan_id}/assign",
            post(console::plan_assign),
        )
        .route(
            "/api/console/people/{identity_id}/reset-password",
            post(console::person_reset_password),
        )
        .route(
            "/api/console/people/{identity_id}/resend-setup",
            post(console::person_resend_setup),
        )
        .route(
            "/api/console/people/{identity_id}/unlock",
            post(console::person_unlock),
        )
        .route(
            "/api/console/people/{identity_id}/sign-out",
            post(console::person_sign_out),
        )
        .route(
            "/api/console/people/{identity_id}/reset-authenticator",
            post(console::person_reset_authenticator),
        )
        .route(
            "/api/console/people/{identity_id}/suspend",
            post(console::person_suspend),
        )
        .route(
            "/api/console/people/{identity_id}/reactivate",
            post(console::person_reactivate),
        )
        .route(
            "/api/console/people/{identity_id}/email",
            post(console::person_email),
        )
        .route(
            "/api/console/settings",
            get(console::settings_view).put(console::settings_update),
        )
        .route(
            "/api/console/announcements",
            get(console::announcement_list).post(console::announcement_create),
        )
        .route(
            "/api/console/announcements/{announcement_id}/end",
            post(console::announcement_end),
        )
        .route(
            "/api/console/team",
            get(console::team_list).post(console::team_invite),
        )
        .route(
            "/api/console/team/{operator_id}/role",
            post(console::team_role),
        )
        .route(
            "/api/console/team/{operator_id}/disable",
            post(console::team_disable),
        )
        .route(
            "/api/console/team/{operator_id}/enable",
            post(console::team_enable),
        )
        .route("/api/console/support", get(console::support_inbox))
        .route(
            "/api/console/support/{request_id}/done",
            post(console::support_done),
        )
        .route(
            "/api/support/requests",
            get(support::my_requests).post(support::send_request),
        )
        .route("/api/shop-data/export", post(support::export_data))
        .route("/api/announcements", get(shop_notices::list))
        .route(
            "/api/announcements/{announcement_id}/dismiss",
            post(shop_notices::dismiss),
        )
        .route("/api/console/auth/sign-in", post(console::sign_in))
        .route("/api/console/auth/sign-out", post(console::sign_out))
        .route("/api/console/auth/me", get(console::me))
        .route("/api/console/auth/step-up", post(console::step_up))
        .route(
            "/api/console/auth/setup/inspect",
            post(console::setup_inspect),
        )
        .route(
            "/api/console/auth/setup/password",
            post(console::setup_password),
        )
        .route(
            "/api/console/auth/setup/finish",
            post(console::setup_finish),
        )
        .route(
            "/api/console/auth/confirm-email",
            post(console::confirm_email),
        )
        .route(
            "/api/console/account/profile",
            patch(console::update_profile),
        )
        .route(
            "/api/console/account/notifications",
            patch(console::update_notifications),
        )
        .route(
            "/api/console/account/photo",
            get(console::photo)
                .put(console::set_photo)
                .delete(console::remove_photo),
        )
        .route("/api/console/account/email", post(console::change_email))
        .route("/api/console/account/security", get(console::security))
        .route(
            "/api/console/account/password",
            post(console::change_password),
        )
        .route(
            "/api/console/account/authenticator/start",
            post(console::authenticator_start),
        )
        .route(
            "/api/console/account/authenticator/confirm",
            post(console::authenticator_confirm),
        )
        .route(
            "/api/console/account/recovery-codes",
            post(console::recovery_codes),
        )
        .route(
            "/api/console/account/sessions/sign-out-others",
            post(console::revoke_other_sessions),
        )
        .route(
            "/api/console/account/sessions/{id}",
            axum::routing::delete(console::revoke_session),
        )
        .route("/api/business/access", post(shop_access::enter_code))
        .route(
            "/api/business/access/ask-again",
            post(shop_access::ask_again),
        )
        .route("/api/access/inspect", post(shop_access::inspect_link))
        .route("/api/access/approve", post(shop_access::approve_link))
        .route(
            "/api/auth/invitations/inspect",
            post(business_access::inspect),
        )
        .route(
            "/api/business/members/{id}",
            patch(business_access::patch_member),
        )
        .route(
            "/api/business/staff/{id}/permissions",
            put(staff_permissions::replace),
        )
        .route("/api/business/leave", post(business_access::leave))
        .route("/api/business/invitations", post(business_access::invite))
        .route(
            "/api/business/invitations/{id}/resend",
            post(business_access::resend),
        )
        .route(
            "/api/business/invitations/{id}/revoke",
            post(business_access::revoke),
        )
        .route(
            "/api/auth/invitations/accept",
            post(business_access::accept),
        )
        .route("/api/auth/sessions", get(auth::list_sessions))
        .route(
            "/api/auth/sessions/sign-out-others",
            post(auth::sign_out_other_sessions),
        )
        .route(
            "/api/auth/sessions/{id}",
            axum::routing::delete(auth::revoke_session_route),
        )
        .route(
            "/api/auth/businesses",
            get(auth::list_businesses).post(auth::create_business_route),
        )
        .route("/api/auth/businesses/{id}/logo", get(auth::business_logo))
        .route("/api/auth/switch", post(auth::switch_business_route))
        .route("/api/auth/password-change", post(auth::password_change))
        .route("/api/auth/profile", patch(auth::profile_update))
        .route(
            "/api/account/avatar",
            get(account::own_avatar)
                .post(account::set_own_avatar)
                .delete(account::remove_own_avatar),
        )
        .route(
            "/api/account/notifications",
            get(account::notifications).put(account::set_notifications),
        )
        .route(
            "/api/account/onboarding",
            get(account::onboarding).delete(account::reset_onboarding),
        )
        .route(
            "/api/account/onboarding/{mark}",
            put(account::mark_onboarding),
        )
        .route("/api/staff/avatars", get(account::staff_avatar_directory))
        .route("/api/staff/{id}/avatar", get(account::staff_avatar))
        .route("/api/auth/two-factor", get(account::two_factor_status))
        .route(
            "/api/auth/two-factor/setup",
            post(account::two_factor_setup),
        )
        .route(
            "/api/auth/two-factor/enable",
            post(account::two_factor_enable),
        )
        .route(
            "/api/auth/two-factor/disable",
            post(account::two_factor_disable),
        )
        .route(
            "/api/auth/two-factor/recovery-codes",
            post(account::two_factor_recovery_codes),
        )
        .route("/api/auth/signup", post(auth::signup))
        .route("/api/auth/signup/resend", post(auth::resend_setup))
        .route("/api/auth/setup/approve", post(auth::setup_approve))
        .route("/api/auth/password/forgot", post(auth::forgot_password))
        .route("/api/auth/password/reset", post(auth::reset_confirm))
        .route(
            "/api/auth/email-change/confirm",
            post(auth::email_change_confirm),
        )
        .route("/api/auth/caps/inspect", post(auth::inspect_capability))
        .route("/api/auth/lifecycle-status", get(auth::lifecycle_status))
        .route("/api/auth/google/start", post(google_auth::start))
        .route("/api/auth/google/callback", get(google_auth::callback))
        .route("/api/auth/google/link", post(google_auth::link))
        .route("/api/auth/google/confirm", post(google_auth::confirm))
        .route("/api/auth/google/unlink", post(google_auth::unlink))
        .route("/api/auth/password-set", post(google_auth::password_set))
        .route("/api/pos/bootstrap", get(pos::bootstrap))
        .route("/api/pos/sell-bootstrap", get(pos::sell_bootstrap))
        .route("/api/pos/sell-variants", get(pos::sell_variants))
        .route("/api/pos/sell-stock", get(pos::sell_stock))
        .route("/api/users", get(users::list).post(users::create))
        .route("/api/users/{id}", patch(users::patch))
        .route("/api/settings", get(settings::get).patch(settings::patch))
        .route("/api/settings/documents", patch(settings::patch_documents))
        .route(
            "/api/settings/service-charge",
            put(settings::put_service_charge),
        )
        .route(
            "/api/settings/logo",
            get(settings::current_logo)
                .post(settings::upload_logo)
                .delete(settings::remove_logo)
                .layer(DefaultBodyLimit::max(MAX_LOGO_JSON_BYTES)),
        )
        .route("/api/business-logos/{id}", get(settings::logo_asset))
        .route("/api/readiness", get(settings::readiness))
        .route("/api/home-summary", get(business::home_summary_get))
        .route(
            "/api/inventory/locations",
            get(locations::list).post(locations::create),
        )
        .route("/api/inventory/locations/{id}", patch(locations::update))
        .route(
            "/api/custom-properties",
            get(custom_properties::list).post(custom_properties::create),
        )
        .route(
            "/api/custom-properties/records",
            get(custom_properties::records),
        )
        .route(
            "/api/custom-properties/people",
            get(custom_properties::people),
        )
        .route(
            "/api/custom-properties/from-field",
            post(custom_properties::from_field),
        )
        .route(
            "/api/custom-properties/from-field/check",
            post(custom_properties::field_check),
        )
        .route(
            "/api/custom-properties/labels",
            put(custom_properties::label),
        )
        .route(
            "/api/records/{kind}/{id}/activity",
            get(custom_properties::activity),
        )
        .route(
            "/api/custom-properties/order",
            put(custom_properties::reorder),
        )
        .route(
            "/api/custom-properties/{id}",
            put(custom_properties::change).delete(custom_properties::remove),
        )
        .route(
            "/api/custom-properties/{id}/access",
            put(custom_properties::access),
        )
        .route(
            "/api/custom-properties/{id}/type-check",
            post(custom_properties::type_check),
        )
        .route(
            "/api/custom-properties/{id}/values/{record_id}",
            put(custom_properties::set_value),
        )
        .route(
            "/api/database-views",
            get(database_views::list).put(database_views::save),
        )
        .route("/api/day-lists", get(day_lists::read))
        .route("/api/day-lists/{list}", put(day_lists::save))
        .route("/api/day-lists/tasks/{id}/tick", post(day_lists::tick))
        .route("/api/handover-notes", post(day_lists::add_note))
        .route(
            "/api/dining-tables",
            get(dining_tables::list).post(dining_tables::create),
        )
        .route(
            "/api/dining-tables/{id}",
            put(dining_tables::replace).delete(dining_tables::remove),
        )
        .route(
            "/api/sales-channels",
            get(sales_channels::list).post(sales_channels::create),
        )
        .route("/api/sales-channels/{id}", put(sales_channels::replace))
        .route("/api/rooms", get(hotel::rooms).post(hotel::create_room))
        .route(
            "/api/rooms/{id}",
            put(hotel::replace_room).delete(hotel::remove_room),
        )
        .route("/api/housekeeping", get(hotel::housekeeping))
        .route("/api/housekeeping/{id}", put(hotel::set_housekeeping))
        .route("/api/stays", get(hotel::stays).post(hotel::book))
        .route("/api/stays/{id}", put(hotel::change))
        .route("/api/stays/{id}/move", post(hotel::move_stay))
        .route("/api/stays/{id}/bill", post(hotel::bill))
        .route("/api/live/orders", get(kitchen::live_orders))
        .route("/api/kitchen/board", get(kitchen::board))
        .route("/api/kitchen/tickets", get(kitchen::tickets))
        .route("/api/kitchen/tickets/{id}/move", post(kitchen::move_ticket))
        .route("/api/kitchen/tickets/{id}/tick", post(kitchen::tick_line))
        .route(
            "/api/label-printers",
            get(label_printers::list).post(label_printers::create),
        )
        .route(
            "/api/label-printers/{id}",
            put(label_printers::replace).delete(label_printers::remove),
        )
        .route("/api/accounts", get(accounts::list).post(accounts::create))
        .route("/api/periods", get(periods::list).post(periods::create))
        .route("/api/periods/open", get(periods::list_open))
        .route("/api/periods/{id}/close", post(periods::close))
        .route("/api/periods/{id}/reopen", post(periods::reopen))
        .route("/api/parties", get(parties::list).post(parties::create))
        .route("/api/parties/customers", get(parties::customer_register))
        .route("/api/parties/suppliers", get(parties::supplier_register))
        .route(
            "/api/parties/imports/preview",
            post(parties::preview_import).layer(DefaultBodyLimit::max(MAX_PARTY_IMPORT_JSON_BYTES)),
        )
        .route(
            "/api/parties/imports/commit",
            post(parties::commit_import).layer(DefaultBodyLimit::max(MAX_PARTY_IMPORT_JSON_BYTES)),
        )
        .route(
            "/api/parties/{id}",
            get(parties::get).patch(parties::update),
        )
        .route("/api/parties/{id}/archive", post(parties::archive))
        .route("/api/parties/{id}/restore", post(parties::restore))
        .route("/api/parties/{id}/activity", get(parties::activity))
        .route(
            "/api/parties/{id}/avatar",
            get(parties::avatar)
                .post(parties::set_avatar)
                .delete(parties::remove_avatar),
        )
        .route(
            "/api/parties/{id}/notes",
            get(parties::notes).post(parties::create_note),
        )
        .route(
            "/api/parties/{id}/notes/{note_id}/done",
            post(parties::set_note_done),
        )
        .route(
            "/api/parties/{id}/notes/{note_id}/edit",
            post(parties::edit_note),
        )
        .route(
            "/api/parties/{id}/notes/{note_id}/remove",
            post(parties::remove_note),
        )
        .route("/api/parties/{id}/statement", get(business::statement))
        .route(
            "/api/parties/{id}/open-documents",
            get(business::open_documents),
        )
        .route(
            "/api/products",
            get(catalog::list_products).post(catalog::create_product),
        )
        .route(
            "/api/catalog/categories",
            get(catalog::list_categories).post(catalog::create_category),
        )
        .route(
            "/api/catalog/categories/order",
            put(catalog::reorder_categories),
        )
        .route(
            "/api/catalog/categories/{id}",
            patch(catalog::update_category),
        )
        .route(
            "/api/brands",
            get(catalog_media::list_brands)
                .post(catalog_media::create_brand)
                .layer(DefaultBodyLimit::max(MAX_BRAND_JSON_BYTES)),
        )
        .route(
            "/api/brands/{id}",
            get(catalog_media::get_brand)
                .patch(catalog_media::update_brand)
                .layer(DefaultBodyLimit::max(MAX_BRAND_JSON_BYTES)),
        )
        .route("/api/brands/{id}/logo", get(catalog_media::get_logo))
        .route(
            "/api/catalog/brands/register",
            get(catalog_registers::brands_register_route),
        )
        .route(
            "/api/catalog/models/register",
            get(catalog_registers::models_register_route),
        )
        .route(
            "/api/catalog/base-units",
            get(catalog::list_base_units).post(catalog::create_base_unit),
        )
        .route(
            "/api/catalog/base-units/{id}",
            patch(catalog::update_base_unit),
        )
        .route(
            "/api/catalog/imports/preview",
            post(catalog::preview_import),
        )
        .route("/api/catalog/imports/commit", post(catalog::commit_import))
        .route(
            "/api/products/{id}",
            get(catalog::get_product).patch(catalog::update_product),
        )
        .route(
            "/api/products/{id}/variants",
            get(catalog::list_product_variants).post(catalog::create_variant),
        )
        .route(
            "/api/products/{id}/trims",
            get(catalog::list_product_trims).post(catalog::create_product_trim),
        )
        .route(
            "/api/products/{product_id}/trims/{trim_id}",
            patch(catalog::update_product_trim).delete(catalog::delete_product_trim),
        )
        .route("/api/variants", get(catalog::list_variants))
        .route(
            "/api/variants/{id}/images",
            get(catalog_media::list_images)
                .post(catalog_media::create_image)
                .layer(DefaultBodyLimit::max(MAX_VARIANT_IMAGE_JSON_BYTES)),
        )
        .route(
            "/api/variants/{id}/images/{image_id}",
            get(catalog_media::get_image)
                .patch(catalog_media::update_image)
                .delete(catalog_media::delete_image)
                .layer(DefaultBodyLimit::max(MAX_VARIANT_IMAGE_JSON_BYTES)),
        )
        .route(
            "/api/catalog/barcodes/{barcode}",
            get(catalog::get_variant_by_barcode),
        )
        .route("/api/catalog/lookup", post(catalog::lookup_code))
        .route("/api/catalog/lookup/photo", get(catalog::lookup_photo))
        .route(
            "/api/variants/{id}",
            get(catalog::get_variant).patch(catalog::update_variant),
        )
        .route(
            "/api/variants/{id}/suppliers",
            get(catalog::list_variant_suppliers),
        )
        .route("/api/variants/{id}/stock", get(catalog::get_variant_stock))
        .route(
            "/api/variants/{id}/recipe",
            get(recipes::get).put(recipes::save),
        )
        .route(
            "/api/variants/{id}/base-unit",
            patch(catalog::assign_variant_base_unit),
        )
        .route(
            "/api/catalog/unit-profiles",
            get(catalog::list_unit_profiles),
        )
        .route(
            "/api/variants/{id}/unit-profile",
            put(catalog::configure_variant_unit),
        )
        .route("/api/variants/{id}/packs", post(catalog::create_pack))
        .route(
            "/api/catalog/packs/{id}/versions",
            post(catalog::revise_pack),
        )
        .route(
            "/api/catalog/conversions/validate",
            post(catalog::validate_conversion),
        )
        .route(
            "/api/services",
            get(catalog::list_services).post(catalog::create_service),
        )
        .route(
            "/api/services/{id}",
            get(catalog::get_service).patch(catalog::update_service),
        )
        .route(
            "/api/pricing/groups",
            get(pricing::price_groups).post(pricing::create_price_group),
        )
        .route(
            "/api/pricing/groups/{id}",
            patch(pricing::update_price_group),
        )
        .route(
            "/api/customer-groups",
            get(pricing::customer_groups).post(pricing::create_customer_group),
        )
        .route(
            "/api/customer-groups/{id}",
            patch(pricing::update_customer_group),
        )
        .route(
            "/api/pricing/items/{kind}/{id}",
            get(pricing::item_pricing).put(pricing::replace_item_pricing),
        )
        .route(
            "/api/promotions",
            get(pricing::promotions).post(pricing::create_promotion),
        )
        .route(
            "/api/promotions/{id}",
            get(pricing::promotion).patch(pricing::update_promotion),
        )
        .route("/api/promotions/preview", post(pricing::promotion_preview))
        .route("/api/pricing/resolve", get(pricing::resolve))
        .route("/api/journals", post(journals::create))
        .route("/api/journals/{id}", get(journals::get))
        .route(
            "/api/transaction-date",
            get(pos::transaction_date_readiness),
        )
        .route("/api/purchases", post(business::create_purchase))
        .route(
            "/api/purchase-orders",
            get(purchase_orders::list).post(purchase_orders::create),
        )
        .route("/api/purchase-orders/page", get(purchase_orders::page))
        .route(
            "/api/purchase-orders/{id}",
            get(purchase_orders::get).put(purchase_orders::update),
        )
        .route(
            "/api/purchase-orders/{id}/confirm",
            post(purchase_orders::confirm),
        )
        .route(
            "/api/purchase-orders/{id}/cancel",
            post(purchase_orders::cancel),
        )
        .route(
            "/api/purchase-orders/{id}/receipts",
            post(purchase_orders::receive),
        )
        .route("/api/reorder-planning", get(reorder::list))
        .route(
            "/api/reorder-policies/{variant_id}",
            axum::routing::put(reorder::upsert).delete(reorder::delete),
        )
        .route("/api/sales", post(business::create_sale))
        .route(
            "/api/option-groups",
            get(item_options::list).post(item_options::create),
        )
        .route(
            "/api/option-groups/{id}",
            axum::routing::put(item_options::update).delete(item_options::archive),
        )
        .route(
            "/api/pos-quick-keys",
            get(pos_quick_keys::get).put(pos_quick_keys::save),
        )
        .route("/api/pos-held-carts", post(pos_held_carts::create))
        .route("/api/pos-held-carts/page", get(pos_held_carts::page))
        .route(
            "/api/pos-held-carts/{id}",
            get(pos_held_carts::get)
                .put(pos_held_carts::update)
                .delete(pos_held_carts::discard),
        )
        .route(
            "/api/pos-held-carts/{id}/move-items",
            post(pos_held_carts::move_items),
        )
        .route("/api/invoice-drafts", post(invoice_drafts::create))
        .route("/api/invoice-drafts/page", get(invoice_drafts::page))
        .route(
            "/api/invoice-drafts/{id}",
            get(invoice_drafts::get)
                .put(invoice_drafts::update)
                .delete(invoice_drafts::discard),
        )
        .route("/api/sales-work", post(sales_work::create))
        .route("/api/sales-work/page", get(sales_work::page))
        .route("/api/sales-work/summary", get(sales_work::totals))
        .route(
            "/api/sales-work/{id}",
            get(sales_work::get).put(sales_work::update),
        )
        .route("/api/sales-work/{id}/issue", post(sales_work::issue))
        .route("/api/sales-work/{id}/accept", post(sales_work::accept))
        .route("/api/sales-work/{id}/cancel", post(sales_work::cancel))
        .route(
            "/api/sales-work/{id}/fulfillments",
            post(sales_work::fulfill),
        )
        .route(
            "/api/sales-work/{id}/reservations",
            get(sales_work::list_reservations).post(sales_work::reserve),
        )
        .route(
            "/api/sales-work/reservations/{id}/release",
            post(sales_work::release_reservation),
        )
        .route(
            "/api/sales-work/reservations/{id}/extend",
            post(sales_work::extend_reservation),
        )
        .route(
            "/api/sales-work/reservations/sweep",
            post(sales_work::sweep_reservations),
        )
        .route(
            "/api/sales/returns/preview",
            post(business::sale_return_preview),
        )
        .route("/api/sales/returns", post(business::create_sale_return))
        .route(
            "/api/purchases/returns",
            post(business::create_purchase_return),
        )
        .route(
            "/api/trade-ins",
            get(money_registers::trade_in_register).post(business::create_trade_in),
        )
        .route("/api/trade-ins/{id}", get(money_registers::trade_in_detail))
        .route("/api/receipts", post(business::create_receipt))
        .route(
            "/api/payments",
            get(money_registers::payment_register).post(business::create_payment),
        )
        .route("/api/payments/{id}", get(money_registers::payment_detail))
        .route("/api/deposits", post(business::create_deposit))
        .route("/api/deposits/refunds", post(business::refund_deposit))
        .route("/api/deposits/applications", post(business::apply_deposit))
        .route("/api/advances", post(business::create_advance))
        .route("/api/advances/refunds", post(business::refund_advance))
        .route("/api/advances/applications", post(business::apply_advance))
        .route(
            "/api/expenses",
            get(money_registers::expense_register).post(business::create_expense),
        )
        .route("/api/expenses/{id}", get(money_registers::expense_detail))
        .route(
            "/api/expense-categories",
            get(business::expense_categories_list).post(business::expense_categories_create),
        )
        .route(
            "/api/expense-categories/{id}",
            patch(business::expense_categories_update),
        )
        .route("/api/due-queue", get(business::due_queue_list))
        .route("/api/opening-balances", post(business::create_opening))
        .route("/api/documents", get(business::documents))
        .route("/api/documents/page", get(business::documents_page))
        .route(
            "/api/documents/{id}/returns",
            get(business::document_returns),
        )
        .route("/api/credit-notes", post(credit_notes::create))
        .route("/api/credit-notes/{id}", get(credit_notes::get))
        .route("/api/sales/{sale_id}/credit-notes", get(credit_notes::list))
        .route("/api/credit-notes/{id}/issue", post(credit_notes::issue))
        .route("/api/credit-notes/{id}/cancel", post(credit_notes::cancel))
        .route("/api/documents/{id}/balances", get(credit_notes::balances))
        .route(
            "/api/documents/{id}/artifacts",
            post(document_delivery::create_artifact),
        )
        .route(
            "/api/documents/{id}/artifacts/{artifact_id}",
            get(document_delivery::artifact_status),
        )
        .route(
            "/api/documents/{id}/artifacts/{artifact_id}/download",
            get(document_delivery::download_artifact),
        )
        .route(
            "/api/documents/{id}/deliveries",
            get(document_delivery::list_deliveries).post(document_delivery::request_delivery),
        )
        .route(
            "/api/documents/{id}/deliveries/{delivery_id}",
            get(document_delivery::delivery_status),
        )
        .route(
            "/api/documents/{id}/deliveries/{delivery_id}/retry",
            post(document_delivery::retry_delivery),
        )
        .route("/api/documents/{id}", get(business::document))
        .route(
            "/api/documents/{id}/fulfillments",
            get(fulfillment::list).post(fulfillment::create),
        )
        .route(
            "/api/fulfillments/{id}/transition",
            post(fulfillment::transition),
        )
        .route("/api/fulfillments/{id}/preview", get(fulfillment::preview))
        .route("/api/documents/{id}/reverse", post(business::reverse))
        .route(
            "/api/documents/{id}/corrections",
            post(business::correct_invoice),
        )
        .route(
            "/api/documents/{id}/corrections/date-window",
            get(business::invoice_correction_date_window),
        )
        .route("/api/devices", get(business::devices))
        .route("/api/devices/page", get(business::devices_page))
        .route(
            "/api/devices/{id}",
            get(business::device).patch(business::device_patch),
        )
        .route(
            "/api/devices/{id}/identifier-corrections",
            post(business::identifier_correct),
        )
        .route(
            "/api/devices/{id}/release-hold",
            post(business::device_release),
        )
        .route(
            "/api/devices/{id}/write-off",
            post(business::device_write_off),
        )
        .route(
            "/api/cash-sessions",
            get(business::cash_list).post(business::cash_open),
        )
        .route("/api/cash-sessions/{id}", get(business::cash_get))
        .route(
            "/api/cash-sessions/{id}/reconciliation",
            get(business::cash_reconciliation),
        )
        .route(
            "/api/cash-sessions/{id}/movements",
            post(business::cash_move),
        )
        .route("/api/cash-sessions/{id}/close", post(business::cash_close))
        .route(
            "/api/cash-sessions/{id}/z-report",
            get(business::cash_z_report),
        )
        .route("/api/card-settlements", post(business::card_settle))
        .route(
            "/api/reports/trial-balance",
            get(business::report_trial_balance),
        )
        .route("/api/reports/profit-and-loss", get(business::report_pnl))
        .route("/api/reports/balance-sheet", get(business::report_bs))
        .route("/api/reports/general-ledger", get(business::report_gl))
        .route("/api/reports/stock-valuation", get(business::report_stock))
        .route(
            "/api/inventory/stock-movements",
            get(business::stock_movements),
        )
        .route(
            "/api/stocktakes",
            get(stocktakes::list).post(stocktakes::create),
        )
        .route("/api/stocktakes/{id}", get(stocktakes::get))
        .route("/api/stocktakes/{id}/counts", put(stocktakes::count))
        .route("/api/stocktakes/{id}/rebase", post(stocktakes::rebase))
        .route("/api/stocktakes/{id}/approve", post(stocktakes::approve))
        .route(
            "/api/variants/{id}/lot-settings",
            get(lots::get_settings_route).put(lots::put_settings_route),
        )
        .route("/api/variants/{id}/lot-balances", get(lots::balances_route))
        .route(
            "/api/variants/{id}/lot-attribution",
            post(lots::attribute_route),
        )
        .route("/api/inventory/lot-alerts", get(lots::alerts_route))
        .route("/api/inventory/lots", get(lots::register_route))
        .route(
            "/api/inventory/adjustments",
            get(inventory::list_adjustments).post(inventory::create_adjustment),
        )
        .route(
            "/api/inventory/transfers",
            get(inventory::list_transfers).post(inventory::create_transfer),
        )
        .route(
            "/api/inventory/transfers/{id}",
            get(inventory::get_transfer),
        )
        .route(
            "/api/inventory/transfers/{id}/cancel",
            post(inventory::cancel_transfer),
        )
        .route(
            "/api/inventory/transfers/{id}/dispatch",
            post(inventory::dispatch_transfer),
        )
        .route(
            "/api/inventory/transfers/{id}/receive",
            post(inventory::receive_transfer),
        )
        .route(
            "/api/inventory/transfers/{id}/return",
            post(inventory::return_transfer),
        )
        .route(
            "/api/inventory/transfers/{id}/loss",
            post(inventory::loss_transfer),
        )
        .route("/api/reports/ar", get(business::report_ar))
        .route("/api/reports/ap", get(business::report_ap))
        .route(
            "/api/reports/operational/{kind}",
            get(business::operational_report_get),
        )
        .route(
            "/api/operational-alerts",
            get(business::operational_alerts_get),
        )
        .route("/api/device-warranties", get(business::device_warranties))
        .route(
            "/api/device-warranties/page",
            get(business::device_warranties_page),
        )
        .route(
            "/api/device-warranties/{id}",
            get(business::device_warranties_get),
        )
        .route(
            "/api/warranty-policies",
            get(business::warranty_policies_list).post(business::warranty_policies_create),
        )
        .route(
            "/api/warranty-claims",
            get(business::warranty_claims_list).post(business::warranty_claims_create),
        )
        .route(
            "/api/warranty-claims/page",
            get(business::warranty_claims_page),
        )
        .route(
            "/api/warranty-claims/{id}",
            get(business::warranty_claims_get).patch(business::warranty_claims_patch),
        )
        .route("/api/calendar", get(calendar::range))
        .route("/api/calendar/activity", get(calendar::activity))
        .route(
            "/api/calendar/activity/day",
            get(calendar::activity_for_day),
        )
        .route("/api/calendar/events", post(calendar::create))
        .route("/api/calendar/events/{id}/update", post(calendar::update))
        .route("/api/calendar/events/{id}/remove", post(calendar::remove))
        // Lane BE-B (12 Dec 2026): settings data, agents, job permissions,
        // notification preferences.
        .merge(settings_data::routes())
        .merge(agents::routes())
        .merge(quote_approval::staff_routes())
        .merge(invoice_followup::staff_routes())
        // ---- Lane BE-A: register, quote and dashboard figures ----
        .merge(document_figures::staff_routes())
        .layer(middleware::from_fn(reject_unmounted_transaction_dates))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            require_write_origin,
        ))
        // Only resource-bearer routes are merged after staff Origin middleware.
        // Their owned router bounds commands and wraps every error in private
        // no-store/no-referrer/nosniff headers. Staff AuthUser still enforces CSRF.
        .merge(quote_approval::public_routes())
        .merge(invoice_followup::public_routes())
        .layer(axum::Extension(dependencies))
        .layer(middleware::map_response(safe_response_headers))
        // Each request keeps its shop's currency and minor units; sign-in fills them.
        .layer(middleware::from_fn(crate::money::book_scope))
        .layer(middleware::from_fn(request_time_limit))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        // PDF streams are already deflated, so gzip spends CPU for no gain.
        .layer(CompressionLayer::new().gzip(true).compress_when(
            DefaultPredicate::new().and(NotForContentType::const_new("application/pdf")),
        ))
        .layer(TraceLayer::new_for_http().make_span_with(PathOnlySpan))
        .with_state(state)
}

/// Request span that names the method, path and HTTP version only. The default
/// span records the whole URI, so a query string such as the Google sign-in
/// `code` and `state` or a public document link token would reach the logs at
/// DEBUG level.
#[derive(Clone, Copy, Debug, Default)]
struct PathOnlySpan;

impl<B> MakeSpan<B> for PathOnlySpan {
    fn make_span(&mut self, request: &axum::http::Request<B>) -> tracing::Span {
        tracing::debug_span!(
            "request",
            method = %request.method(),
            path = %request.uri().path(),
            version = ?request.version(),
        )
    }
}

/// Safe defaults for every API answer, whatever the web server in front adds:
/// a browser opening one directly runs nothing in it, shows it in no frame and
/// never guesses its type. A route that set its own header keeps it.
async fn safe_response_headers(mut response: axum::response::Response) -> axum::response::Response {
    use axum::http::{HeaderValue, header};
    let headers = response.headers_mut();
    headers
        .entry(header::CONTENT_SECURITY_POLICY)
        .or_insert(HeaderValue::from_static(
            "default-src 'none'; frame-ancestors 'none'",
        ));
    headers
        .entry(header::X_CONTENT_TYPE_OPTIONS)
        .or_insert(HeaderValue::from_static("nosniff"));
    response
}

/// How long a request may take to answer. Just under the 100 seconds after
/// which the proxy in front gives up, so people see our words, not its page.
const REQUEST_LIMIT: std::time::Duration = std::time::Duration::from_secs(90);
/// A whole shop written to one file before its answer starts.
const EXPORT_LIMIT: std::time::Duration = std::time::Duration::from_secs(600);

/// Stops a request that takes too long, which rolls back what it had not
/// committed. Only the wait for an answer counts: a live stream answers at
/// once and then runs as long as it likes.
async fn request_time_limit(
    request: axum::extract::Request,
    next: middleware::Next,
) -> axum::response::Response {
    let limit = if request.uri().path() == "/api/shop-data/export" {
        EXPORT_LIMIT
    } else {
        REQUEST_LIMIT
    };
    limited(limit, next.run(request)).await
}

async fn limited(
    limit: std::time::Duration,
    answer: impl Future<Output = axum::response::Response>,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    match tokio::time::timeout(limit, answer).await {
        Ok(response) => response,
        Err(_) => {
            tracing::warn!("a request ran past its time limit");
            crate::error::AppError::new(
                axum::http::StatusCode::SERVICE_UNAVAILABLE,
                "request_timeout",
                "This took too long. Check whether it was saved, then try again.",
            )
            .into_response()
        }
    }
}

/// Strict date gate for every unsupported workflow; eligible handlers use the
/// typed DatedRequest extractor plus domain role/tender/policy validation.
async fn reject_unmounted_transaction_dates(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Result<axum::response::Response, crate::error::AppError> {
    let supported = request.method() == axum::http::Method::POST
        && matches!(
            request.uri().path(),
            "/api/sales"
                | "/api/purchases"
                | "/api/opening-balances"
                | "/api/receipts"
                | "/api/payments"
                | "/api/deposits"
                | "/api/advances"
        );
    if supported {
        return Ok(next.run(request).await);
    }
    let is_json = request
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|h| h.starts_with("application/json"));
    if !is_json {
        return Ok(next.run(request).await);
    }
    // The date gate must retain the upload routes' existing bounded limits.
    // Otherwise buffering here rejects valid uploads before their route-local
    // DefaultBodyLimit can inspect them.
    let path: Vec<_> = request.uri().path().split('/').collect();
    let body_limit = if matches!(
        request.method(),
        &axum::http::Method::POST | &axum::http::Method::PATCH
    ) {
        match path.as_slice() {
            ["", "api", "brands"] | ["", "api", "brands", _] => MAX_BRAND_JSON_BYTES,
            ["", "api", "settings", "logo"] => MAX_LOGO_JSON_BYTES,
            ["", "api", "parties", "imports", _] => MAX_PARTY_IMPORT_JSON_BYTES,
            ["", "api", "variants", _, "images"] | ["", "api", "variants", _, "images", _] => {
                MAX_VARIANT_IMAGE_JSON_BYTES
            }
            _ => MAX_BODY_BYTES,
        }
    } else {
        MAX_BODY_BYTES
    };
    let (mut parts, body) = request.into_parts();
    let bytes = axum::body::to_bytes(body, body_limit).await.map_err(|_| {
        crate::error::AppError::validation(
            "This is too large to send. Reduce its size and try again.",
        )
    })?;
    // Console writes carry a fingerprint so a replayed request key with a
    // different body is refused (`console::audit::replay_tx`).
    if parts.method != axum::http::Method::GET && parts.uri.path().starts_with("/api/console/") {
        let fingerprint = crate::auth::console::session::RequestFingerprint::of(
            parts.method.as_str(),
            parts.uri.path(),
            &bytes,
        );
        parts.extensions.insert(fingerprint);
    }
    if names_transaction_date(&bytes) {
        return Err(crate::error::AppError::validation(
            "A back-dated entry is not available here.",
        ));
    }
    Ok(next
        .run(axum::extract::Request::from_parts(
            parts,
            axum::body::Body::from(bytes),
        ))
        .await)
}

/// True when the body is one JSON object with a top-level `transaction_date`
/// or `backdate_reason` key, whatever its value. Values are skipped without
/// building a JSON tree, so large image uploads cost one validating scan.
fn names_transaction_date(bytes: &[u8]) -> bool {
    struct DateKeyProbe;
    impl<'de> serde::de::Visitor<'de> for DateKeyProbe {
        type Value = bool;
        fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
            formatter.write_str("a JSON object")
        }
        fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<bool, A::Error> {
            let mut found = false;
            while let Some(key) = map.next_key::<std::borrow::Cow<'de, str>>()? {
                found |= matches!(key.as_ref(), "transaction_date" | "backdate_reason");
                map.next_value::<serde::de::IgnoredAny>()?;
            }
            Ok(found)
        }
    }
    let mut deserializer = serde_json::Deserializer::from_slice(bytes);
    serde::Deserializer::deserialize_map(&mut deserializer, DateKeyProbe)
        .and_then(|found| deserializer.end().map(|()| found))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::names_transaction_date;

    #[tokio::test]
    async fn a_request_that_never_answers_is_stopped() {
        let limit = std::time::Duration::from_millis(5);
        let stopped = super::limited(limit, std::future::pending()).await;
        assert_eq!(
            stopped.status(),
            axum::http::StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[test]
    fn request_span_records_path_without_query() {
        use std::sync::{Arc, Mutex};
        use tower_http::trace::MakeSpan;
        use tracing_subscriber::layer::SubscriberExt;

        struct FieldRecorder(Arc<Mutex<Vec<String>>>);
        struct Collect<'a>(&'a mut Vec<String>);
        impl tracing::field::Visit for Collect<'_> {
            fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn std::fmt::Debug) {
                self.0.push(format!("{}={:?}", field.name(), value));
            }
        }
        impl<S: tracing::Subscriber> tracing_subscriber::Layer<S> for FieldRecorder {
            fn on_new_span(
                &self,
                attrs: &tracing::span::Attributes<'_>,
                _id: &tracing::span::Id,
                _ctx: tracing_subscriber::layer::Context<'_, S>,
            ) {
                let mut fields = self.0.lock().unwrap();
                attrs.record(&mut Collect(&mut fields));
            }
        }

        let recorded = Arc::new(Mutex::new(Vec::new()));
        let subscriber = tracing_subscriber::registry().with(FieldRecorder(recorded.clone()));
        let request =
            axum::http::Request::get("/api/auth/google/callback?code=secret-code&state=s")
                .body(())
                .unwrap();
        tracing::subscriber::with_default(subscriber, || {
            let mut make_span = super::PathOnlySpan;
            let _span = make_span.make_span(&request);
        });
        let fields = recorded.lock().unwrap().join(" ");
        assert!(
            fields.contains("path=/api/auth/google/callback"),
            "{fields}"
        );
        assert!(!fields.contains("secret-code"), "{fields}");
        assert!(!fields.contains("state=s"), "{fields}");
    }

    #[tokio::test]
    async fn every_answer_carries_safe_headers() {
        use axum::http::{Request, header};
        use tower::ServiceExt;

        // The real app: a working route, an unknown path and a refused command.
        let app = crate::app(crate::AppState::for_tests(crate::DatabaseState::Missing));
        for (method, path) in [
            ("GET", "/api/health"),
            ("GET", "/api/no-such-route"),
            ("POST", "/api/sales"),
        ] {
            let request = Request::builder()
                .method(method)
                .uri(path)
                .body(axum::body::Body::empty())
                .unwrap();
            let headers = app
                .clone()
                .oneshot(request)
                .await
                .unwrap()
                .into_parts()
                .0
                .headers;
            assert_eq!(
                headers[header::CONTENT_SECURITY_POLICY],
                "default-src 'none'; frame-ancestors 'none'",
                "{path}"
            );
            assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff", "{path}");
        }
    }

    #[tokio::test]
    async fn a_route_keeps_the_policy_it_set_itself() {
        use axum::http::header::CONTENT_SECURITY_POLICY;

        let own = "sandbox; default-src 'none'";
        let mut response = axum::response::Response::new(axum::body::Body::empty());
        response
            .headers_mut()
            .insert(CONTENT_SECURITY_POLICY, own.parse().unwrap());
        let response = super::safe_response_headers(response).await;
        let policies: Vec<_> = response
            .headers()
            .get_all(CONTENT_SECURITY_POLICY)
            .iter()
            .collect();
        assert_eq!(policies, [own]);
    }

    #[test]
    fn date_probe_matches_top_level_keys_only() {
        assert!(names_transaction_date(
            br#"{"a":1,"transaction_date":"2026-01-01"}"#
        ));
        assert!(names_transaction_date(br#"{"backdate_reason":null}"#));
        assert!(names_transaction_date(br#"{"transaction\u005fdate":1}"#));
        assert!(!names_transaction_date(
            br#"{"nested":{"transaction_date":1}}"#
        ));
        assert!(!names_transaction_date(br#"[{"transaction_date":1}]"#));
        assert!(!names_transaction_date(
            br#"{"transaction_date":1} trailing"#
        ));
        assert!(!names_transaction_date(br#"{"transaction_date":"#));
        assert!(!names_transaction_date(b""));
    }
}
