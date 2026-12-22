import {
  ApiError,
  LiveZUnavailableException,
  apiRequest,
  chunkArray,
  encodePathSegment,
  setAlphaSession,
} from './client';
import { shouldAutoSyncRangeFromZ } from '../domain/rosterUtils';
import type {
  AccountPayment,
  AccountPaymentContact,
  BASCheckerDataPoint,
  BatchDetail,
  BatchSummary,
  BudgetAndExpensesDataPoint,
  CellDataPoint,
  ClientConfig,
  Credit,
  DBTargetDatapoint,
  DriveFolder,
  DriveStatus,
  EODDataPoint,
  Employment,
  EnteredDocument,
  Invoice,
  InvoiceSupplier,
  LeaveRequest,
  PasskeyInviteCreated,
  PasskeyInvitePreview,
  PasskeySummary,
  Permission,
  ScanSchedule,
  ScannedInvoice,
  SessionMeResponse,
  Shift,
  ShopFallbackCreated,
  ShopFallbackSummary,
  SpecialDateObj,
  StatementComparison,
  StatementCompletion,
  Store,
  TillReportDataPoint,
  User,
  UserPasskeyAdminInfo,
  UserPermissionDTO,
  WatchFolder,
  WatchFolderInput,
  ZConnectionStatus,
  ZConnectionTest,
  ZInvoiceLookupRow,
} from '../types/domain';

let cachedConfig: ClientConfig | null = null;

export async function getClientConfig(forceRefresh = false): Promise<ClientConfig> {
  if (cachedConfig && !forceRefresh) return cachedConfig;
  const { data } = await apiRequest<ClientConfig>('/client-config');
  cachedConfig = data;
  return data;
}

export function resetClientConfigCache() {
  cachedConfig = null;
}

// =========================================================================
// Users, Stores, Permissions, Employments
// =========================================================================
export const userApi = {
  async getAll(): Promise<User[]> {
    const { data } = await apiRequest<User[]>('/users');
    return data ?? [];
  },
  async getByUsername(username: string): Promise<User | null> {
    const { data } = await apiRequest<User | null>(`/users/by-username/${encodePathSegment(username)}`);
    return data;
  },
  async getByStore(storeId: number): Promise<User[]> {
    const { data } = await apiRequest<User[]>(`/users/store/${storeId}`);
    return data ?? [];
  },
  async getEmployments(userId: number): Promise<Employment[]> {
    const { data } = await apiRequest<Employment[]>(`/users/${userId}/employments`);
    return data ?? [];
  },
  async getPermissions(userId: number): Promise<Permission[]> {
    const { data } = await apiRequest<Permission[]>(`/users/${userId}/permissions`);
    return data ?? [];
  },
  async getStores(userId: number): Promise<Store[]> {
    const { data } = await apiRequest<Store[]>(`/users/${userId}/stores`);
    return data ?? [];
  },
  async verifyPassword(username: string, password: string): Promise<User | null> {
    const { data, headers } = await apiRequest<User | null>(
      `/users/${encodePathSegment(username)}/verify-password`,
      { method: 'POST', rawTextBody: password }
    );
    const session = headers.get('X-Alpha-Session');
    if (session) setAlphaSession(session);
    return data;
  },
  async setPassword(userId: number, newPassword: string): Promise<void> {
    await apiRequest<void>(`/users/${userId}/password`, {
      method: 'PUT',
      rawTextBody: newPassword,
      responseType: 'void',
    });
  },
  async resetPassword(userId: number): Promise<void> {
    await apiRequest<void>(`/users/${userId}/reset-password`, {
      method: 'POST',
      responseType: 'void',
    });
  },
  async create(user: Partial<User>): Promise<User> {
    const { data } = await apiRequest<User>('/users', { method: 'POST', body: user });
    return data;
  },
  async update(username: string, user: User): Promise<void> {
    await apiRequest<void>(`/users/${encodePathSegment(username)}`, {
      method: 'PUT',
      body: user,
      responseType: 'void',
    });
  },
  async delete(userId: number): Promise<void> {
    await apiRequest<void>(`/users/${userId}`, { method: 'DELETE', responseType: 'void' });
  },
};

export const storeApi = {
  async getAll(): Promise<Store[]> {
    const { data } = await apiRequest<Store[]>('/stores');
    return data ?? [];
  },
  async create(store: Omit<Store, 'storeID'>): Promise<void> {
    await apiRequest<void>('/stores', { method: 'POST', body: store, responseType: 'void' });
  },
  async update(store: Store): Promise<void> {
    await apiRequest<void>(`/stores/${store.storeID}`, {
      method: 'PUT',
      body: store,
      responseType: 'void',
    });
  },
  async delete(storeId: number): Promise<void> {
    await apiRequest<void>(`/stores/${storeId}`, { method: 'DELETE', responseType: 'void' });
  },
};

