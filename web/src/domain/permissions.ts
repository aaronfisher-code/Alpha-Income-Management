import type { User } from '../types/domain';

export const PERMISSIONS = {
  EOD_VIEW: 'EOD - View',
  EOD_EDIT: 'EOD - Edit',
  EOD_EXPORT: 'EOD - Export',
  ACCOUNT_PAYMENTS_VIEW: 'Account Payments - View',
  ACCOUNT_PAYMENTS_EDIT: 'Account Payments - Edit',
  ACCOUNT_PAYMENTS_EXPORT: 'Account Payments - Export',
  ROSTER_VIEW: 'Roster - View',
  ROSTER_EDIT_OWN: 'Roster - Edit own shifts',
  ROSTER_EDIT_ALL: 'Roster - Edit all shifts',
  ROSTER_EDIT_HOLIDAYS: 'Roster - Edit public holidays',
  ROSTER_MANAGE_LEAVE: 'Roster - Manage Leave',
  ROSTER_EXPORT: 'Roster - Export',
  MANAGE_EMPLOYEES_VIEW: 'Manage Employees - View',
  USERS_EDIT: 'Users - Edit',
  STORES_EDIT: 'Stores - Edit',
  INVOICING_VIEW: 'Invoicing - View',
  INVOICING_EDIT: 'Invoicing - Edit',
  INVOICING_EXPORT: 'Invoicing - Export',
  BAS_VIEW: 'BAS - View',
  BAS_EDIT: 'BAS - Edit',
  BUDGET_VIEW: 'Budget - View',
  BUDGET_EDIT: 'Budget - Edit',
  MONTHLY_SUMMARY_VIEW: 'Monthly Summary - View',
  MONTHLY_SUMMARY_EXPORT: 'Monthly Summary - Export',
  DOCUMENT_AI_REVIEW: 'Document AI - Review',
  DOCUMENT_AI_CONFIGURE: 'Document AI - Configure',
} as const;

export function hasPermission(user: User | null | undefined, permissionName: string): boolean {
  if (!user?.permissions) return false;
  return user.permissions.some((p) => p.permissionName === permissionName);
}

export function getDisplayName(user: Pick<User, 'first_name' | 'last_name' | 'nickname'>): string {
  if (user.nickname && user.nickname.trim()) return user.nickname.trim();
  const initial = user.last_name ? `${user.last_name.charAt(0)}.` : '';
  return `${user.first_name}${initial ? ` ${initial}` : ''}`.trim();
}
