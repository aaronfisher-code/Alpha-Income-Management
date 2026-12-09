import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import { creditApi, invoiceApi, invoiceSupplierApi, zDataApi } from '../api/services';
import { PERMISSIONS, hasPermission } from '../domain/permissions';
import { addDaysIso, formatDateAU } from '../domain/rosterUtils';
import { formatCurrency } from '../domain/tillBalance';
import { buildXeroInvoicesCsv, triggerBrowserDownload } from '../domain/xeroExporter';
import { parseInvoiceImportExcelFiles } from '../domain/excelImporter';
import { MonthYearSelector } from '../components/fx/MonthYearSelector';
import { CompatibleFilterView } from '../components/fx/CompatibleFilterView';
import { SlideOverDrawer } from '../components/fx/SlideOverDrawer';
import { ActionableFilterComboBox } from '../components/fx/ActionableFilterComboBox';
import { MfxDatePicker } from '../components/fx/MfxDatePicker';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { FxIcon } from '../components/fx/Icons';
import { AiInvoiceScanModal } from './AiInvoiceScanModal';
import type { Credit, Invoice, InvoiceSupplier } from '../types/domain';

/**
 * Exact web counterpart of InvoiceEntry.fxml + InvoiceEntryController.java
 * + AddNewSupplierDialog + ManageSuppliersDialog (verified against 11-invoice-tracking.png).
 */