export const permissionApi = {
  async getAll(): Promise<Permission[]> {
    const { data } = await apiRequest<Permission[]>('/permissions');
    return data ?? [];
  },
  async replaceForUser(userId: number, permissionIds: number[]): Promise<void> {
    await apiRequest<void>(`/user-permissions/${userId}`, {
      method: 'DELETE',
      responseType: 'void',
    });
    const dtos: UserPermissionDTO[] = permissionIds.map((permissionID) => ({
      userID: userId,
      permissionID,
    }));
    for (const chunk of chunkArray(dtos, 500)) {
      await apiRequest<void>('/user-permissions', {
        method: 'POST',
        body: chunk,
        responseType: 'void',
      });
    }
  },
};

export const employmentApi = {
  async replaceForUser(userId: number, storeIds: number[]): Promise<void> {
    await apiRequest<void>(`/employments/${userId}`, {
      method: 'DELETE',
      responseType: 'void',
    });
    const rows: Employment[] = storeIds.map((storeID) => ({ userID: userId, storeID }));
    for (const chunk of chunkArray(rows, 500)) {
      await apiRequest<void>('/employments', {
        method: 'POST',
        body: chunk,
        responseType: 'void',
      });
    }
  },
};

// =========================================================================
// EOD & Till Reports & Live Z
// =========================================================================
export const eodApi = {
  async getRange(storeId: number, startDate: string, endDate: string): Promise<EODDataPoint[]> {
    const q = new URLSearchParams({ storeId: String(storeId), startDate, endDate });
    const { data } = await apiRequest<EODDataPoint[]>(`/eod?${q}`);
    return data ?? [];
  },
  async create(point: EODDataPoint): Promise<EODDataPoint> {
    const { data } = await apiRequest<EODDataPoint>('/eod', { method: 'POST', body: point });
    return data;
  },
  async update(point: EODDataPoint): Promise<void> {
    await apiRequest<void>('/eod', { method: 'PUT', body: point, responseType: 'void' });
  },
};

const Z_STATUS_TTL_MS = 30_000;
const zStatusCache = new Map<number, { value: ZConnectionStatus; expiresAt: number }>();
const zStatusInFlight = new Map<number, Promise<ZConnectionStatus>>();

export function resetZStatusCache() {
  zStatusCache.clear();
  zStatusInFlight.clear();
}

export const zDataApi = {
  async getStatus(storeId: number, forceRefresh = false): Promise<ZConnectionStatus> {
    const now = Date.now();
    if (!forceRefresh) {
      const cached = zStatusCache.get(storeId);
      if (cached && cached.expiresAt > now) {
        return cached.value;
      }
      const pending = zStatusInFlight.get(storeId);
      if (pending) {
        return pending;
      }
    }
    const req = apiRequest<ZConnectionStatus>(`/z-data/status?storeId=${storeId}`)
      .then(({ data }) => {
        zStatusCache.set(storeId, { value: data, expiresAt: Date.now() + Z_STATUS_TTL_MS });
        return data;
      })
      .finally(() => {
        zStatusInFlight.delete(storeId);
      });
    zStatusInFlight.set(storeId, req);
    return req;
  },
  async testConnection(storeId: number): Promise<ZConnectionTest> {
    const { data } = await apiRequest<ZConnectionTest>(`/z-data/test?storeId=${storeId}`);
    return data;
  },
  async lookupInvoice(storeId: number, invoiceNumber: string): Promise<ZInvoiceLookupRow[]> {
    const { data } = await apiRequest<{ rows?: ZInvoiceLookupRow[] }>(
      `/z-data/invoices/${encodePathSegment(invoiceNumber)}?storeId=${storeId}`
    );
    return data?.rows ?? [];
  },
};

const LIVE_SCRIPT_KEYS = new Set(['Script Count', 'Govt Recovery']);

