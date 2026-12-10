import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import { accountPaymentApi, accountPaymentContactApi } from '../api/services';
import { ApiError } from '../api/client';
import { PERMISSIONS, hasPermission } from '../domain/permissions';
import { formatDateAU } from '../domain/rosterUtils';
import { formatCurrency } from '../domain/tillBalance';
import { buildXeroAccountPaymentsCsv, triggerBrowserDownload } from '../domain/xeroExporter';
import { MonthYearSelector } from '../components/fx/MonthYearSelector';
import { SlideOverDrawer } from '../components/fx/SlideOverDrawer';
import { ActionableFilterComboBox } from '../components/fx/ActionableFilterComboBox';
import { MfxDatePicker } from '../components/fx/MfxDatePicker';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { FxIcon } from '../components/fx/Icons';
import { useIsCompact, useViewportTier } from '../components/fx/useViewport';
import type { AccountPayment, AccountPaymentContact } from '../types/domain';

const TAX_RATES = [
  'BAS Excluded',
  'GST Free Expenses',
  'GST Free Income',
  'GST on Expenses',
  'GST on Imports',
  'GST on Income',
];

/**
 * Exact web counterpart of AccountPaymentsPage.fxml + AccountPaymentsPageController.java
 * + AddNewContactDialog + ManageContactsDialog (verified against 06-account-payments.png).
 */