export function InvoiceTrackingPage() {
  const { user, currentStore, currentDate, setCurrentDate, config } = useAuth();
  const dialogPane = useDialogPane();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const yearMonth = currentDate.slice(0, 7);
  const canEdit = hasPermission(user, PERMISSIONS.INVOICING_EDIT);
  const canExport = hasPermission(user, PERMISSIONS.INVOICING_EXPORT);
  const canReviewAi = hasPermission(user, PERMISSIONS.DOCUMENT_AI_REVIEW);

  const [tab, setTab] = useState<'INVOICES' | 'CREDITS'>('INVOICES');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [credits, setCredits] = useState<Credit[]>([]);
  const [suppliers, setSuppliers] = useState<InvoiceSupplier[]>([]);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [creditSearch, setCreditSearch] = useState('');

  // Invoice drawer state
  const [invDrawerOpen, setInvDrawerOpen] = useState(false);
  const [editingInv, setEditingInv] = useState<Invoice | null>(null);
  const [invForm, setInvForm] = useState({
    supplierID: null as number | null,
    invoiceNo: '',
    invoiceDate: currentDate,
    dueDate: addDaysIso(currentDate, 30),
    unitAmount: '',
    notes: '',
  });
  const [lookupStatus, setLookupStatus] = useState<{
    duplicate: boolean;
    expectedAmount: number | null;
    warning: string;
  }>({ duplicate: false, expectedAmount: null, warning: '' });

  // Credit drawer state
  const [credDrawerOpen, setCredDrawerOpen] = useState(false);
  const [editingCred, setEditingCred] = useState<Credit | null>(null);
  const [credForm, setCredForm] = useState({
    supplierID: null as number | null,
    creditNo: '',
    referenceInvoiceNo: '',
    creditDate: currentDate,
    creditAmount: '',
    notes: '',
  });

  const loadMonth = useCallback(async () => {
    if (!currentStore) return;
    setLoading(true);
    try {
      const [invRows, credRows, supRows] = await Promise.all([
        invoiceApi.getTableData(currentStore.storeID, yearMonth),
        creditApi.getTableData(currentStore.storeID, yearMonth),
        invoiceSupplierApi.getAll(currentStore.storeID),
      ]);
      setInvoices(invRows);
      setCredits(credRows);
      setSuppliers(supRows);
    } catch (err) {
      await dialogPane.showError('Error loading invoices and credits', err);
    } finally {
      setLoading(false);
    }
  }, [currentStore, yearMonth, dialogPane]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  // 450ms debounced Z-Office & duplicate lookup when typing invoiceNo/supplier
  useEffect(() => {
    if (!invDrawerOpen || !currentStore || !invForm.invoiceNo.trim()) {
      setLookupStatus({ duplicate: false, expectedAmount: null, warning: '' });
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const invNo = invForm.invoiceNo.trim();
        let duplicate = false;
        if (
          invForm.supplierID &&
          (!editingInv || editingInv.invoiceNo !== invNo || editingInv.supplierID !== invForm.supplierID)
        ) {
          duplicate = await invoiceApi.checkDuplicate(currentStore.storeID, invForm.supplierID, invNo);
        }
        let expectedAmount: number | null = null;
        if (config.zLiveEnabled) {
          const rows = await zDataApi.lookupInvoice(currentStore.storeID, invNo);
          if (rows.length > 0) expectedAmount = rows[0].amountIncludingGst;
        } else {
          const existing = await invoiceApi.getSingle(currentStore.storeID, invNo);
          if (existing?.importExists) expectedAmount = existing.importedInvoiceAmount;
        }
        setLookupStatus({
          duplicate,
          expectedAmount,
          warning: expectedAmount === null ? 'Warning: Invoice not recognised' : '',
        });
      } catch {
        setLookupStatus({ duplicate: false, expectedAmount: null, warning: '' });
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [invDrawerOpen, invForm.invoiceNo, invForm.supplierID, currentStore, editingInv, config.zLiveEnabled]);

  const filteredInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (i) =>
        i.supplierName.toLowerCase().includes(q) ||
        i.invoiceNo.toLowerCase().includes(q) ||
        (i.notes || '').toLowerCase().includes(q)
    );
  }, [invoices, invoiceSearch]);

  const filteredCredits = useMemo(() => {
    const q = creditSearch.trim().toLowerCase();
    if (!q) return credits;
    return credits.filter(
      (c) =>
        c.supplierName.toLowerCase().includes(q) ||
        c.creditNo.toLowerCase().includes(q) ||
        (c.referenceInvoiceNo || '').toLowerCase().includes(q)
    );
  }, [credits, creditSearch]);

  const invoiceTotal = useMemo(
    () => filteredInvoices.reduce((acc, i) => acc + Number(i.totalAfterCredits ?? i.unitAmount ?? 0), 0),
    [filteredInvoices]
  );

  const openAddSupplierDialog = (onCreated: (sup: InvoiceSupplier) => void) => {
    if (!currentStore) return;
    const storeId = currentStore.storeID;
    dialogPane.showBlank((close) => {
      function Body() {
        const [name, setName] = useState('');
        const [busy, setBusy] = useState(false);
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, paddingTop: 14, width: 340 }}>
            <div className="mfx-field">
              <label className="mfx-field-label">Add new Contact</label>
              <div className="mfx-input-wrap">
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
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
                    await invoiceSupplierApi.create(name.trim(), storeId);
                    const fresh = await invoiceSupplierApi.getAll(storeId);
                    setSuppliers(fresh);
                    const hit = fresh.find((s) => s.supplierName === name.trim());
                    if (hit) onCreated(hit);
                    close();
                  } catch (err) {
                    await dialogPane.showError('Failed to add supplier', err);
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
      return <Body />;
    });
  };

  const openManageSuppliersDialog = () => {
    if (!currentStore) return;
    const storeId = currentStore.storeID;
    dialogPane.showBlank((close) => {
      function Body() {
        const [list, setList] = useState(suppliers);
        const [editId, setEditId] = useState<number | null>(null);
        const [draft, setDraft] = useState('');
        const refresh = async () => {
          const fresh = await invoiceSupplierApi.getAll(storeId);
          setList(fresh);
          setSuppliers(fresh);
        };
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: 460, paddingTop: 12 }}>
            <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>Double-click to edit a contact</div>
            <div className="fx-table-wrap" style={{ maxHeight: 320 }}>
              <table className="fx-table fx-table-fill">
                <thead>
                  <tr>
                    <th className="fx-col-fill" style={{ textAlign: 'left' }}>Supplier Name</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((s) => (
                    <tr
                      key={s.contactID}
                      onDoubleClick={() => {
                        setEditId(s.contactID);
                        setDraft(s.supplierName);
                      }}
                    >
                      <td className="fx-col-fill">
                        {editId === s.contactID ? (
                          <input
                            autoFocus
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onBlur={async () => {
                              if (draft.trim()) {
                                await invoiceSupplierApi.update({ ...s, supplierName: draft.trim() });
                              }
                              setEditId(null);
                              await refresh();
                            }}
                            style={{ width: '100%', padding: '2px 4px' }}
                          />
                        ) : (
                          s.supplierName
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="mfx-btn mfx-btn-danger"
                          style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                          onClick={async () => {
                            await invoiceSupplierApi.delete(s.contactID);
                            await refresh();
                          }}
                        >
                          X
                        </button>
                      </td>
                    </tr>
                  ))}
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
      return <Body />;
    });
  };

  const openAiScanModal = () => {
    if (!currentStore) return;
    dialogPane.showBlank(
      (close) => (
        <AiInvoiceScanModal
          store={currentStore}
          suppliers={suppliers}
          onSuppliersChanged={async () => {
            const fresh = await invoiceSupplierApi.getAll(currentStore.storeID);
            setSuppliers(fresh);
          }}
          onSavedDocuments={loadMonth}
          onClose={close}
        />
      ),
      { maximized: true }
    );
  };

  const handleSaveInvoice = async () => {
    if (!currentStore || saving) return;
    const sup = suppliers.find((s) => s.contactID === invForm.supplierID);
    const amt = Number(invForm.unitAmount);
    if (!sup || !invForm.invoiceNo.trim() || !invForm.invoiceDate || !Number.isFinite(amt)) {
      await dialogPane.showWarning('Invalid invoice', 'Enter supplier, invoice number, date, and amount.');
      return;
    }
    setSaving(true);
    try {
      const payload: Invoice = {
        supplierName: sup.supplierName,
        storeID: currentStore.storeID,
        supplierID: sup.contactID,
        invoiceNo: invForm.invoiceNo.trim(),
        invoiceDate: invForm.invoiceDate,
        dueDate: invForm.dueDate || addDaysIso(invForm.invoiceDate, 30),
        description: 'pharmacy stock',
        quantity: 1,
        unitAmount: amt,
        importedInvoiceAmount: lookupStatus.expectedAmount ?? editingInv?.importedInvoiceAmount ?? 0,
        variance: lookupStatus.expectedAmount !== null ? Number((amt - lookupStatus.expectedAmount).toFixed(2)) : 0,
        credits: editingInv?.credits ?? 0,
        totalAfterCredits: amt - (editingInv?.credits ?? 0),
        notes: invForm.notes.trim(),
        invoiceExists: true,
        importExists: lookupStatus.expectedAmount !== null,
        creditExists: Boolean(editingInv?.creditExists),
      };
      if (editingInv) {
        await invoiceApi.update(editingInv.invoiceNo, currentStore.storeID, editingInv.supplierID, payload);
      } else {
        await invoiceApi.create(payload);
      }
      setInvDrawerOpen(false);
      await loadMonth();
    } catch (err) {
      await dialogPane.showError('Failed to save invoice', err);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCredit = async () => {
    if (!currentStore || saving) return;
    const sup = suppliers.find((s) => s.contactID === credForm.supplierID);
    const amt = Math.abs(Number(credForm.creditAmount));
    if (!sup || !credForm.creditNo.trim() || !credForm.creditDate || !Number.isFinite(amt)) {
      await dialogPane.showWarning('Invalid credit', 'Enter supplier, credit number, date, and amount.');
      return;
    }
    setSaving(true);
    try {
      const payload: Credit = {
        creditID: editingCred?.creditID ?? 0,
        supplierName: sup.supplierName,
        supplierID: sup.contactID,
        storeID: currentStore.storeID,
        creditNo: credForm.creditNo.trim(),
        creditDate: credForm.creditDate,
        referenceInvoiceNo: credForm.referenceInvoiceNo.trim() || null,
        creditAmount: amt,
        notes: credForm.notes.trim(),
      };
      if (editingCred && editingCred.creditID > 0) {
        await creditApi.update(payload);
      } else {
        await creditApi.create(payload);
      }
      setCredDrawerOpen(false);
      await loadMonth();
    } catch (err) {
      await dialogPane.showError('Failed to save credit', err);
    } finally {
      setSaving(false);
    }
  };

  const invVariancePreview = useMemo(() => {
    const amt = Number(invForm.unitAmount);
    if (lookupStatus.expectedAmount === null || !Number.isFinite(amt)) return null;
    return Number((amt - lookupStatus.expectedAmount).toFixed(2));
  }, [invForm.unitAmount, lookupStatus.expectedAmount]);

  const formatCreditSource = (c: Credit) => {
    if (c.sourceSystem === 'Z') return 'Z-Office';
    if (c.sourceSystem === 'ALPHA+Z') return 'Alpha + Z';
    return 'Alpha';
  };

  return (
    <div className="fx-page" style={{ overflow: 'hidden' }}>
      <MonthYearSelector
        yearMonth={yearMonth}
        onChange={(ym) => setCurrentDate(`${ym}-01`)}
        loading={loading}
        rightSlot={
          <>
            {canExport && (
              <button
                type="button"
                className="fx-xero-btn"
                onClick={() => {
                  if (!currentStore) return;
                  triggerBrowserDownload(
                    `${currentStore.storeName.replace(/\s+/g, '_')}_Invoices_${yearMonth}_Xero.csv`,
                    buildXeroInvoicesCsv(invoices),
                    'text/csv;charset=utf-8'
                  );
                }}
              >
                <img src="/images/1200px-Xero_software_logo.svg.png" alt="Xero" />
                <span>Export in Xero Format</span>
              </button>
            )}
            {!config.zLiveEnabled && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xls,.xlsx"
                  multiple
                  hidden
                  onChange={async (e) => {
                    if (!e.target.files || !currentStore) return;
                    try {
                      const pts = await parseInvoiceImportExcelFiles(Array.from(e.target.files), `${yearMonth}-01`);
                      await invoiceApi.importData(currentStore.storeID, pts);
                      await dialogPane.showInfo('Import complete', `Imported ${pts.length} invoice records.`);
                      await loadMonth();
                    } catch (err) {
                      await dialogPane.showError('Import failed', err);
                    }
                  }}
                />
                <button
                  type="button"
                  className="fx-xero-btn"
                  disabled={!canEdit}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FxIcon.Download size={16} />
                  <span>Import Invoice Data</span>
                </button>
              </>
            )}
          </>
        }
      />

      {/* 2-tab bar: INVOICES / CREDITS */}
      <div className="fx-tab-bar" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <button
          type="button"
          className={`fx-tab-item${tab === 'INVOICES' ? ' active' : ''}`}
          onClick={() => setTab('INVOICES')}
        >
          INVOICES
        </button>
        <button
          type="button"
          className={`fx-tab-item${tab === 'CREDITS' ? ' active' : ''}`}
          onClick={() => setTab('CREDITS')}
        >
          CREDITS
        </button>
      </div>

      {/* Main White Card */}
      <div className="fx-card" style={{ flex: 1, overflow: 'hidden' }}>
        {tab === 'INVOICES' ? (
          <>
            <CompatibleFilterView
              title="Current Invoices"
              filterText={invoiceSearch}
              onFilterTextChange={setInvoiceSearch}
              placeholder="Search invoices..."
            />
            <div className="fx-table-wrap">
              <table className="fx-table fx-table-fill">
                <thead>
                  <tr>
                    <th>SUPPLIER NAME</th>
                    <th>INVOICE NUMBER</th>
                    <th>INVOICE DATE</th>
                    <th>DUE DATE</th>
                    <th>UNIT AMOUNT</th>
                    <th>{'IMPORTED INVOICE\nAMOUNT'}</th>
                    <th>VARIANCE</th>
                    <th>CREDITS</th>
                    <th>{'TOTAL AFTER\nCREDIT'}</th>
                    <th className="fx-col-fill">NOTES</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="fx-table-empty">
                        No invoices for this month
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.map((inv) => {
                      const highVar = Math.abs(inv.variance || 0) > 0.2;
                      return (
                        <tr
                          key={`${inv.supplierID}-${inv.invoiceNo}`}
                          style={{ cursor: canEdit ? 'pointer' : 'default' }}
                          onDoubleClick={() => {
                            if (!canEdit) return;
                            setEditingInv(inv);
                            setInvForm({
                              supplierID: inv.supplierID,
                              invoiceNo: inv.invoiceNo,
                              invoiceDate: inv.invoiceDate,
                              dueDate: inv.dueDate || addDaysIso(inv.invoiceDate, 30),
                              unitAmount: String(inv.unitAmount),
                              notes: inv.notes || '',
                            });
                            setInvDrawerOpen(true);
                          }}
                        >
                          <td className="left">{inv.supplierName}</td>
                          <td>{inv.invoiceNo}</td>
                          <td>{formatDateAU(inv.invoiceDate)}</td>
                          <td>{formatDateAU(inv.dueDate)}</td>
                          <td>{formatCurrency(inv.unitAmount)}</td>
                          <td>{inv.importExists ? formatCurrency(inv.importedInvoiceAmount) : '—'}</td>
                          <td className={highVar ? 'variance-alert' : undefined}>
                            {inv.importExists ? formatCurrency(inv.variance) : '—'}
                          </td>
                          <td>{inv.credits ? formatCurrency(inv.credits) : '$0.00'}</td>
                          <td>{formatCurrency(inv.totalAfterCredits)}</td>
                          <td className="fx-col-fill">{inv.notes}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '10px 18px', borderTop: '1px solid #ececef', fontSize: 14, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
              Invoice Total: {formatCurrency(invoiceTotal)}
            </div>
          </>
        ) : (
          <>
            <CompatibleFilterView
              title="Current Credits"
              filterText={creditSearch}
              onFilterTextChange={setCreditSearch}
              placeholder="Search credits..."
            />
            <div className="fx-table-wrap">
              <table className="fx-table fx-table-fill">
                <thead>
                  <tr>
                    <th>SUPPLIER NAME</th>
                    <th>CREDIT NUMBER</th>
                    <th>REFERENCE INVOICE NUMBER</th>
                    <th>CREDIT DATE</th>
                    <th>CREDIT AMOUNT</th>
                    <th>Z-OFFICE AMOUNT</th>
                    <th>SOURCE</th>
                    <th className="fx-col-fill">NOTES</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCredits.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="fx-table-empty">
                        No credits for this month
                      </td>
                    </tr>
                  ) : (
                    filteredCredits.map((c, idx) => {
                      const isReadOnly = Boolean(c.readOnly);
                      return (
                        <tr
                          key={`${c.creditID}-${c.supplierID}-${c.creditNo}-${c.creditDate}-${idx}`}
                          style={{ cursor: canEdit || isReadOnly ? 'pointer' : 'default', opacity: isReadOnly ? 0.85 : 1 }}
                          onDoubleClick={() => {
                            if (!isReadOnly && !canEdit) return;
                            const matchedSupplier = suppliers.find(
                              (s) =>
                                (c.supplierID > 0 && s.contactID === c.supplierID) ||
                                s.supplierName.trim().toLowerCase() === (c.supplierName || '').trim().toLowerCase()
                            );
                            setEditingCred(c);
                            setCredForm({
                              supplierID: matchedSupplier?.contactID ?? (c.supplierID > 0 ? c.supplierID : null),
                              creditNo: c.creditNo,
                              referenceInvoiceNo: c.referenceInvoiceNo || '',
                              creditDate: c.creditDate,
                              creditAmount: String(Math.abs(c.creditAmount)),
                              notes: c.notes || '',
                            });
                            setCredDrawerOpen(true);
                          }}
                        >
                          <td className="left">{c.supplierName}</td>
                          <td>{c.creditNo}</td>
                          <td>{c.referenceInvoiceNo || ''}</td>
                          <td>{formatDateAU(c.creditDate)}</td>
                          <td>{formatCurrency(Math.abs(c.creditAmount))}</td>
                          <td>{c.zOfficeAmount !== null && c.zOfficeAmount !== undefined ? formatCurrency(Math.abs(c.zOfficeAmount)) : '—'}</td>
                          <td
                            title={
                              c.zOfficeStatus
                                ? `Z-Office status: ${c.zOfficeStatus}${isReadOnly ? ' · Managed in Z-Office (read-only)' : ''}`
                                : isReadOnly
                                  ? 'Managed in Z-Office (read-only)'
                                  : undefined
                            }
                          >
                            {formatCreditSource(c)}
                            {isReadOnly ? ' (read-only)' : ''}
                          </td>
                          <td className="fx-col-fill">{c.notes}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Bottom-right pill bar: Purple "AI scan" + Blue "Manual invoice" / "Manual credit" */}
      <div className="fx-invoice-action-bar">
        {canReviewAi && (
          <button type="button" className="fx-pill-ai" onClick={openAiScanModal}>
            <FxIcon.Sparkles size={16} />
            <span>AI scan</span>
          </button>
        )}
        {canEdit && (
          <button
            type="button"
            className="fx-pill-manual"
            onClick={() => {
              if (tab === 'INVOICES') {
                setEditingInv(null);
                setInvForm({
                  supplierID: null,
                  invoiceNo: '',
                  invoiceDate: currentDate,
                  dueDate: addDaysIso(currentDate, 30),
                  unitAmount: '',
                  notes: '',
                });
                setInvDrawerOpen(true);
              } else {
                setEditingCred(null);
                setCredForm({
                  supplierID: null,
                  creditNo: '',
                  referenceInvoiceNo: '',
                  creditDate: currentDate,
                  creditAmount: '',
                  notes: '',
                });
                setCredDrawerOpen(true);
              }
            }}
          >
            <FxIcon.Plus size={18} />
            <span>{tab === 'INVOICES' ? 'Manual invoice' : 'Manual credit'}</span>
          </button>
        )}
      </div>

      {/* Invoice Slide-over Drawer */}
      <SlideOverDrawer
        open={invDrawerOpen}
        title={editingInv ? 'Edit Invoice' : 'Add New Invoice'}
        onClose={() => setInvDrawerOpen(false)}
        onDelete={
          editingInv
            ? async () => {
                const ok = await dialogPane.showConfirm('Delete Invoice', `Delete invoice "${editingInv.invoiceNo}"?`, {
                  confirmLabel: 'Delete',
                  danger: true,
                });
                if (!ok || !currentStore) return;
                await invoiceApi.delete(editingInv.invoiceNo, currentStore.storeID, editingInv.supplierID);
                setInvDrawerOpen(false);
                await loadMonth();
              }
            : undefined
        }
        disabled={saving}
      >
        <ActionableFilterComboBox
          label="Contact name"
          placeholder="Select supplier..."
          options={suppliers.map((s) => ({ key: s.contactID, label: s.supplierName, value: s }))}
          selectedKey={invForm.supplierID}
          onSelect={(opt) => setInvForm((f) => ({ ...f, supplierID: opt.value.contactID }))}
          primaryAction={{
            label: 'Create New',
            onClick: () => openAddSupplierDialog((sup) => setInvForm((f) => ({ ...f, supplierID: sup.contactID }))),
          }}
          secondaryAction={{ label: 'Manage Contacts', onClick: openManageSuppliersDialog }}
        />

        <div className="mfx-field">
          <label className="mfx-field-label">Invoice Number</label>
          <div className="mfx-input-wrap">
            <input
              value={invForm.invoiceNo}
              onChange={(e) => setInvForm((f) => ({ ...f, invoiceNo: e.target.value }))}
            />
          </div>
          {lookupStatus.duplicate && (
            <span className="mfx-field-error">Invoice Already Exists</span>
          )}
          {!lookupStatus.duplicate && lookupStatus.warning && (
            <span style={{ fontSize: 11.5, color: '#e65100' }}>{lookupStatus.warning}</span>
          )}
        </div>

        <MfxDatePicker
          label="Invoice Date"
          value={invForm.invoiceDate}
          onChange={(d) =>
            setInvForm((f) => ({
              ...f,
              invoiceDate: d || f.invoiceDate,
              dueDate: d ? addDaysIso(d, 30) : f.dueDate,
            }))
          }
        />

        <MfxDatePicker
          label="Due Date"
          value={invForm.dueDate}
          onChange={(d) => setInvForm((f) => ({ ...f, dueDate: d || f.dueDate }))}
        />

        <div className="mfx-field">
          <label className="mfx-field-label">Description</label>
          <div className="mfx-input-wrap disabled">
            <input value="pharmacy stock" disabled />
          </div>
        </div>

        <div className="mfx-field">
          <label className="mfx-field-label">Unit Amount</label>
          <div className="mfx-input-wrap">
            <span className="mfx-input-addon">$</span>
            <input
              value={invForm.unitAmount}
              onChange={(e) => setInvForm((f) => ({ ...f, unitAmount: e.target.value }))}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, textAlign: 'center', padding: '6px 0' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--alpha-text)' }}>Expected Unit Amount</div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>
              {lookupStatus.expectedAmount !== null ? formatCurrency(lookupStatus.expectedAmount) : '—'}
            </div>
          </div>
          <div
            style={{
              borderRadius: 6,
              padding: 4,
              background: invVariancePreview !== null && Math.abs(invVariancePreview) > 0.2 ? '#e53935' : 'transparent',
              color: invVariancePreview !== null && Math.abs(invVariancePreview) > 0.2 ? '#ffffff' : 'var(--alpha-text-dark)',
            }}
          >
            <div style={{ fontSize: 12 }}>Variance</div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>
              {invVariancePreview !== null ? formatCurrency(invVariancePreview) : '—'}
            </div>
          </div>
        </div>

        <div className="mfx-field">
          <label className="mfx-field-label">Additional Notes:</label>
          <div className="mfx-input-wrap" style={{ padding: '6px 10px' }}>
            <textarea
              rows={3}
              value={invForm.notes}
              onChange={(e) => setInvForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
        </div>

        <button
          type="button"
          className="mfx-btn mfx-btn-primary"
          disabled={saving || lookupStatus.duplicate}
          onClick={handleSaveInvoice}
          style={{ height: 42, width: '100%' }}
        >
          Save
        </button>
      </SlideOverDrawer>

      {/* Credit Slide-over Drawer */}
      <SlideOverDrawer
        open={credDrawerOpen}
        title={
          editingCred?.readOnly
            ? 'Z-Office Credit (Read-Only)'
            : editingCred
              ? 'Edit Credit Note'
              : 'Add New Credit Note'
        }
        onClose={() => setCredDrawerOpen(false)}
        onDelete={
          editingCred && !editingCred.readOnly
            ? async () => {
                const ok = await dialogPane.showConfirm('Delete Credit', `Delete credit "${editingCred.creditNo}"?`, {
                  confirmLabel: 'Delete',
                  danger: true,
                });
                if (!ok) return;
                await creditApi.delete(editingCred.creditID);
                setCredDrawerOpen(false);
                await loadMonth();
              }
            : undefined
        }
        disabled={saving}
      >
        {editingCred?.readOnly && (
          <div
            style={{
              background: '#f3f6ff',
              border: '1px solid #cddbff',
              borderRadius: 6,
              padding: '10px 12px',
              fontSize: 12.5,
              color: '#344054',
              lineHeight: 1.4,
            }}
          >
            This credit is synced from Z-Office{editingCred.zOfficeStatus ? ` (${editingCred.zOfficeStatus})` : ''} and is read-only in Alpha. Edit it in Z-Office, or use <strong>Manual credit</strong> to record a separate Alpha credit.
          </div>
        )}

        {editingCred?.readOnly ? (
          <div className="mfx-field">
            <label className="mfx-field-label">Contact name</label>
            <div className="mfx-input-wrap disabled">
              <input value={editingCred.supplierName} disabled />
            </div>
          </div>
        ) : (
          <ActionableFilterComboBox
            label="Contact name"
            placeholder="Select supplier..."
            options={suppliers.map((s) => ({ key: s.contactID, label: s.supplierName, value: s }))}
            selectedKey={credForm.supplierID}
            onSelect={(opt) => setCredForm((f) => ({ ...f, supplierID: opt.value.contactID }))}
            primaryAction={{
              label: 'Create New',
              onClick: () => openAddSupplierDialog((sup) => setCredForm((f) => ({ ...f, supplierID: sup.contactID }))),
            }}
            secondaryAction={{ label: 'Manage Contacts', onClick: openManageSuppliersDialog }}
          />
        )}

        <div className="mfx-field">
          <label className="mfx-field-label">Credit Note Number</label>
          <div className={`mfx-input-wrap${editingCred?.readOnly ? ' disabled' : ''}`}>
            <input
              value={credForm.creditNo}
              disabled={Boolean(editingCred?.readOnly)}
              onChange={(e) => setCredForm((f) => ({ ...f, creditNo: e.target.value }))}
            />
          </div>
        </div>

        <div className="mfx-field">
          <label className="mfx-field-label">Reference Invoice Number</label>
          <div className={`mfx-input-wrap${editingCred?.readOnly ? ' disabled' : ''}`}>
            <input
              value={credForm.referenceInvoiceNo}
              disabled={Boolean(editingCred?.readOnly)}
              onChange={(e) => setCredForm((f) => ({ ...f, referenceInvoiceNo: e.target.value }))}
            />
          </div>
        </div>

        <MfxDatePicker
          label="Credit Date"
          value={credForm.creditDate}
          disabled={Boolean(editingCred?.readOnly)}
          onChange={(d) => setCredForm((f) => ({ ...f, creditDate: d || f.creditDate }))}
        />

        <div className="mfx-field">
          <label className="mfx-field-label">Amount</label>
          <div className={`mfx-input-wrap${editingCred?.readOnly ? ' disabled' : ''}`}>
            <span className="mfx-input-addon">$</span>
            <input
              value={credForm.creditAmount}
              disabled={Boolean(editingCred?.readOnly)}
              onChange={(e) => setCredForm((f) => ({ ...f, creditAmount: e.target.value }))}
            />
          </div>
        </div>

        <div className="mfx-field">
          <label className="mfx-field-label">Additional Notes:</label>
          <div className={`mfx-input-wrap${editingCred?.readOnly ? ' disabled' : ''}`} style={{ padding: '6px 10px' }}>
            <textarea
              rows={3}
              value={credForm.notes}
              disabled={Boolean(editingCred?.readOnly)}
              onChange={(e) => setCredForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
        </div>

        {editingCred?.readOnly ? (
          <button
            type="button"
            className="mfx-btn mfx-btn-outline"
            onClick={() => setCredDrawerOpen(false)}
            style={{ height: 42, width: '100%' }}
          >
            Close
          </button>
        ) : (
          <button
            type="button"
            className="mfx-btn mfx-btn-primary"
            disabled={saving}
            onClick={handleSaveCredit}
            style={{ height: 42, width: '100%' }}
          >
            Save
          </button>
        )}
      </SlideOverDrawer>
    </div>
  );
}