export const tillReportApi = {
  async getCached(
    storeId: number,
    startDate: string,
    endDate: string
  ): Promise<TillReportDataPoint[]> {
    const q = new URLSearchParams({ storeId: String(storeId), startDate, endDate });
    const { data } = await apiRequest<TillReportDataPoint[]>(`/till-report?${q}`);
    return data ?? [];
  },
  async refreshAll(
    storeId: number,
    startDate: string,
    endDate: string
  ): Promise<TillReportDataPoint[]> {
    const q = new URLSearchParams({ storeId: String(storeId), startDate, endDate });
    try {
      const { data } = await apiRequest<TillReportDataPoint[]>(`/till-report/refresh?${q}`, {
        method: 'POST',
      });
      return data ?? [];
    } catch (err) {
      throw new LiveZUnavailableException(
        err instanceof Error ? err.message : 'Unable to refresh live till report'
      );
    }
  },
  async refreshScriptTotals(
    storeId: number,
    startDate: string,
    endDate: string
  ): Promise<TillReportDataPoint[]> {
    const q = new URLSearchParams({ storeId: String(storeId), startDate, endDate });
    try {
      const { data } = await apiRequest<TillReportDataPoint[]>(
        `/till-report/refresh/script-totals?${q}`,
        { method: 'POST' }
      );
      return data ?? [];
    } catch (err) {
      throw new LiveZUnavailableException(
        err instanceof Error ? err.message : 'Unable to refresh live script totals'
      );
    }
  },
  async getDataPoints(
    storeId: number,
    startDate: string,
    endDate: string,
    liveZEnabled: boolean
  ): Promise<TillReportDataPoint[]> {
    if (!liveZEnabled) {
      return this.getCached(storeId, startDate, endDate);
    }
    if (!shouldAutoSyncRangeFromZ(endDate, true)) {
      const cached = await this.getCached(storeId, startDate, endDate);
      if (cached.some((p) => LIVE_SCRIPT_KEYS.has(p.key))) {
        return cached;
      }
      try {
        const fresh = await this.refreshScriptTotals(storeId, startDate, endDate);
        const filtered = cached.filter((p) => !LIVE_SCRIPT_KEYS.has(p.key));
        return [...filtered, ...fresh];
      } catch {
        return cached;
      }
    }
    const [cached, freshResult] = await Promise.all([
      this.getCached(storeId, startDate, endDate),
      this.refreshScriptTotals(storeId, startDate, endDate).catch(() => null),
    ]);
    if (!freshResult) return cached;
    const filtered = cached.filter((p) => !LIVE_SCRIPT_KEYS.has(p.key));
    return [...filtered, ...freshResult];
  },
  async getForExport(
    storeId: number,
    startDate: string,
    endDate: string,
    liveZEnabled: boolean
  ): Promise<TillReportDataPoint[]> {
    return liveZEnabled
      ? this.refreshAll(storeId, startDate, endDate)
      : this.getCached(storeId, startDate, endDate);
  },
  async getByKey(
    storeId: number,
    startDate: string,
    endDate: string,
    key: string,
    liveZEnabled: boolean,
    forceRefresh = false
  ): Promise<TillReportDataPoint[]> {
    const q = new URLSearchParams({ storeId: String(storeId), startDate, endDate, key });
    const useRefresh = forceRefresh || (liveZEnabled && LIVE_SCRIPT_KEYS.has(key));
    if (useRefresh) {
      try {
        const { data } = await apiRequest<TillReportDataPoint[]>(
          `/till-report/refresh/by-key?${q}`,
          { method: 'POST' }
        );
        return data ?? [];
      } catch (err) {
        throw new LiveZUnavailableException(
          err instanceof Error ? err.message : `Unable to refresh ${key} from Z`
        );
      }
    }
    const { data } = await apiRequest<TillReportDataPoint[]>(`/till-report/by-key?${q}`);
    return data ?? [];
  },
  async importRows(rows: TillReportDataPoint[]): Promise<void> {
    for (const chunk of chunkArray(rows, 1000)) {
      await apiRequest<void>('/till-report/import', {
        method: 'POST',
        body: chunk,
        responseType: 'void',
      });
    }
  },
};

// =========================================================================
// Account Payments & Contacts
// =========================================================================
export const accountPaymentApi = {
  async getMonth(storeId: number, yearMonth: string): Promise<AccountPayment[]> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth });
    const { data } = await apiRequest<AccountPayment[]>(`/account-payments?${q}`);
    return data ?? [];
  },
  async create(payment: AccountPayment): Promise<void> {
    await apiRequest<void>('/account-payments', {
      method: 'POST',
      body: payment,
      responseType: 'void',
    });
  },
  async update(originalInvoiceNo: string, payment: AccountPayment): Promise<void> {
    await apiRequest<void>(`/account-payments/${encodePathSegment(originalInvoiceNo)}`, {
      method: 'PUT',
      body: payment,
      responseType: 'void',
    });
  },
  async deleteAndVerify(
    storeId: number,
    invoiceNumber: string,
    yearMonth: string
  ): Promise<AccountPayment[]> {
    await apiRequest<void>(
      `/account-payments/${storeId}/${encodePathSegment(invoiceNumber)}`,
      { method: 'DELETE', responseType: 'void' }
    );
    const refreshed = await this.getMonth(storeId, yearMonth);
    if (refreshed.some((p) => p.invoiceNumber === invoiceNumber)) {
      throw new Error(
        `Payment "${invoiceNumber}" is still present after deletion. Please verify Alpha API is updated.`
      );
    }
    return refreshed;
  },
  async getTotal(storeId: number, yearMonth: string, type: 'CPA' | 'TAC' | 'OTHER'): Promise<number> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth, type });
    const { data } = await apiRequest<number>(`/account-payments/total?${q}`);
    return Number(data ?? 0);
  },
};

export const accountPaymentContactApi = {
  async getAll(storeId: number): Promise<AccountPaymentContact[]> {
    const { data } = await apiRequest<AccountPaymentContact[]>(
      `/account-payment-contacts?storeId=${storeId}`
    );
    return data ?? [];
  },
  async create(contact: Omit<AccountPaymentContact, 'contactID'>): Promise<void> {
    await apiRequest<void>('/account-payment-contacts', {
      method: 'POST',
      body: { contactID: 0, ...contact },
      responseType: 'void',
    });
  },
  async update(contact: AccountPaymentContact): Promise<void> {
    await apiRequest<void>(`/account-payment-contacts/${contact.contactID}`, {
      method: 'PUT',
      body: contact,
      responseType: 'void',
    });
  },
  async delete(contactId: number): Promise<void> {
    await apiRequest<void>(`/account-payment-contacts/${contactId}`, {
      method: 'DELETE',
      responseType: 'void',
    });
  },
};

