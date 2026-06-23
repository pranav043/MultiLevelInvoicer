-- Migration 010: performance hardening addendum
-- Reviewed under P8-T02 index and query analysis.
--
-- Existing indexes already cover all critical auth/authz/domain paths:
--   users.email_normalized     UNIQUE constraint → implicit B-tree index
--   memberships (tenant_id, user_id) UNIQUE → implicit B-tree index
--   role_permissions (role_id, permission_id) PRIMARY KEY → implicit B-tree index
--   All domain tables: tenant_id-leading composite indexes on status and owner
--   Sessions: (user_id, expires_at)
--   Audit events: (tenant_id, occurred_at), action
--   Payroll: tenant_id-period, tenant_id-membership
--   Reporting: tenant_id-created, tenant_id-status, requestor, definition
--
-- Additional indexes added here based on query review:

-- Membership user lookup (used on session validation per-request)
CREATE INDEX IF NOT EXISTS idx_memberships_user_id
  ON memberships (user_id);

-- Notifications unread lookup (recipient + read_at = NULL)
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
  ON notifications (tenant_id, recipient_membership_id, read_at)
  WHERE read_at IS NULL;

-- Outbox events by correlation_id (for event tracing/debugging)
CREATE INDEX IF NOT EXISTS idx_outbox_correlation
  ON outbox_events (correlation_id)
  WHERE correlation_id IS NOT NULL;