export function AccountPaymentsPage() {
  const { user, currentStore, currentDate, setCurrentDate } = useAuth();
  const dialogPane = useDialogPane();
  const tier = useViewportTier();
  const isDesktop = tier === 'desktop';
  const isTablet = tier === 'tablet';
  const isMobile = tier === 'mobile';
  const yearMonth = currentDate.slice(0, 7);
  const canEdit = hasPermission(user, PERMISSIONS.ACCOUNT_PAYMENTS_EDIT);
  const canExport = hasPermission(user, PERMISSIONS.ACCOUNT_PAYMENTS_EXPORT);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [payments, setPayments] = useState<AccountPayment[]>([]);
  const [contacts, setContacts] = useState<AccountPaymentContact[]>([]);

  // Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingOriginal, setEditingOriginal] = useState<AccountPayment | null>(null);
  const [form, setForm] = useState({
    contactID: null as number | null,
    invoiceNumber: '',
    invDate: currentDate,
    dueDate: currentDate,
    description: '',
    unitAmount: '',
    accountAdjusted: false,
    taxRate: 'GST Free Income',
  });

  const loadMonth = useCallback(async () => {
    if (!currentStore) return;
    setLoading(true);
    try {
      const [pRows, cRows] = await Promise.all([
        accountPaymentApi.getMonth(currentStore.storeID, yearMonth),
        accountPaymentContactApi.getAll(currentStore.storeID),
      ]);
      setPayments(pRows);
      setContacts(cRows);
    } catch (err) {
      await dialogPane.showError('Error loading account payments', err);
    } finally {
      setLoading(false);
    }
  }, [currentStore, yearMonth, dialogPane]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const contactTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of payments) {
      map.set(p.contactName, (map.get(p.contactName) || 0) + Number(p.unitAmount || 0));
    }
    return Array.from(map.entries())
      .map(([contactName, totalValue]) => ({ contactName, totalValue }))
      .sort((a, b) => a.contactName.localeCompare(b.contactName));
  }, [payments]);

  const grandTotal = useMemo(
    () => payments.reduce((acc, p) => acc + Number(p.unitAmount || 0), 0),
    [payments]
  );

  const resetFormForAdd = () => {
    setEditingOriginal(null);
    setForm({
      contactID: null,
      invoiceNumber: '',
      invDate: `${yearMonth}-01`,
      dueDate: `${yearMonth}-01`,
      description: '',
      unitAmount: '',
      accountAdjusted: false,
      taxRate: 'GST Free Income',
    });
  };

  const openAddDrawer = () => {
    if (!canEdit) return;
    resetFormForAdd();
    setDrawerOpen(true);
  };

  const openEditDrawer = (row: AccountPayment) => {
    if (!canEdit) return;
    setEditingOriginal(row);
    setForm({
      contactID: row.contactID,
      invoiceNumber: row.invoiceNumber,
      invDate: row.invDate,
      dueDate: row.dueDate,
      description: row.description || '',
      unitAmount: String(row.unitAmount),
      accountAdjusted: Boolean(row.accountAdjusted),
      taxRate: row.taxRate || 'GST Free Income',
    });
    setDrawerOpen(true);
  };

  const openAddContactDialog = () => {
    if (!currentStore) return;
    const storeId = currentStore.storeID;
    let contactName = '';
    let accountCode = '200';
    dialogPane.showBlank((close) => {
      function AddContactBody() {
        const [name, setName] = useState(contactName);
        const [code, setCode] = useState(accountCode);
        const [busy, setBusy] = useState(false);
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, paddingTop: 14, width: 'min(340px, 100%)' }}>
            <div className="mfx-field">
              <label className="mfx-field-label">Contact Name</label>
              <div className="mfx-input-wrap">
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
              </div>
            </div>
            <div className="mfx-field">
              <label className="mfx-field-label">Account Code</label>
              <div className="mfx-input-wrap">
                <input value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="mfx-btn mfx-btn-outline" onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                disabled={!name.trim() || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await accountPaymentContactApi.create({
                      contactName: name.trim(),
                      accountCode: code.trim() || '200',
                      storeID: storeId,
                    });
                    const updated = await accountPaymentContactApi.getAll(storeId);
                    setContacts(updated);
                    const created = updated.find((c) => c.contactName === name.trim());
                    if (created) setForm((f) => ({ ...f, contactID: created.contactID }));
                    close();
                  } catch (err) {
                    await dialogPane.showError('Failed to create contact', err);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Add new Contact
              </button>
            </div>
          </div>
        );
      }
      return <AddContactBody />;
    });
  };

  const openManageContactsDialog = () => {
    if (!currentStore) return;
    const storeId = currentStore.storeID;
    dialogPane.showBlank((close) => {
      function ManageContactsBody() {
        const compact = useIsCompact();
        const [list, setList] = useState<AccountPaymentContact[]>(contacts);
        const [editingId, setEditingId] = useState<number | null>(null);
        const [draftName, setDraftName] = useState('');
        const [draftCode, setDraftCode] = useState('');

        const refresh = async () => {
          const fresh = await accountPaymentContactApi.getAll(storeId);
          setList(fresh);
          setContacts(fresh);
        };

        const startEdit = (c: AccountPaymentContact) => {
          setEditingId(c.contactID);
          setDraftName(c.contactName);
          setDraftCode(c.accountCode || '200');
        };

        const saveEdit = async (c: AccountPaymentContact) => {
          await accountPaymentContactApi.update({
            ...c,
            contactName: draftName.trim() || c.contactName,
            accountCode: draftCode.trim() || '200',
          });
          setEditingId(null);
          await refresh();
        };

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: 'min(420px, 100%)', paddingTop: 12 }}>
            <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>
              {compact ? 'Tap a contact or Edit to update' : 'Double-click to edit a contact'}
            </div>
            <div className="fx-table-wrap" style={{ maxHeight: 320 }}>
              <table className="fx-table fx-table-fill">
                <thead>
                  <tr>
                    <th className="fx-col-fill" style={{ textAlign: 'left' }}>Contact Name</th>
                    <th>Account Code</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((c) => {
                    const isRowEditing = editingId === c.contactID;
                    return (
                      <tr
                        key={c.contactID}
                        onClick={
                          compact && !isRowEditing
                            ? () => startEdit(c)
                            : undefined
                        }
                        onDoubleClick={() => startEdit(c)}
                      >
                        <td className="fx-col-fill">
                          {isRowEditing ? (
                            <input
                              autoFocus
                              value={draftName}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setDraftName(e.target.value)}
                              onKeyDown={async (e) => {
                                if (e.key === 'Enter') await saveEdit(c);
                              }}
                              style={{
                                width: '100%',
                                padding: '2px 4px',
                                background: 'var(--alpha-input-bg)',
                                color: 'var(--alpha-text-dark)',
                                border: '1px solid var(--alpha-border)',
                                borderRadius: 4,
                              }}
                            />
                          ) : (
                            c.contactName
                          )}
                        </td>
                        <td>
                          {isRowEditing ? (
                            <input
                              value={draftCode}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setDraftCode(e.target.value)}
                              onKeyDown={async (e) => {
                                if (e.key === 'Enter') await saveEdit(c);
                              }}
                              style={{
                                width: 64,
                                padding: '2px 4px',
                                background: 'var(--alpha-input-bg)',
                                color: 'var(--alpha-text-dark)',
                                border: '1px solid var(--alpha-border)',
                                borderRadius: 4,
                              }}
                            />
                          ) : (
                            c.accountCode || '200'
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {isRowEditing ? (
                              <button
                                type="button"
                                className="mfx-btn mfx-btn-primary"
                                style={{ height: compact ? 30 : 24, padding: '0 8px', fontSize: 11 }}
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  await saveEdit(c);
                                }}
                              >
                                Save
                              </button>
                            ) : (
                              compact && (
                                <button
                                  type="button"
                                  className="mfx-btn mfx-btn-outline"
                                  style={{ height: 30, padding: '0 8px', fontSize: 11 }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startEdit(c);
                                  }}
                                >
                                  Edit
                                </button>
                              )
                            )}
                            <button
                              type="button"
                              className="mfx-btn mfx-btn-danger"
                              style={{ height: compact ? 30 : 24, padding: '0 8px', fontSize: 11 }}
                              onClick={async (e) => {
                                e.stopPropagation();
                                await accountPaymentContactApi.delete(c.contactID);
                                await refresh();
                              }}
                            >
                              X
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="mfx-btn mfx-btn-primary" onClick={close}>
                Done
              </button>
            </div>
          </div>
        );
      }
      return <ManageContactsBody />;
    });
  };

  const handleSave = async () => {
    if (!currentStore || saving) return;
    const contact = contacts.find((c) => c.contactID === form.contactID);
    const amount = Number(form.unitAmount);
    if (!contact || !form.invoiceNumber.trim() || !form.invDate || !form.dueDate || !Number.isFinite(amount)) {
      await dialogPane.showWarning('Incomplete details', 'Please fill in Contact, Invoice Number, Dates, and a valid Unit Amount.');
      return;
    }

    setSaving(true);
    try {
      const payload: AccountPayment = {
        contactID: contact.contactID,
        contactName: contact.contactName,
        storeID: currentStore.storeID,
        invoiceNumber: form.invoiceNumber.trim(),
        invDate: form.invDate,
        dueDate: form.dueDate,
        description: form.description.trim(),
        quantity: 1,
        unitAmount: amount,
        accountAdjusted: form.accountAdjusted,
        accountCode: contact.accountCode || '200',
        taxRate: form.taxRate,
      };

      if (editingOriginal) {
        // Never mutate editingOriginal in place so failed 409 retries keep original key
        await accountPaymentApi.update(editingOriginal.invoiceNumber, payload);
      } else {
        await accountPaymentApi.create(payload);
      }

      // Refresh rows and totals BEFORE reporting success (matches AccountPaymentsPageControllerTest)
      try {
        await loadMonth();
      } catch (refreshErr) {
        await dialogPane.showError('Refresh failed', refreshErr);
        return;
      }

      if (editingOriginal) {
        setDrawerOpen(false);
        await dialogPane.showInfo('Success', 'Account payment updated.');
      } else {
        // Mirror desktop rapid-entry behavior: clear fields and keep drawer open
        resetFormForAdd();
        await dialogPane.showInfo('Success', 'Account payment added.');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await dialogPane.showError(
          'Unable to edit payment',
          'That invoice number already exists for this store (possibly in another month).'
        );
      } else if (err instanceof ApiError && err.status === 404) {
        await dialogPane.showError('Unable to edit payment', 'This account payment no longer exists.');
      } else {
        await dialogPane.showError('Unable to save payment', err);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingOriginal || !currentStore || saving) return;
    const confirmed = await dialogPane.showConfirm(
      'Delete Account Payment',
      `Are you sure you want to delete invoice "${editingOriginal.invoiceNumber}"?`,
      { confirmLabel: 'Delete', danger: true }
    );
    if (!confirmed) return;

    setSaving(true);
    try {
      const refreshed = await accountPaymentApi.deleteAndVerify(
        currentStore.storeID,
        editingOriginal.invoiceNumber,
        yearMonth
      );
      setPayments(refreshed);
      setDrawerOpen(false);
      await dialogPane.showInfo('Success', 'Account payment deleted.');
    } catch (err) {
      await dialogPane.showError('Delete failed', err);
    } finally {
      setSaving(false);
    }
  };

  const handleExportXero = () => {
    if (!currentStore) return;
    const csv = buildXeroAccountPaymentsCsv(payments);
    triggerBrowserDownload(
      `${currentStore.storeName.replace(/\s+/g, '_')}_AccountPayments_${yearMonth}_Xero.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  return (
    <div className="fx-page fx-page-stack-compact">
      <MonthYearSelector
        yearMonth={yearMonth}
        onChange={(ym) => setCurrentDate(`${ym}-01`)}
        loading={loading}
        disabled={saving}
        rightSlot={
          canExport && (
            <button type="button" className="fx-xero-btn" onClick={handleExportXero}>
              <img src="/images/1200px-Xero_software_logo.svg.png" alt="Xero" />
              <span>Export in Xero Format</span>
            </button>
          )
        }
        mobileActions={
          canExport
            ? [
                {
                  key: 'export-xero',
                  label: 'Export in Xero Format',
                  icon: <img src="/images/1200px-Xero_software_logo.svg.png" alt="" />,
                  disabled: saving,
                  onClick: handleExportXero,
                },
              ]
            : undefined
        }
      />

      <div className="fx-split-payments">
        {/* Left column (300px on desktop): Totals card + All Suppliers card matching 06-account-payments.png */}
        <div className="fx-split-payments-left">
          <div className="fx-card" style={{ flex: isDesktop ? 1 : '0 0 auto', overflow: 'hidden' }}>
            {isMobile ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 6,
                    padding: '9px 12px 7px 12px',
                  }}
                >
                  <h2 className="fx-table-header" style={{ fontSize: 15 }}>Totals:</h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <span style={{ color: 'var(--alpha-text)' }}>All Suppliers:</span>
                    <span style={{ fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
                      {formatCurrency(grandTotal)}
                    </span>
                  </div>
                </div>
            ) : (
              <h2 className="fx-table-header" style={{ padding: '14px 16px 10px 16px' }}>
                Totals:
              </h2>
            )}
            <div
              className="fx-table-wrap flush"
              style={isTablet ? { maxHeight: 210 } : isMobile ? { maxHeight: 190 } : undefined}
            >
              <table className="fx-table fx-table-fill fx-table-mfx">
                <thead>
                  <tr>
                    <th className="fx-col-fill">CONTACT</th>
                    <th>TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  {contactTotals.length === 0 ? (
                    <tr>
                      <td colSpan={2} className="fx-table-empty">
                        No totals
                      </td>
                    </tr>
                  ) : (
                    contactTotals.map((ct) => (
                      <tr key={ct.contactName}>
                        <td className="fx-col-fill">{ct.contactName}</td>
                        <td>{formatCurrency(ct.totalValue)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {!isMobile && (
            <div
              className="fx-card"
              style={{
                height: 52,
                padding: '0 16px',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexShrink: 0,
              }}
            >
              <span style={{ fontSize: 14, color: 'var(--alpha-text-dark)' }}>All Suppliers:</span>
              <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
                {formatCurrency(grandTotal)}
              </span>
            </div>
          )}
        </div>

        {/* Right column: Payments List card */}
        <div className="fx-card fx-split-payments-right">
          {isDesktop ? (
            <h2 className="fx-table-header" style={{ padding: '14px 18px 10px 18px' }}>
              Payments List:
            </h2>
          ) : (
            <div style={{ padding: isMobile ? '9px 12px 7px 12px' : '14px 18px 10px 18px' }}>
              <h2 className="fx-table-header" style={isMobile ? { fontSize: 15 } : undefined}>
                Payments List:
              </h2>
              {canEdit && <p className="fx-table-subheader">Tap a payment to edit</p>}
            </div>
          )}

          {isMobile ? (
            <div className="fx-pay-mobile-list">
              {payments.length === 0 ? (
                <div className="fx-table-empty">No account payments for this month</div>
              ) : (
                payments.map((p) => (
                  <div
                    key={`${p.storeID}-${p.invoiceNumber}`}
                    className={`fx-pay-mobile-row${canEdit ? ' interactive' : ''}`}
                    role={canEdit ? 'button' : undefined}
                    tabIndex={canEdit ? 0 : undefined}
                    onClick={() => openEditDrawer(p)}
                    onKeyDown={(e) => {
                      if (canEdit && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        openEditDrawer(p);
                      }
                    }}
                  >
                    <div className="fx-pay-mobile-top">
                      <span className="fx-pay-mobile-contact">{p.contactName}</span>
                      <span className="fx-pay-mobile-amount">{formatCurrency(p.unitAmount)}</span>
                    </div>

                    <div className="fx-pay-mobile-meta">
                      <span>#{p.invoiceNumber}</span>
                      <span>
                        {formatDateAU(p.invDate)} &rarr; {formatDateAU(p.dueDate)}
                      </span>
                      <span className={`fx-pay-status-pill${p.accountAdjusted ? ' adjusted' : ''}`}>
                        {p.accountAdjusted ? 'Adjusted' : 'Not Adjusted'}
                      </span>
                    </div>

                    {p.description && <div className="fx-pay-mobile-desc">{p.description}</div>}
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="fx-table-wrap flush">
              <table className={`fx-table fx-table-fill${isTablet ? ' fx-table-sticky-first' : ''}`}>
                <thead>
                  <tr>
                    <th>CONTACT NAME</th>
                    <th>INVOICE NUMBER</th>
                    <th>INVOICE DATE</th>
                    <th>DUE DATE</th>
                    <th className="fx-col-fill">DESCRIPTION</th>
                    <th>UNIT AMOUNT</th>
                    <th>{'ACCOUNT\nADJUSTED?'}</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="fx-table-empty">
                        No account payments for this month
                      </td>
                    </tr>
                  ) : (
                    payments.map((p) => (
                      <tr
                        key={`${p.storeID}-${p.invoiceNumber}`}
                        style={{ cursor: canEdit ? 'pointer' : 'default' }}
                        onClick={isTablet ? () => openEditDrawer(p) : undefined}
                        onDoubleClick={() => openEditDrawer(p)}
                      >
                        <td>{p.contactName}</td>
                        <td>{p.invoiceNumber}</td>
                        <td>{formatDateAU(p.invDate)}</td>
                        <td>{formatDateAU(p.dueDate)}</td>
                        <td className="fx-col-fill">{p.description}</td>
                        <td>{formatCurrency(p.unitAmount)}</td>
                        <td>{p.accountAdjusted ? 'Yes' : 'No'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Circular + FAB */}
      {canEdit && (
        <button
          type="button"
          className="fx-fab"
          aria-label="Add new account payment"
          onClick={openAddDrawer}
        >
          <FxIcon.Plus size={26} color="#ffffff" />
        </button>
      )}

      {/* 425px Slide-over Add / Edit Account Payment Drawer */}
      <SlideOverDrawer
        open={drawerOpen}
        title={editingOriginal ? 'Edit account payment' : 'Add new account payment'}
        onClose={() => setDrawerOpen(false)}
        onDelete={editingOriginal ? handleDelete : undefined}
        disabled={saving}
      >
        <ActionableFilterComboBox
          label="Contact name"
          placeholder="Select contact..."
          options={contacts.map((c) => ({ key: c.contactID, label: c.contactName, value: c }))}
          selectedKey={form.contactID}
          onSelect={(opt) => setForm((f) => ({ ...f, contactID: opt.value.contactID }))}
          primaryAction={{ label: 'Create New', onClick: openAddContactDialog }}
          secondaryAction={{ label: 'Manage Contacts', onClick: openManageContactsDialog }}
        />

        <div className="mfx-field">
          <label className="mfx-field-label">Invoice Number</label>
          <div className="mfx-input-wrap">
            <input
              value={form.invoiceNumber}
              aria-label="Invoice Number"
              onChange={(e) => setForm((f) => ({ ...f, invoiceNumber: e.target.value }))}
            />
          </div>
        </div>

        <MfxDatePicker
          label="Invoice Date"
          value={form.invDate}
          onChange={(d) => setForm((f) => ({ ...f, invDate: d || f.invDate }))}
        />

        <MfxDatePicker
          label="Due Date"
          value={form.dueDate}
          onChange={(d) => setForm((f) => ({ ...f, dueDate: d || f.dueDate }))}
        />

        <div className="mfx-field">
          <label className="mfx-field-label">Description</label>
          <div className="mfx-input-wrap">
            <input
              value={form.description}
              aria-label="Description"
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </div>
        </div>

        <div className="mfx-field">
          <label className="mfx-field-label">Unit Amount</label>
          <div className="mfx-input-wrap">
            <span className="mfx-input-addon">$</span>
            <input
              type="text"
              value={form.unitAmount}
              aria-label="Unit Amount"
              onChange={(e) => setForm((f) => ({ ...f, unitAmount: e.target.value }))}
            />
          </div>
        </div>

        <label className="mfx-checkbox">
          <input
            type="checkbox"
            checked={form.accountAdjusted}
            onChange={(e) => setForm((f) => ({ ...f, accountAdjusted: e.target.checked }))}
          />
          <span>Account Adjusted?</span>
        </label>

        <div className="mfx-field">
          <label className="mfx-field-label">Tax Rate</label>
          <div className="mfx-input-wrap">
            <select
              value={form.taxRate}
              onChange={(e) => setForm((f) => ({ ...f, taxRate: e.target.value }))}
            >
              {TAX_RATES.map((tr) => (
                <option key={tr} value={tr}>
                  {tr}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          type="button"
          className="mfx-btn mfx-btn-primary"
          disabled={saving}
          onClick={handleSave}
          style={{ height: 42, width: '100%', fontSize: 15, marginTop: 8 }}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </SlideOverDrawer>
    </div>
  );
}