// =========================================================================
// Invoices, Credits & Invoice Suppliers
// =========================================================================
export const invoiceApi = {
  async getTableData(storeId: number, yearMonth: string): Promise<Invoice[]> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth });
    try {
      const { data } = await apiRequest<Invoice[]>(`/invoices/reconciliation/table-data?${q}`);
      return data ?? [];
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        const { data } = await apiRequest<Invoice[]>(`/invoices/table-data?${q}`);
        return data ?? [];
      }
      throw err;
    }
  },
  async getTotal(storeId: number, yearMonth: string): Promise<number> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth });
    const { data } = await apiRequest<number>(`/invoices/total?${q}`);
    return Number(data ?? 0);
  },
  async getSingle(storeId: number, invoiceId: string): Promise<Invoice | null> {
    try {
      const { data } = await apiRequest<Invoice | null>(
        `/invoices/${encodePathSegment(invoiceId)}?storeId=${storeId}`
      );
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
  async checkDuplicate(
    storeId: number,
    supplierId: number,
    invoiceId: string
  ): Promise<boolean> {
    const q = new URLSearchParams({
      invoiceId,
      storeId: String(storeId),
      supplierId: String(supplierId),
    });
    const { data } = await apiRequest<boolean>(`/invoices/check-duplicate?${q}`);
    return Boolean(data);
  },
  async create(invoice: Invoice): Promise<void> {
    await apiRequest<void>('/invoices', { method: 'POST', body: invoice, responseType: 'void' });
  },
  async update(
    originalInvoiceNo: string,
    storeId: number,
    supplierId: number,
    invoice: Invoice
  ): Promise<void> {
    const q = new URLSearchParams({ storeId: String(storeId), supplierId: String(supplierId) });
    await apiRequest<void>(`/invoices/${encodePathSegment(originalInvoiceNo)}?${q}`, {
      method: 'PUT',
      body: invoice,
      responseType: 'void',
    });
  },
  async saveOrUpdate(
    invoice: Invoice,
    originalInvoiceNo?: string,
    originalSupplierId?: number
  ): Promise<void> {
    const dup = await this.checkDuplicate(
      invoice.storeID,
      originalSupplierId ?? invoice.supplierID,
      originalInvoiceNo ?? invoice.invoiceNo
    );
    if (dup) {
      await this.update(
        originalInvoiceNo ?? invoice.invoiceNo,
        invoice.storeID,
        originalSupplierId ?? invoice.supplierID,
        invoice
      );
    } else {
      await this.create(invoice);
    }
  },
  async delete(invoiceId: string, storeId: number, supplierId: number): Promise<void> {
    const q = new URLSearchParams({ storeId: String(storeId), supplierId: String(supplierId) });
    await apiRequest<void>(`/invoices/${encodePathSegment(invoiceId)}?${q}`, {
      method: 'DELETE',
      responseType: 'void',
    });
  },
  async importData(storeId: number, points: CellDataPoint[]): Promise<void> {
    for (const chunk of chunkArray(points, 1000)) {
      await apiRequest<void>(`/invoices/import-data?storeId=${storeId}`, {
        method: 'POST',
        body: chunk,
        responseType: 'void',
      });
    }
  },
  async resolveReconciliation(
    storeId: number,
    rows: ScannedInvoice[],
    mode: 'cached' | 'resolve' | 'refresh-batch',
    onProgress?: (completed: number, total: number) => void
  ): Promise<Invoice[]> {
    const hasCredits = rows.some((r) => r.documentType === 'CREDIT');
    const endpoint = hasCredits
      ? `/invoices/reconciliation/documents/${mode}?storeId=${storeId}`
      : `/invoices/reconciliation/${mode}?storeId=${storeId}`;

    if (mode === 'cached') {
      const { data } = await apiRequest<Invoice[]>(endpoint, { method: 'POST', body: rows });
      onProgress?.(rows.length, rows.length);
      return data ?? [];
    }

    const chunks = chunkArray(rows, 50);
    const out: Invoice[] = [];
    let completed = 0;
    for (const chunk of chunks) {
      const { data } = await apiRequest<Invoice[]>(endpoint, { method: 'POST', body: chunk });
      if (data) out.push(...data);
      completed += chunk.length;
      onProgress?.(completed, rows.length);
    }
    return out;
  },
  async refreshSingleReconciliation(storeId: number, row: ScannedInvoice): Promise<Invoice[]> {
    const endpoint =
      row.documentType === 'CREDIT'
        ? `/credits/reconciliation/refresh?storeId=${storeId}`
        : `/invoices/reconciliation/refresh?storeId=${storeId}`;
    const { data } = await apiRequest<Invoice[]>(endpoint, { method: 'POST', body: row });
    return data ?? [];
  },
};

export const creditApi = {
  async getTableData(storeId: number, yearMonth: string): Promise<Credit[]> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth });
    try {
      const { data } = await apiRequest<Credit[]>(`/credits/reconciliation/table-data?${q}`);
      return data ?? [];
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        const { data } = await apiRequest<Credit[]>(`/credits?${q}`);
        return data ?? [];
      }
      throw err;
    }
  },
  async getAlphaOnly(storeId: number, yearMonth: string): Promise<Credit[]> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth });
    const { data } = await apiRequest<Credit[]>(`/credits?${q}`);
    return data ?? [];
  },
  async create(credit: Credit): Promise<void> {
    await apiRequest<void>('/credits', { method: 'POST', body: credit, responseType: 'void' });
  },
  async update(credit: Credit): Promise<void> {
    await apiRequest<void>(`/credits/${credit.creditID}`, {
      method: 'PUT',
      body: credit,
      responseType: 'void',
    });
  },
  async saveOrUpdate(credit: Credit): Promise<void> {
    const ym = credit.creditDate.slice(0, 7);
    const existing = await this.getAlphaOnly(credit.storeID, ym);
    const match = existing.find(
      (c) =>
        c.supplierID === credit.supplierID &&
        c.creditNo.toLowerCase() === credit.creditNo.toLowerCase()
    );
    if (match) {
      await this.update({ ...credit, creditID: match.creditID });
    } else {
      await this.create(credit);
    }
  },
  async delete(creditId: number): Promise<void> {
    await apiRequest<void>(`/credits/${creditId}`, { method: 'DELETE', responseType: 'void' });
  },
};

