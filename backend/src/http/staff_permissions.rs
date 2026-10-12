//! `PUT /api/business/staff/{user_id}/permissions` — the owner replaces one
//! person's permission adjustments (owner decision 12 Oct 2026). Managed
//! businesses need `member_manage` plus current-password step-up under the
//! business_access lock order; legacy businesses need the owner and their
//! current password. Origin + CSRF are enforced before this handler.
use axum::Json;
use axum::extract::{Path, State};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::business_access::ManagedActor;
use crate::domain::staff_permissions::{
    PermissionsReplace, StaffPermissionsView, replace_legacy, replace_managed,
};
use crate::error::AppError;

pub async fn replace(
    State(state): State<AppState>,
    user: AuthUser,
    Path(user_id): Path<String>,
    Json(body): Json<PermissionsReplace>,
) -> Result<Json<StaffPermissionsView>, AppError> {
    let pool = user.tenant_pool(&state)?;
    match &user.tenant {
        crate::tenancy::TenantSelection::Managed(_) => {
            user.require_capability(Capability::MemberManage)?;
            Ok(Json(
                replace_managed(&ManagedActor::from_user(&user)?, &user_id, body).await?,
            ))
        }
        crate::tenancy::TenantSelection::Legacy => {
            user.require_role(&[Role::Owner])?;
            Ok(Json(replace_legacy(&pool, &user, &user_id, body).await?))
        }
    }
}