export const invoiceSupplierApi = {
  async getAll(storeId: number): Promise<InvoiceSupplier[]> {
    const { data } = await apiRequest<InvoiceSupplier[]>(`/invoice-suppliers?storeId=${storeId}`);
    return data ?? [];
  },
  async create(supplierName: string, storeID: number): Promise<void> {
    await apiRequest<void>('/invoice-suppliers', {
      method: 'POST',
      body: { contactID: 0, supplierName, storeID },
      responseType: 'void',
    });
  },
  async update(supplier: InvoiceSupplier): Promise<void> {
    await apiRequest<void>(`/invoice-suppliers/${supplier.contactID}`, {
      method: 'PUT',
      body: supplier,
      responseType: 'void',
    });
  },
  async delete(contactId: number): Promise<void> {
    await apiRequest<void>(`/invoice-suppliers/${contactId}`, {
      method: 'DELETE',
      responseType: 'void',
    });
  },
};

// =========================================================================
// BAS, Budget & Expenses, Targets
// =========================================================================
export const basApi = {
  async get(storeId: number, yearMonth: string): Promise<BASCheckerDataPoint | null> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth });
    const { data } = await apiRequest<BASCheckerDataPoint | null>(`/bas-checker?${q}`);
    return data;
  },
  async save(point: BASCheckerDataPoint): Promise<void> {
    await apiRequest<void>('/bas-checker', { method: 'POST', body: point, responseType: 'void' });
  },
};

export const budgetApi = {
  async get(storeId: number, yearMonth: string): Promise<BudgetAndExpensesDataPoint | null> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth });
    const { data } = await apiRequest<BudgetAndExpensesDataPoint | null>(`/budget-expenses?${q}`);
    return data;
  },
  async save(point: BudgetAndExpensesDataPoint): Promise<void> {
    await apiRequest<void>('/budget-expenses', {
      method: 'POST',
      body: point,
      responseType: 'void',
    });
  },
};

export const targetApi = {
  async getMonth(storeId: number, yearMonth: string): Promise<DBTargetDatapoint[]> {
    const q = new URLSearchParams({ storeId: String(storeId), yearMonth });
    const { data } = await apiRequest<DBTargetDatapoint[]>(`/targets?${q}`);
    return data ?? [];
  },
  async save(point: DBTargetDatapoint): Promise<void> {
    await apiRequest<void>('/targets', { method: 'POST', body: point, responseType: 'void' });
  },
  async getByKey(
    storeId: number,
    key: string,
    startDate: string,
    endDate: string
  ): Promise<DBTargetDatapoint[]> {
    const q = new URLSearchParams({ storeId: String(storeId), key, startDate, endDate });
    const { data } = await apiRequest<DBTargetDatapoint[]>(`/targets/targets-by-key?${q}`);
    return data ?? [];
  },
};

// =========================================================================
// Roster & Leave
// =========================================================================
export const rosterApi = {
  async getShifts(storeId: number, startDate: string, endDate: string): Promise<Shift[]> {
    const q = new URLSearchParams({ storeId: String(storeId), startDate, endDate });
    const { data } = await apiRequest<Shift[]>(`/roster/shifts?${q}`);
    return data ?? [];
  },
  async createShift(shift: Partial<Shift>): Promise<void> {
    await apiRequest<void>('/roster/shifts', { method: 'POST', body: shift, responseType: 'void' });
  },
  async updateShift(shiftId: number, shift: Partial<Shift>): Promise<void> {
    await apiRequest<void>(`/roster/shifts/${shiftId}`, {
      method: 'PUT',
      body: shift,
      responseType: 'void',
    });
  },
  async deleteShift(shiftId: number): Promise<void> {
    await apiRequest<void>(`/roster/shifts/${shiftId}`, {
      method: 'DELETE',
      responseType: 'void',
    });
  },
  async setShiftEndDate(shiftId: number, endDate: string): Promise<void> {
    await apiRequest<void>(`/roster/shifts/${shiftId}/end-date?endDate=${endDate}`, {
      method: 'PUT',
      responseType: 'void',
    });
  },
  async getModifications(storeId: number, startDate: string, endDate: string): Promise<Shift[]> {
    const q = new URLSearchParams({ storeId: String(storeId), startDate, endDate });
    const { data } = await apiRequest<Shift[]>(`/roster/shift-modifications?${q}`);
    return data ?? [];
  },
  async createModification(mod: Partial<Shift>): Promise<void> {
    await apiRequest<void>('/roster/shift-modifications', {
      method: 'POST',
      body: mod,
      responseType: 'void',
    });
  },
  async deleteModifications(shiftId: number): Promise<void> {
    await apiRequest<void>(`/roster/shift-modifications/${shiftId}`, {
      method: 'DELETE',
      responseType: 'void',
    });
  },
  async deleteModificationsAfter(shiftId: number, cutoffDate: string): Promise<void> {
    await apiRequest<void>(
      `/roster/shift-modifications/${shiftId}/cutoff?cutoffDate=${cutoffDate}`,
      { method: 'DELETE', responseType: 'void' }
    );
  },
  async getSpecialDates(startDate: string, endDate: string): Promise<SpecialDateObj[]> {
    const q = new URLSearchParams({ startDate, endDate });
    const { data } = await apiRequest<SpecialDateObj[] | null>(`/roster/special-dates?${q}`);
    return data ?? [];
  },
  async saveSpecialDate(obj: SpecialDateObj, isUpdate: boolean): Promise<void> {
    await apiRequest<void>('/roster/special-date', {
      method: isUpdate ? 'PUT' : 'POST',
      body: obj,
      responseType: 'void',
    });
  },
};

export const leaveApi = {
  async getRange(storeId: number, startDate: string, endDate: string): Promise<LeaveRequest[]> {
    const q = new URLSearchParams({ storeId: String(storeId), startDate, endDate });
    const { data } = await apiRequest<LeaveRequest[]>(`/leave?${q}`);
    return data ?? [];
  },
  async create(leave: Partial<LeaveRequest>): Promise<void> {
    await apiRequest<void>('/leave', { method: 'POST', body: leave, responseType: 'void' });
  },
  async update(leave: LeaveRequest): Promise<void> {
    await apiRequest<void>(`/leave/${leave.leaveID}`, {
      method: 'PUT',
      body: leave,
      responseType: 'void',
    });
  },
  async delete(leaveId: number): Promise<void> {
    await apiRequest<void>(`/leave/${leaveId}`, { method: 'DELETE', responseType: 'void' });
  },
};

// =========================================================================
// Document AI (/document-ai/**)
// =========================================================================
async function completeWithIdempotencyCheck(
  batchId: number,
  storeId: number,
  url: string,
  body: unknown
): Promise<void> {
  try {
    await apiRequest<void>(url, {
      method: 'POST',
      body,
      responseType: 'void',
      includeSession: true,
    });
  } catch (err) {
    // Mirror DocumentAiService.completeRequest: verify completion on timeout, 409, or 5xx
    const isClientErrorNotConflict =
      err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 409;
    if (isClientErrorNotConflict) throw err;
    try {
      const detail = await documentAiApi.getBatchDetail(batchId, storeId);
      if (detail?.batch?.status === 'COMPLETED') return;
    } catch {
      // ignore fallback check failure
    }
    throw err;
  }
}

export const documentAiApi = {
  async getDriveStatus(storeId: number): Promise<DriveStatus> {
    const { data } = await apiRequest<DriveStatus>(
      `/document-ai/stores/${storeId}/drive/status`,
      { includeSession: true }
    );
    return data;
  },
  async connectDrive(storeId: number): Promise<{ authorizationUrl: string }> {
    const { data } = await apiRequest<{ authorizationUrl: string }>(
      `/document-ai/stores/${storeId}/drive/connect`,
      { method: 'POST', includeSession: true }
    );
    return data;
  },
  async disconnectDrive(storeId: number): Promise<void> {
    await apiRequest<void>(`/document-ai/stores/${storeId}/drive`, {
      method: 'DELETE',
      responseType: 'void',
      includeSession: true,
    });
  },
  async listDriveFolders(storeId: number, parentId?: string): Promise<DriveFolder[]> {
    const q = parentId ? `?parentId=${encodeURIComponent(parentId)}` : '';
    const { data } = await apiRequest<DriveFolder[]>(
      `/document-ai/stores/${storeId}/drive/folders${q}`,
      { includeSession: true }
    );
    return data ?? [];
  },
  async getWatchFolders(storeId: number): Promise<WatchFolder[]> {
    const { data } = await apiRequest<WatchFolder[]>(
      `/document-ai/stores/${storeId}/drive/watch-folders`,
      { includeSession: true }
    );
    return data ?? [];
  },
  async saveWatchFolders(storeId: number, folders: WatchFolderInput[]): Promise<WatchFolder[]> {
    const { data } = await apiRequest<WatchFolder[]>(
      `/document-ai/stores/${storeId}/drive/watch-folders`,
      { method: 'PUT', body: folders, includeSession: true }
    );
    return data ?? [];
  },
  async getSchedule(storeId: number): Promise<ScanSchedule> {
    const { data } = await apiRequest<ScanSchedule>(
      `/document-ai/stores/${storeId}/schedule`,
      { includeSession: true }
    );
    return data;
  },
  async saveSchedule(
    storeId: number,
    input: { enabled: boolean; intervalMinutes: number }
  ): Promise<ScanSchedule> {
    const { data } = await apiRequest<ScanSchedule>(
      `/document-ai/stores/${storeId}/schedule`,
      { method: 'PUT', body: input, includeSession: true }
    );
    return data;
  },
  async scanNow(storeId: number): Promise<void> {
    await apiRequest<void>(`/document-ai/stores/${storeId}/scan-now`, {
      method: 'POST',
      responseType: 'void',
      includeSession: true,
    });
  },
  async getReviewQueue(storeId: number): Promise<BatchSummary[]> {
    const { data } = await apiRequest<BatchSummary[]>(
      `/document-ai/stores/${storeId}/review-queue`,
      { includeSession: true }
    );
    return data ?? [];
  },
  async getBatchDetail(batchId: number, storeId: number): Promise<BatchDetail> {
    const { data } = await apiRequest<BatchDetail>(
      `/document-ai/review-batches/${batchId}?storeId=${storeId}`,
      { includeSession: true }
    );
    return data;
  },
  async getStatementComparison(batchId: number, storeId: number): Promise<StatementComparison> {
    const { data } = await apiRequest<StatementComparison>(
      `/document-ai/review-batches/${batchId}/statement-comparison?storeId=${storeId}`,
      { includeSession: true }
    );
    return data;
  },
  async getDocumentPdf(documentId: number, storeId: number): Promise<ArrayBuffer> {
    const { data } = await apiRequest<ArrayBuffer>(
      `/document-ai/review-documents/${documentId}/pdf?storeId=${storeId}`,
      { responseType: 'arrayBuffer', includeSession: true }
    );
    return data;
  },
  async completeInvoiceBatch(
    batchId: number,
    storeId: number,
    entered: EnteredDocument[]
  ): Promise<void> {
    await completeWithIdempotencyCheck(
      batchId,
      storeId,
      `/document-ai/review-batches/${batchId}/complete?storeId=${storeId}`,
      entered
    );
  },
  async completeStatementBatch(
    batchId: number,
    storeId: number,
    completion: StatementCompletion
  ): Promise<void> {
    await completeWithIdempotencyCheck(
      batchId,
      storeId,
      `/document-ai/review-batches/${batchId}/complete-statement?storeId=${storeId}`,
      completion
    );
  },
  async retryBatch(batchId: number, storeId: number): Promise<void> {
    await apiRequest<void>(`/document-ai/review-batches/${batchId}/retry?storeId=${storeId}`, {
      method: 'POST',
      responseType: 'void',
      includeSession: true,
    });
  },
  async rescanBatch(batchId: number, storeId: number): Promise<void> {
    await apiRequest<void>(`/document-ai/review-batches/${batchId}/rescan?storeId=${storeId}`, {
      method: 'POST',
      responseType: 'void',
      includeSession: true,
    });
  },
  async rescanDocument(documentId: number, storeId: number): Promise<void> {
    await apiRequest<void>(
      `/document-ai/review-documents/${documentId}/rescan?storeId=${storeId}`,
      { method: 'POST', responseType: 'void', includeSession: true }
    );
  },
  async dismissBatch(batchId: number, storeId: number): Promise<void> {
    await apiRequest<void>(`/document-ai/review-batches/${batchId}/dismiss?storeId=${storeId}`, {
      method: 'POST',
      responseType: 'void',
      includeSession: true,
    });
  },
  async dismissDocument(documentId: number, storeId: number): Promise<void> {
    await apiRequest<void>(
      `/document-ai/review-documents/${documentId}/dismiss?storeId=${storeId}`,
      { method: 'POST', responseType: 'void', includeSession: true }
    );
  },
  async deleteBatch(batchId: number, storeId: number): Promise<void> {
    await apiRequest<void>(`/document-ai/review-batches/${batchId}?storeId=${storeId}`, {
      method: 'DELETE',
      responseType: 'void',
      includeSession: true,
    });
  },
  async deleteDocument(documentId: number, storeId: number): Promise<void> {
    await apiRequest<void>(`/document-ai/review-documents/${documentId}?storeId=${storeId}`, {
      method: 'DELETE',
      responseType: 'void',
      includeSession: true,
    });
  },
};

// =========================================================================
// WebAuthn Passkeys, Session Hydration & Remote-Triage Shop Fallbacks
// =========================================================================
export interface WebAuthnOptionsEnvelope {
  challengeId: string;
  publicKey: Record<string, any>;
  username?: string | null;
  displayName?: string | null;
  deviceLabel?: string | null;
}

export const authApi = {
  async getSessionMe(): Promise<SessionMeResponse> {
    const { data } = await apiRequest<SessionMeResponse>('/auth/me');
    return data;
  },
  async passkeyLoginOptions(username?: string): Promise<WebAuthnOptionsEnvelope> {
    const { data } = await apiRequest<WebAuthnOptionsEnvelope>('/auth/passkey/login/options', {
      method: 'POST',
      body: { username: username?.trim() || null },
    });
    return data;
  },
  async passkeyLoginVerify(challengeId: string, credential: Record<string, unknown>): Promise<User> {
    const { data, headers } = await apiRequest<User>('/auth/passkey/login/verify', {
      method: 'POST',
      body: { challengeId, credential },
    });
    const session = headers.get('X-Alpha-Session');
    if (session) setAlphaSession(session);
    return data;
  },
  async passkeyRegisterOptions(params: {
    inviteToken?: string;
    deviceName?: string;
  } = {}): Promise<WebAuthnOptionsEnvelope> {
    const { data } = await apiRequest<WebAuthnOptionsEnvelope>('/auth/passkey/register/options', {
      method: 'POST',
      body: {
        inviteToken: params.inviteToken || null,
        deviceName: params.deviceName || null,
      },
    });
    return data;
  },
  async passkeyRegisterVerify(params: {
    challengeId: string;
    credential: Record<string, unknown>;
    deviceName?: string;
    inviteToken?: string;
  }): Promise<{ passkey: PasskeySummary; user: User }> {
    const { data, headers } = await apiRequest<{ passkey: PasskeySummary; user: User }>(
      '/auth/passkey/register/verify',
      {
        method: 'POST',
        body: {
          challengeId: params.challengeId,
          credential: params.credential,
          deviceName: params.deviceName || null,
          inviteToken: params.inviteToken || null,
        },
      }
    );
    const session = headers.get('X-Alpha-Session');
    if (session) setAlphaSession(session);
    return data;
  },
  async previewInvite(token: string): Promise<PasskeyInvitePreview> {
    const { data } = await apiRequest<PasskeyInvitePreview>(
      `/auth/invites/preview?token=${encodeURIComponent(token)}`
    );
    return data;
  },
  async getMyPasskeys(): Promise<PasskeySummary[]> {
    const { data } = await apiRequest<PasskeySummary[]>('/web-auth/passkeys/me');
    return data ?? [];
  },
  async deletePasskey(credentialRowId: number): Promise<void> {
    await apiRequest<void>(`/web-auth/passkeys/${credentialRowId}`, {
      method: 'DELETE',
      responseType: 'void',
    });
  },
  async getUserPasskeys(userId: number): Promise<UserPasskeyAdminInfo> {
    const { data } = await apiRequest<UserPasskeyAdminInfo>(`/web-auth/users/${userId}/passkeys`);
    return data;
  },
  async updateUserAuthSettings(userId: number, requirePasskeyAlways: boolean): Promise<void> {
    await apiRequest<void>(`/web-auth/users/${userId}/settings`, {
      method: 'PUT',
      body: { requirePasskeyAlways },
      responseType: 'void',
    });
  },
  async createInvite(params: {
    userId: number;
    deviceLabel: string;
    expiresInMinutes?: number;
  }): Promise<PasskeyInviteCreated> {
    const { data } = await apiRequest<PasskeyInviteCreated>('/web-auth/invites', {
      method: 'POST',
      body: params,
    });
    return data;
  },
  async revokeInvite(tokenHash: string): Promise<void> {
    await apiRequest<void>(`/web-auth/invites/${encodePathSegment(tokenHash)}`, {
      method: 'DELETE',
      responseType: 'void',
    });
  },
  async revokeUserSessions(userId: number): Promise<void> {
    await apiRequest<void>(`/web-auth/users/${userId}/revoke-sessions`, {
      method: 'POST',
      responseType: 'void',
    });
  },
  async listShopFallbacks(): Promise<ShopFallbackSummary[]> {
    const { data } = await apiRequest<ShopFallbackSummary[]>('/web-auth/shop-fallbacks');
    return data ?? [];
  },
  async createShopFallback(params: {
    label: string;
    durationHours: number;
  }): Promise<ShopFallbackCreated> {
    const { data } = await apiRequest<ShopFallbackCreated>('/web-auth/shop-fallbacks', {
      method: 'POST',
      body: params,
    });
    return data;
  },
  async revokeShopFallback(tokenHash: string): Promise<void> {
    await apiRequest<void>(`/web-auth/shop-fallbacks/${encodePathSegment(tokenHash)}`, {
      method: 'DELETE',
      responseType: 'void',
    });
  },
  async redeemShopFallback(token: string): Promise<{ valid: boolean; label: string; expiresAt: string }> {
    const { data } = await apiRequest<{ valid: boolean; label: string; expiresAt: string }>(
      '/auth/shop-fallback/redeem',
      {
        method: 'POST',
        body: { token },
      }
    );
    return data;
  },
  async clearShopFallback(): Promise<void> {
    await apiRequest<void>('/auth/shop-fallback/clear', {
      method: 'POST',
      responseType: 'void',
    });
  },
};
