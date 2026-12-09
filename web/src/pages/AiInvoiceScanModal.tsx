import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  creditApi,
  documentAiApi,
  invoiceApi,
  invoiceSupplierApi,
} from '../api/services';
import {
  REVIEW_CONFIDENCE,
  correlateSupplier,
  reconcileInvoiceRow,
  reconcileStatementRows,
} from '../domain/reconciler';
import { addDaysIso, formatDateAU } from '../domain/rosterUtils';
import { formatCurrency } from '../domain/tillBalance';
import { PdfEvidenceViewer } from '../components/fx/PdfEvidenceViewer';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { FxIcon } from '../components/fx/Icons';
import type {
  BatchDetail,
  BatchSummary,
  EnteredDocument,
  Invoice,
  InvoiceReconciliationRow,
  InvoiceSupplier,
  StatementComparison,
  StatementInvoice,
  StatementInvoiceEdit,
  StatementInvoiceSelection,
  Store,
} from '../types/domain';

interface AiInvoiceScanModalProps {
  store: Store;
  suppliers: InvoiceSupplier[];
  onSuppliersChanged: () => Promise<void>;
  onSavedDocuments: () => Promise<void>;
  onClose: () => void;
}

type Stage = 'queue' | 'results' | 'review';

function fmtCents(cents: number | null): string {
  if (cents === null || cents === undefined) return '—';
  return formatCurrency(cents / 100);
}

function isRowAccepted(status: InvoiceReconciliationRow['status']): boolean {
  return status === 'MATCHED' || status === 'ACCEPTED' || status === 'SAVED';
}

function rowBgColor(status: InvoiceReconciliationRow['status']): string {
  if (status === 'MATCHED' || status === 'ACCEPTED' || status === 'SAVED') return '#f0fbf5';
  if (status === 'WITHIN_TOLERANCE') return '#fff9e9';
  return '#fff0f1';
}

/**
 * Exact web counterpart of AiInvoiceScan.fxml + AiInvoiceScanController.java
 * + StatementInvoiceMatchDialog + DocumentReviewCommitService
 * (verified against 12-ai-invoice-scan.png).
 */
export function AiInvoiceScanModal({
  store,
  suppliers: initialSuppliers,
  onSuppliersChanged,
  onSavedDocuments,
  onClose,
}: AiInvoiceScanModalProps) {
  const dialogPane = useDialogPane();
  const [suppliers, setSuppliers] = useState<InvoiceSupplier[]>(initialSuppliers);
  const [stage, setStage] = useState<Stage>('queue');

  // Queue state
  const [queue, setQueue] = useState<BatchSummary[]>([]);
  const [queueLoading, setQueueLoading] = useState(true);
  const [scanningNow, setScanningNow] = useState(false);

  // Active review session state
  const [activeKind, setActiveKind] = useState<'INVOICE_BATCH' | 'STATEMENT'>('INVOICE_BATCH');
  const [activeBatches, setActiveBatches] = useState<BatchDetail[]>([]);
  const [statementComparison, setStatementComparison] = useState<StatementComparison | null>(null);
  const [statementSelections, setStatementSelections] = useState<Map<number, StatementInvoice>>(new Map());
  const [statementEdits, setStatementEdits] = useState<Map<number, StatementInvoiceEdit>>(new Map());
  const [rows, setRows] = useState<InvoiceReconciliationRow[]>([]);
  const [loadProgress, setLoadProgress] = useState<{ done: number; total: number } | null>(null);

  // Results table state
  const [showAccepted, setShowAccepted] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkPanelOpen, setBulkPanelOpen] = useState(false);
  const [bulkField, setBulkField] = useState<'SUPPLIER' | 'DATE' | 'DUE_DATE' | 'NOTES'>('SUPPLIER');
  const [bulkValue, setBulkValue] = useState('');
  const [bulkCustomSupplier, setBulkCustomSupplier] = useState('');

  // Commit state (supports Retry completion on partial filing failure)
  const [committing, setCommitting] = useState(false);
  const [pendingBatchIds, setPendingBatchIds] = useState<number[]>([]);

  // Single-row review state
  const [activeRowKey, setActiveRowKey] = useState<string | null>(null);
  const [useCustomSupplier, setUseCustomSupplier] = useState(false);
  const [reviewForm, setReviewForm] = useState({
    supplierName: '',
    customSupplier: '',
    documentType: 'INVOICE' as 'INVOICE' | 'CREDIT',
    invoiceNo: '',
    invoiceDate: '',
    dueDate: '',
    amount: '',
    notes: '',
  });
  const [pdfMode, setPdfMode] = useState<'source' | 'matched'>('source');
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const pdfCacheRef = useRef<Map<number, ArrayBuffer>>(new Map());

  const refreshQueue = useCallback(async (silent = false) => {
    if (!silent) setQueueLoading(true);
    try {
      const list = await documentAiApi.getReviewQueue(store.storeID);
      setQueue(list);
    } catch (err) {
      if (!silent) await dialogPane.showError('Failed to load review queue', err);
    } finally {
      if (!silent) setQueueLoading(false);
    }
  }, [store.storeID, dialogPane]);

  useEffect(() => {
    refreshQueue(false);
  }, [refreshQueue]);

  // Auto-refresh queue every 5 seconds while on queue stage (mirrors AiInvoiceScanController.java:297-301)
  useEffect(() => {
    if (stage !== 'queue') return;
    const id = setInterval(() => refreshQueue(true), 5000);
    return () => clearInterval(id);
  }, [stage, refreshQueue]);

  const fetchPdfCached = useCallback(
    async (docId: number) => {
      if (!docId) {
        setPdfBuffer(null);
        return;
      }
      const hit = pdfCacheRef.current.get(docId);
      if (hit) {
        setPdfBuffer(hit);
        return;
      }
      setPdfLoading(true);
      try {
        const buf = await documentAiApi.getDocumentPdf(docId, store.storeID);
        // Simple 3-PDF LRU cache matching DocumentPdfCache.java
        if (pdfCacheRef.current.size >= 3) {
          const oldest = pdfCacheRef.current.keys().next().value;
          if (oldest !== undefined) pdfCacheRef.current.delete(oldest);
        }
        pdfCacheRef.current.set(docId, buf);
        setPdfBuffer(buf);
      } catch {
        setPdfBuffer(null);
      } finally {
        setPdfLoading(false);
      }
    },
    [store.storeID]
  );

  const openInvoiceBatches = async (batchIds: number[], forceRefreshZ: boolean) => {
    if (batchIds.length === 0) return;
    setLoadProgress({ done: 0, total: batchIds.length });
    try {
      const details = await Promise.all(
        batchIds.map((id) => documentAiApi.getBatchDetail(id, store.storeID))
      );
      setActiveKind('INVOICE_BATCH');
      setActiveBatches(details);
      setPendingBatchIds(details.map((d) => d.batch.id));
      setStatementComparison(null);

      const rawEntries: Array<{
        base: Omit<InvoiceReconciliationRow, 'expectedAmountCents' | 'varianceCents' | 'matchedReference' | 'matchedInvoice' | 'status'>;
        entered: boolean;
        hasError: boolean;
      }> = [];

      for (const detail of details) {
        const batchErr = Boolean(detail.batch.error);
        for (const doc of detail.documents) {
          const docErr = Boolean(doc.error) || batchErr;
          doc.rows.forEach((rawRow, idx) => {
            const correlated = correlateSupplier(
              {
                ...rawRow,
                dueDate:
                  rawRow.documentType === 'INVOICE' && !rawRow.dueDate && rawRow.invoiceDate
                    ? addDaysIso(rawRow.invoiceDate, 30)
                    : rawRow.dueDate,
                dueDateEstimated:
                  rawRow.dueDateEstimated ||
                  (rawRow.documentType === 'INVOICE' && !rawRow.dueDate && Boolean(rawRow.invoiceDate)),
              },
              suppliers
            );
            rawEntries.push({
              base: {
                rowKey: `${detail.batch.id}:${doc.id}:${idx}`,
                batchId: detail.batch.id,
                documentId: doc.id,
                rowIndex: idx,
                sourceFile: doc.fileName,
                scanned: correlated,
                notes: '',
                evidence: doc.evidenceByRow?.[idx],
              },
              entered: doc.entered,
              hasError: docErr,
            });
          });
        }
      }

      const toResolve = rawEntries.map((e) => e.base.scanned);
      const candidates =
        toResolve.length > 0
          ? await invoiceApi.resolveReconciliation(
              store.storeID,
              toResolve,
              forceRefreshZ ? 'refresh-batch' : 'resolve',
              (done, total) => setLoadProgress({ done, total })
            )
          : [];

      const reconciled = rawEntries.map(({ base, entered, hasError }) => {
        if (entered) {
          return {
            ...base,
            expectedAmountCents: base.scanned.amountCents,
            varianceCents: 0,
            matchedReference: base.scanned.invoiceNo,
            matchedInvoice: null,
            status: 'SAVED' as const,
          };
        }
        return reconcileInvoiceRow(base, candidates, 20, hasError);
      });

      setRows(reconciled);
      setSelectedKeys(new Set());
      setShowAccepted(reconciled.every((r) => isRowAccepted(r.status)));
      setStage('results');
    } catch (err) {
      await dialogPane.showError('Failed to open invoice review', err);
    } finally {
      setLoadProgress(null);
    }
  };

  const openStatementBatch = async (batchId: number) => {
    setLoadProgress({ done: 0, total: 2 });
    try {
      const [detail, comp] = await Promise.all([
        documentAiApi.getBatchDetail(batchId, store.storeID),
        documentAiApi.getStatementComparison(batchId, store.storeID),
      ]);
      setActiveKind('STATEMENT');
      setActiveBatches([detail]);
      setPendingBatchIds([detail.batch.id]);
      setStatementComparison(comp);
      setStatementSelections(new Map());
      setStatementEdits(new Map());

      const bases: Array<Omit<InvoiceReconciliationRow, 'expectedAmountCents' | 'varianceCents' | 'matchedReference' | 'matchedInvoice' | 'status'>> = [];
      for (const doc of detail.documents) {
        doc.rows.forEach((r, idx) => {
          bases.push({
            rowKey: `${detail.batch.id}:${doc.id}:${idx}`,
            batchId: detail.batch.id,
            documentId: doc.id,
            rowIndex: idx,
            sourceFile: doc.fileName,
            scanned: correlateSupplier(r, suppliers),
            notes: '',
            evidence: doc.evidenceByRow?.[idx],
          });
        });
      }
      const reconciled = reconcileStatementRows(bases, comp);
      setRows(reconciled);
      setSelectedKeys(new Set());
      setShowAccepted(reconciled.every((r) => isRowAccepted(r.status)));
      setStage('results');
    } catch (err) {
      await dialogPane.showError('Failed to open statement review', err);
    } finally {
      setLoadProgress(null);
    }
  };

  const openRowReview = (row: InvoiceReconciliationRow) => {
    setActiveRowKey(row.rowKey);
    const inList = suppliers.some((s) => s.supplierName === row.scanned.supplierName);
    setUseCustomSupplier(!inList && Boolean(row.customSupplierName));
    setReviewForm({
      supplierName: row.scanned.supplierName || '',
      customSupplier: row.customSupplierName || '',
      documentType: row.scanned.documentType,
      invoiceNo: row.matchedReference || row.scanned.invoiceNo || '',
      invoiceDate: row.scanned.invoiceDate || '',
      dueDate: row.scanned.dueDate || '',
      amount: (Math.abs(row.scanned.amountCents) / 100).toFixed(2),
      notes: row.notes || '',
    });
    setPdfMode('source');
    setStage('review');
    fetchPdfCached(row.documentId);
  };

  const activeRow = useMemo(
    () => rows.find((r) => r.rowKey === activeRowKey) || null,
    [rows, activeRowKey]
  );

  const visibleRows = useMemo(
    () => (showAccepted ? rows : rows.filter((r) => !isRowAccepted(r.status))),
    [rows, showAccepted]
  );

  const acceptedCount = useMemo(
    () => rows.filter((r) => isRowAccepted(r.status)).length,
    [rows]
  );
  const allAccepted = rows.length > 0 && acceptedCount === rows.length;

  const readyInvoiceBatchIds = useMemo(
    () =>
      queue
        .filter((b) => b.kind === 'INVOICE_BATCH' && b.status === 'REVIEW_REQUIRED')
        .map((b) => b.id),
    [queue]
  );

  // Statement totals comparison
  const statementTotals = useMemo(() => {
    if (activeKind !== 'STATEMENT') return null;
    const doc = activeBatches[0]?.documents[0];
    const printed = doc?.statementAmountCents ?? null;
    const extracted = rows.reduce((acc, r) => acc + r.scanned.amountCents, 0);
    const variance = printed !== null ? extracted - printed : null;
    return {
      printed,
      printedConf: doc?.statementAmountConfidence ?? null,
      extracted,
      variance,
    };
  }, [activeKind, activeBatches, rows]);

  const handleAcceptActiveRow = () => {
    if (!activeRow) return;
    const amtNum = Number(reviewForm.amount);
    if (!Number.isFinite(amtNum)) {
      dialogPane.showWarning('Invalid amount', 'Please enter a valid number for amount.');
      return;
    }
    const signedCents =
      reviewForm.documentType === 'CREDIT'
        ? -Math.round(Math.abs(amtNum) * 100)
        : Math.round(Math.abs(amtNum) * 100);
    const chosenSupplier = useCustomSupplier
      ? reviewForm.customSupplier.trim()
      : reviewForm.supplierName.trim();

    const updatedScanned = {
      ...activeRow.scanned,
      supplierName: chosenSupplier,
      documentType: reviewForm.documentType,
      invoiceNo: reviewForm.invoiceNo.trim(),
      invoiceDate: reviewForm.invoiceDate || null,
      dueDate: reviewForm.documentType === 'INVOICE' ? reviewForm.dueDate || null : null,
      amountCents: signedCents,
    };

    if (activeKind === 'STATEMENT' && activeRow.matchedStatementInvoice) {
      const orig = activeRow.matchedStatementInvoice.values;
      const nextEdits = new Map(statementEdits);
      nextEdits.set(activeRow.rowIndex, {
        originalSupplierName: orig.supplierName,
        originalInvoiceNo: orig.invoiceNo,
        documentType: orig.documentType,
        values: updatedScanned,
        notes: reviewForm.notes,
      });
      setStatementEdits(nextEdits);
    }

    const updatedRows = rows.map((r) =>
      r.rowKey === activeRow.rowKey
        ? {
            ...r,
            scanned: updatedScanned,
            matchedReference: updatedScanned.invoiceNo,
            notes: reviewForm.notes,
            customSupplierName: useCustomSupplier ? chosenSupplier : undefined,
            status: 'ACCEPTED' as const,
          }
        : r
    );
    setRows(updatedRows);

    // Advance to next unaccepted row cyclically, or back to results
    const nextPending = updatedRows.find((r) => !isRowAccepted(r.status));
    if (nextPending) {
      openRowReview(nextPending);
    } else {
      setShowAccepted(true);
      setStage('results');
    }
  };

  const handleRefreshSingleZ = async () => {
    if (!activeRow) return;
    try {
      const amtNum = Number(reviewForm.amount) || 0;
      const probe = {
        ...activeRow.scanned,
        supplierName: useCustomSupplier ? reviewForm.customSupplier.trim() : reviewForm.supplierName.trim(),
        invoiceNo: reviewForm.invoiceNo.trim(),
        documentType: reviewForm.documentType,
        amountCents:
          reviewForm.documentType === 'CREDIT'
            ? -Math.round(Math.abs(amtNum) * 100)
            : Math.round(Math.abs(amtNum) * 100),
      };
      const matches = await invoiceApi.refreshSingleReconciliation(store.storeID, probe);
      const rec = reconcileInvoiceRow(
        {
          rowKey: activeRow.rowKey,
          batchId: activeRow.batchId,
          documentId: activeRow.documentId,
          rowIndex: activeRow.rowIndex,
          sourceFile: activeRow.sourceFile,
          scanned: probe,
          notes: reviewForm.notes,
          evidence: activeRow.evidence,
        },
        matches
      );
      setRows((prev) => prev.map((r) => (r.rowKey === activeRow.rowKey ? rec : r)));
    } catch (err) {
      await dialogPane.showError('Z-Office refresh failed', err);
    }
  };

  const openStatementMatchChooser = () => {
    if (!activeRow || !statementComparison) return;
    dialogPane.showBlank((close) => {
      function Chooser() {
        const [pickedIdx, setPickedIdx] = useState<number | null>(null);
        const candidates = statementComparison!.enteredInvoices;
        return (
          <div style={{ width: 820, maxWidth: '90vw', display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 10 }}>
            <h3 style={{ margin: 0, fontSize: 16, color: 'var(--alpha-text-dark)' }}>
              {activeRow!.scanned.supplierName} &middot; Statement reference {activeRow!.scanned.invoiceNo}
            </h3>
            <div style={{ fontSize: 12.5, color: 'var(--alpha-text)' }}>
              Choose the saved invoice or credit that matches this statement row (1-to-1).
            </div>
            <div className="fx-table-wrap" style={{ maxHeight: 260 }}>
              <table className="fx-table">
                <thead>
                  <tr>
                    <th>Saved reference</th>
                    <th>Supplier</th>
                    <th>Date</th>
                    <th>Saved amount</th>
                    <th>Difference</th>
                    <th>Source PDF</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((c, idx) => {
                    const diff = c.values.amountCents - activeRow!.scanned.amountCents;
                    const selected = pickedIdx === idx;
                    return (
                      <tr
                        key={`${c.values.invoiceNo}-${idx}`}
                        style={{
                          cursor: 'pointer',
                          background: selected ? '#e5eeff' : undefined,
                        }}
                        onClick={() => setPickedIdx(idx)}
                      >
                        <td>{c.values.invoiceNo}</td>
                        <td className="left">{c.values.supplierName}</td>
                        <td>{formatDateAU(c.values.invoiceDate)}</td>
                        <td>{fmtCents(c.values.amountCents)}</td>
                        <td>{fmtCents(diff)}</td>
                        <td>{c.values.sourceFile || 'Manual'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="mfx-btn mfx-btn-outline" onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                disabled={pickedIdx === null}
                onClick={() => {
                  if (pickedIdx === null) return;
                  const chosen = candidates[pickedIdx];
                  const nextSel = new Map(statementSelections);
                  nextSel.set(activeRow!.rowIndex, chosen);
                  setStatementSelections(nextSel);
                  const bases = rows.map((r) => ({
                    rowKey: r.rowKey,
                    batchId: r.batchId,
                    documentId: r.documentId,
                    rowIndex: r.rowIndex,
                    sourceFile: r.sourceFile,
                    scanned: r.scanned,
                    notes: r.notes,
                    evidence: r.evidence,
                  }));
                  setRows(reconcileStatementRows(bases, statementComparison!, nextSel));
                  close();
                }}
              >
                Use selected invoice
              </button>
            </div>
          </div>
        );
      }
      return <Chooser />;
    });
  };

  const handleApplyBulkEdit = () => {
    if (selectedKeys.size === 0) return;
    setRows((prev) =>
      prev.map((r) => {
        if (!selectedKeys.has(r.rowKey) || r.status === 'SAVED') return r;
        if (bulkField === 'SUPPLIER') {
          const supName = bulkValue === '__NEW__' ? bulkCustomSupplier.trim() : bulkValue;
          if (!supName) return r;
          return {
            ...r,
            scanned: { ...r.scanned, supplierName: supName },
            customSupplierName: bulkValue === '__NEW__' ? supName : undefined,
          };
        }
        if (bulkField === 'DATE' && bulkValue) {
          return { ...r, scanned: { ...r.scanned, invoiceDate: bulkValue } };
        }
        if (bulkField === 'DUE_DATE' && bulkValue && r.scanned.documentType === 'INVOICE') {
          return { ...r, scanned: { ...r.scanned, dueDate: bulkValue, dueDateEstimated: false } };
        }
        if (bulkField === 'NOTES') {
          return { ...r, notes: bulkValue };
        }
        return r;
      })
    );
    setBulkPanelOpen(false);
  };

  // Two-phase commit matching DocumentReviewCommitService.java
  const handleCommitAccepted = async () => {
    if (!allAccepted || committing) return;
    setCommitting(true);
    try {
      if (activeKind === 'STATEMENT') {
        const batchId = pendingBatchIds[0];
        const selections: StatementInvoiceSelection[] = Array.from(statementSelections.entries()).map(
          ([rowIndex, inv]) => ({
            rowIndex,
            documentId: inv.documentId,
            supplierName: inv.values.supplierName,
            invoiceNo: inv.values.invoiceNo,
            documentType: inv.values.documentType,
          })
        );
        await documentAiApi.completeStatementBatch(batchId, store.storeID, {
          edits: Array.from(statementEdits.values()),
          selections,
        });
        setPendingBatchIds([]);
        await onSavedDocuments();
        await dialogPane.showInfo('Statement completed', 'Statement reconciliation saved and completed.');
        setStage('queue');
        await refreshQueue();
        return;
      }

      // Phase 1: Ensure custom suppliers exist & save each unsaved invoice/credit row
      let supplierList = [...suppliers];
      const resolveSupplierId = async (name: string): Promise<InvoiceSupplier> => {
        const existing = supplierList.find((s) => s.supplierName.toLowerCase() === name.toLowerCase());
        if (existing) return existing;
        await invoiceSupplierApi.create(name, store.storeID);
        supplierList = await invoiceSupplierApi.getAll(store.storeID);
        setSuppliers(supplierList);
        await onSuppliersChanged();
        const created = supplierList.find((s) => s.supplierName.toLowerCase() === name.toLowerCase());
        if (!created) throw new Error(`Unable to resolve newly created supplier "${name}"`);
        return created;
      };

      const workingRows = [...rows];
      for (let i = 0; i < workingRows.length; i++) {
        const row = workingRows[i];
        if (row.status === 'SAVED') continue;
        const sup = await resolveSupplierId(row.scanned.supplierName);
        if (row.scanned.documentType === 'CREDIT') {
          await creditApi.saveOrUpdate({
            creditID: 0,
            supplierID: sup.contactID,
            supplierName: sup.supplierName,
            storeID: store.storeID,
            creditNo: row.matchedReference || row.scanned.invoiceNo,
            creditDate: row.scanned.invoiceDate || new Date().toISOString().slice(0, 10),
            referenceInvoiceNo: null,
            creditAmount: Math.abs(row.scanned.amountCents) / 100,
            notes: row.notes || '',
          });
        } else {
          const amt = Math.abs(row.scanned.amountCents) / 100;
          const invDate = row.scanned.invoiceDate || new Date().toISOString().slice(0, 10);
          await invoiceApi.saveOrUpdate({
            supplierID: sup.contactID,
            supplierName: sup.supplierName,
            storeID: store.storeID,
            invoiceNo: row.matchedReference || row.scanned.invoiceNo,
            invoiceDate: invDate,
            dueDate: row.scanned.dueDate || addDaysIso(invDate, 30),
            description: 'pharmacy stock',
            quantity: 1,
            unitAmount: amt,
            importedInvoiceAmount: row.expectedAmountCents !== null ? Math.abs(row.expectedAmountCents) / 100 : 0,
            variance: row.varianceCents !== null ? row.varianceCents / 100 : 0,
            credits: 0,
            totalAfterCredits: amt,
            notes: row.notes || '',
            invoiceExists: true,
            importExists: row.expectedAmountCents !== null,
            creditExists: false,
          });
        }
        workingRows[i] = { ...row, status: 'SAVED' };
        setRows([...workingRows]);
      }

      // Phase 2: Complete each unfinished batch independently
      const unfinished: number[] = [];
      const errors: string[] = [];
      for (const batchId of pendingBatchIds) {
        const batchRows = workingRows.filter((r) => r.batchId === batchId);
        const byDoc = new Map<number, InvoiceReconciliationRow[]>();
        for (const r of batchRows) {
          const list = byDoc.get(r.documentId) || [];
          list.push(r);
          byDoc.set(r.documentId, list);
        }
        const entered: EnteredDocument[] = Array.from(byDoc.entries()).map(([docId, list]) => {
          const dates = list.map((x) => x.scanned.invoiceDate).filter(Boolean).sort() as string[];
          return {
            documentId: docId,
            invoiceDate: dates[0] || null,
            rows: list.map((x) => x.scanned),
          };
        });
        try {
          await documentAiApi.completeInvoiceBatch(batchId, store.storeID, entered);
        } catch (err) {
          unfinished.push(batchId);
          errors.push(`Batch #${batchId}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      setPendingBatchIds(unfinished);
      await onSavedDocuments();

      if (unfinished.length > 0) {
        await dialogPane.showError(
          'Some batches did not finish filing',
          `All invoices were saved, but completion failed for:\n${errors.join('\n')}\nUse "Retry completion" to finish filing without resaving.`
        );
      } else {
        await dialogPane.showInfo('Saved & completed', 'All accepted documents have been saved and filed.');
        setStage('queue');
        await refreshQueue();
      }
    } catch (err) {
      await dialogPane.showError('Failed while saving documents', err);
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '18px 22px', gap: 12, background: '#ffffff' }}>
      {/* Persistent Header matching 12-ai-invoice-scan.png */}
      <div>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#0f60ff', letterSpacing: '0.06em' }}>
          DOCUMENT AI
        </div>
        <h2 style={{ margin: '2px 0 4px 0', fontSize: 24, fontWeight: 600, color: '#283046' }}>
          Document review queue
        </h2>
        <div style={{ fontSize: 13, color: '#6e6b7b' }}>
          Review invoices and statements discovered in this store&apos;s watched Google Drive folders.
        </div>
      </div>

      {/* Scan source toolbar (#f8f8fb) */}
      <div
        style={{
          background: '#f8f8fb',
          borderRadius: 8,
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 12.5, color: '#6e6b7b' }}>
            Source folders and automatic scanning are managed from Settings.
          </span>
          <button
            type="button"
            className="mfx-btn mfx-btn-primary"
            disabled={scanningNow}
            onClick={async () => {
              setScanningNow(true);
              try {
                await documentAiApi.scanNow(store.storeID);
                await refreshQueue();
              } catch (err) {
                await dialogPane.showError('Scan failed', err);
              } finally {
                setScanningNow(false);
              }
            }}
          >
            {scanningNow ? 'Scanning...' : 'Scan now'}
          </button>
          <button
            type="button"
            className="mfx-btn mfx-btn-outline"
            style={{ width: 34, padding: 0 }}
            title="Refresh queue"
            onClick={() => refreshQueue()}
          >
            <FxIcon.Refresh size={15} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="mfx-btn mfx-btn-outline"
            disabled={readyInvoiceBatchIds.length === 0 || Boolean(loadProgress)}
            onClick={() => openInvoiceBatches(readyInvoiceBatchIds, true)}
          >
            Refresh all Z-Office amounts
          </button>
          <button
            type="button"
            className="mfx-btn mfx-btn-primary"
            disabled={readyInvoiceBatchIds.length === 0 || Boolean(loadProgress)}
            onClick={() => openInvoiceBatches(readyInvoiceBatchIds, false)}
          >
            Review all invoices
          </button>
        </div>
      </div>

      {loadProgress && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 12, color: '#6e6b7b' }}>
            Reconciling documents ({loadProgress.done} / {loadProgress.total})...
          </div>
          <div className="mfx-progress-bar" />
        </div>
      )}

      {/* Results / Review Summary Bar */}
      {stage !== 'queue' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            padding: '6px 2px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              className="mfx-btn mfx-btn-outline"
              style={{ height: 32 }}
              onClick={() => {
                setStage('queue');
                refreshQueue();
              }}
            >
              &lsaquo; Back to queue
            </button>
            <span style={{ fontWeight: 600, fontSize: 14, color: '#283046' }}>
              {activeKind === 'STATEMENT' ? 'Statement reconciliation' : 'Reconciliation results'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <label className="mfx-checkbox">
              <input
                type="checkbox"
                checked={showAccepted}
                onChange={(e) => setShowAccepted(e.target.checked)}
              />
              <span>Show accepted rows</span>
            </label>
            <span style={{ fontSize: 13, fontWeight: 500 }}>
              {acceptedCount} / {rows.length} accepted
            </span>
            <button
              type="button"
              className="mfx-btn mfx-btn-primary"
              disabled={!allAccepted || committing}
              onClick={handleCommitAccepted}
            >
              {committing
                ? 'Saving...'
                : rows.every((r) => r.status === 'SAVED') && pendingBatchIds.length > 0
                  ? 'Retry completion'
                  : 'Save accepted documents'}
            </button>
          </div>
        </div>
      )}

      {/* Statement Totals Bar */}
      {stage !== 'queue' && statementTotals && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
          <div style={{ background: '#f8f8fb', border: '1px solid #e2e1e7', borderRadius: 8, padding: '10px 14px' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#6e6b7b' }}>PRINTED STATEMENT AMOUNT</div>
            <div style={{ fontSize: 18, fontWeight: 600, color: '#283046', marginTop: 4 }}>
              {statementTotals.printed !== null ? fmtCents(statementTotals.printed) : 'Unavailable'}
            </div>
          </div>
          <div style={{ background: '#f8f8fb', border: '1px solid #e2e1e7', borderRadius: 8, padding: '10px 14px' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#6e6b7b' }}>EXTRACTED INVOICES + CREDITS</div>
            <div style={{ fontSize: 18, fontWeight: 600, color: '#283046', marginTop: 4 }}>
              {fmtCents(statementTotals.extracted)}
            </div>
          </div>
          <div style={{ background: '#f8f8fb', border: '1px solid #e2e1e7', borderRadius: 8, padding: '10px 14px' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#6e6b7b' }}>STATEMENT VARIANCE</div>
            <div
              style={{
                fontSize: 18,
                fontWeight: 600,
                marginTop: 4,
                color:
                  statementTotals.variance === null
                    ? '#6e6b7b'
                    : statementTotals.variance === 0
                      ? '#27865e'
                      : Math.abs(statementTotals.variance) <= 20
                        ? '#b77b00'
                        : '#c63748',
              }}
            >
              {statementTotals.variance !== null ? fmtCents(statementTotals.variance) : '—'}
            </div>
          </div>
        </div>
      )}

      {/* STAGE 1: QUEUE TABLE */}
      {stage === 'queue' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, gap: 8 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: '#283046' }}>
            {queueLoading ? 'Loading the store review queue...' : 'Waiting for review'}
          </div>
          <div className="fx-table-wrap" style={{ flex: 1 }}>
            <table className="fx-table fx-table-fill">
              <thead>
                <tr>
                  <th>SOURCE</th>
                  <th>TYPE</th>
                  <th>STATUS</th>
                  <th>CONTENTS</th>
                  <th className="fx-col-fill">DETAILS</th>
                  <th>DISCOVERED</th>
                  <th style={{ minWidth: 230 }}>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {queue.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="fx-table-empty">
                      No Drive documents currently require review.
                    </td>
                  </tr>
                ) : (
                  queue.map((b) => (
                    <tr key={b.id}>
                      <td className="left">{b.sourceLabel}</td>
                      <td>{b.kind === 'STATEMENT' ? 'Statement' : 'Invoice batch'}</td>
                      <td>{b.status}</td>
                      <td>
                        {b.documentCount} PDF{b.documentCount === 1 ? '' : 's'} &middot; {b.transactionCount} rows
                      </td>
                      <td className="fx-col-fill">{b.error || 'Ready for review'}</td>
                      <td>{new Date(b.createdAt).toLocaleString()}</td>
                      <td>
                        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'nowrap', alignItems: 'center' }}>
                          {b.status === 'REVIEW_REQUIRED' && (
                            <button
                              type="button"
                              className="mfx-btn mfx-btn-primary"
                              style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                              onClick={() =>
                                b.kind === 'STATEMENT'
                                  ? openStatementBatch(b.id)
                                  : openInvoiceBatches([b.id], false)
                              }
                            >
                              Review
                            </button>
                          )}
                          {b.status === 'FAILED' && (
                            <button
                              type="button"
                              className="mfx-btn mfx-btn-outline-primary"
                              style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                              onClick={async () => {
                                await documentAiApi.retryBatch(b.id, store.storeID);
                                await documentAiApi.scanNow(store.storeID);
                                await refreshQueue();
                              }}
                            >
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            className="mfx-btn mfx-btn-outline"
                            style={{ height: 28, padding: '0 8px', fontSize: 12 }}
                            title="Rescan"
                            onClick={async () => {
                              await documentAiApi.rescanBatch(b.id, store.storeID);
                              await refreshQueue();
                            }}
                          >
                            <FxIcon.Refresh size={13} />
                          </button>
                          <button
                            type="button"
                            className="mfx-btn mfx-btn-outline"
                            style={{ height: 28, padding: '0 8px', fontSize: 12 }}
                            onClick={async () => {
                              await documentAiApi.dismissBatch(b.id, store.storeID);
                              await refreshQueue();
                            }}
                          >
                            Dismiss
                          </button>
                          <button
                            type="button"
                            className="mfx-btn mfx-btn-danger-outline"
                            style={{ height: 28, padding: '0 8px', fontSize: 12 }}
                            onClick={async () => {
                              const ok = await dialogPane.showConfirm(
                                'Move PDF(s) to Drive Trash?',
                                `Delete "${b.sourceLabel}" from review and move its PDFs to Google Drive Trash?`,
                                { confirmLabel: 'Delete', danger: true }
                              );
                              if (!ok) return;
                              await documentAiApi.deleteBatch(b.id, store.storeID);
                              await refreshQueue();
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 11.5, color: '#8a8896' }}>
            Queued means waiting for the worker; Scanning means Gemini is processing; Failed rows show a reason and can be retried. This table refreshes every 5 seconds.
          </div>
        </div>
      )}

      {/* STAGE 2: RECONCILIATION RESULTS TABLE */}
      {stage === 'results' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, gap: 8 }}>
          {/* Bulk selection toolbar */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12.5, color: '#6e6b7b' }}>{selectedKeys.size} selected</span>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={{ height: 30, fontSize: 12 }}
                onClick={() => setSelectedKeys(new Set(visibleRows.map((r) => r.rowKey)))}
              >
                Select all
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={{ height: 30, fontSize: 12 }}
                onClick={() => setSelectedKeys(new Set())}
              >
                Clear selection
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={{ height: 30, fontSize: 12 }}
                disabled={selectedKeys.size === 0}
                onClick={() => setBulkPanelOpen((v) => !v)}
              >
                Edit selected
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                style={{ height: 30, fontSize: 12 }}
                disabled={selectedKeys.size === 0}
                onClick={() => {
                  setRows((prev) =>
                    prev.map((r) =>
                      selectedKeys.has(r.rowKey) && r.status !== 'SAVED' ? { ...r, status: 'ACCEPTED' } : r
                    )
                  );
                }}
              >
                Accept selected
              </button>
            </div>
          </div>

          {bulkPanelOpen && (
            <div style={{ background: '#f8f8fb', border: '1px solid #e2e1e7', borderRadius: 6, padding: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <select
                value={bulkField}
                onChange={(e) => {
                  setBulkField(e.target.value as typeof bulkField);
                  setBulkValue('');
                }}
                style={{ height: 34, borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 8px' }}
              >
                <option value="SUPPLIER">Supplier</option>
                <option value="DATE">Document date</option>
                <option value="DUE_DATE">Due date</option>
                <option value="NOTES">Notes</option>
              </select>

              {bulkField === 'SUPPLIER' ? (
                <>
                  <select
                    value={bulkValue}
                    onChange={(e) => setBulkValue(e.target.value)}
                    style={{ height: 34, borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 8px' }}
                  >
                    <option value="">Choose supplier...</option>
                    {suppliers.map((s) => (
                      <option key={s.contactID} value={s.supplierName}>
                        {s.supplierName}
                      </option>
                    ))}
                    <option value="__NEW__">New supplier...</option>
                  </select>
                  {bulkValue === '__NEW__' && (
                    <input
                      placeholder="New supplier name"
                      value={bulkCustomSupplier}
                      onChange={(e) => setBulkCustomSupplier(e.target.value)}
                      style={{ height: 34, borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 8px' }}
                    />
                  )}
                </>
              ) : (
                <input
                  type={bulkField === 'NOTES' ? 'text' : 'date'}
                  value={bulkValue}
                  onChange={(e) => setBulkValue(e.target.value)}
                  style={{ height: 34, borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 8px' }}
                />
              )}

              <button type="button" className="mfx-btn mfx-btn-primary" style={{ height: 34 }} onClick={handleApplyBulkEdit}>
                Apply to selected
              </button>
            </div>
          )}

          <div className="fx-table-wrap" style={{ flex: 1 }}>
            <table className="fx-table fx-table-fill">
              <thead>
                <tr>
                  <th style={{ width: 32 }} />
                  <th>STATUS</th>
                  <th>SUPPLIER</th>
                  <th>REFERENCE</th>
                  <th>TYPE</th>
                  <th>OCR DATE</th>
                  <th>{activeKind === 'STATEMENT' ? 'STATEMENT' : 'SCANNED'}</th>
                  <th>{activeKind === 'STATEMENT' ? 'ENTERED INVOICE' : 'EXPECTED'}</th>
                  <th>VARIANCE</th>
                  <th className="fx-col-fill">SOURCE PDF</th>
                  <th style={{ minWidth: 190 }}>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => {
                  const fc = r.scanned.fieldConfidences;
                  const low = (val?: number) => (val ?? 1) <= REVIEW_CONFIDENCE;
                  const checked = selectedKeys.has(r.rowKey);
                  return (
                    <tr key={r.rowKey} style={{ background: rowBgColor(r.status) }}>
                      <td>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = new Set(selectedKeys);
                            if (e.target.checked) next.add(r.rowKey);
                            else next.delete(r.rowKey);
                            setSelectedKeys(next);
                          }}
                        />
                      </td>
                      <td style={{ fontWeight: 600, fontSize: 11 }}>{r.status}</td>
                      <td className="left" style={{ background: low(fc.supplier) ? '#ffd9de' : undefined }}>
                        {r.scanned.supplierName}
                      </td>
                      <td style={{ background: low(fc.reference) ? '#ffd9de' : undefined }}>
                        {r.matchedReference || r.scanned.invoiceNo}
                      </td>
                      <td style={{ background: low(fc.type) ? '#ffd9de' : undefined }}>
                        {r.scanned.documentType}
                      </td>
                      <td style={{ background: low(fc.date) ? '#ffd9de' : undefined }}>
                        {formatDateAU(r.scanned.invoiceDate)}
                      </td>
                      <td style={{ background: low(fc.amount) ? '#ffd9de' : undefined }}>
                        {fmtCents(r.scanned.amountCents)}
                      </td>
                      <td>{fmtCents(r.expectedAmountCents)}</td>
                      <td>{fmtCents(r.varianceCents)}</td>
                      <td className="fx-col-fill">
                        {r.sourceFile}
                      </td>
                      <td>
                        <div style={{ display: 'inline-flex', gap: 4, flexWrap: 'nowrap', alignItems: 'center' }}>
                          <button
                            type="button"
                            className="mfx-btn mfx-btn-primary"
                            style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                            onClick={() => openRowReview(r)}
                          >
                            {r.status === 'SAVED' ? 'Saved' : 'Review'}
                          </button>
                          <button
                            type="button"
                            className="mfx-btn mfx-btn-outline"
                            style={{ height: 26, padding: '0 6px', fontSize: 11 }}
                            onClick={async () => {
                              await documentAiApi.dismissDocument(r.documentId, store.storeID);
                              setRows((prev) => prev.filter((x) => x.documentId !== r.documentId));
                            }}
                          >
                            Dismiss
                          </button>
                          <button
                            type="button"
                            className="mfx-btn mfx-btn-danger-outline"
                            style={{ height: 26, padding: '0 6px', fontSize: 11 }}
                            onClick={async () => {
                              await documentAiApi.deleteDocument(r.documentId, store.storeID);
                              setRows((prev) => prev.filter((x) => x.documentId !== r.documentId));
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STAGE 3: SPLIT PDF EVIDENCE & FORM REVIEW */}
      {stage === 'review' && activeRow && (
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'minmax(420px, 1fr) 365px', gap: 16, minHeight: 0 }}>
          <PdfEvidenceViewer
            pdfBuffer={pdfBuffer}
            loading={pdfLoading}
            evidence={pdfMode === 'source' ? activeRow.evidence : undefined}
            topRightToggle={
              activeKind === 'STATEMENT' && activeRow.matchedStatementInvoice?.documentId ? (
                <button
                  type="button"
                  className="mfx-btn mfx-btn-outline-primary"
                  style={{ height: 30, fontSize: 12 }}
                  onClick={() => {
                    const next = pdfMode === 'source' ? 'matched' : 'source';
                    setPdfMode(next);
                    fetchPdfCached(
                      next === 'source'
                        ? activeRow.documentId
                        : activeRow.matchedStatementInvoice!.documentId
                    );
                  }}
                >
                  {pdfMode === 'source'
                    ? activeRow.scanned.documentType === 'CREDIT'
                      ? 'Show credit PDF'
                      : 'Show invoice PDF'
                    : 'Show statement PDF'}
                </button>
              ) : undefined
            }
          />

          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e1e7',
              borderRadius: 8,
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontWeight: 600, fontSize: 14, color: '#283046' }}>Document details</span>
              <span style={{ fontSize: 11.5, fontWeight: 600, color: '#0f60ff' }}>{activeRow.status}</span>
            </div>

            <div className="mfx-field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="mfx-field-label">Supplier</label>
                <button
                  type="button"
                  className="fx-clear-filter-link"
                  onClick={() => setUseCustomSupplier((v) => !v)}
                >
                  {useCustomSupplier ? 'Choose existing' : 'Custom new supplier'}
                </button>
              </div>
              {useCustomSupplier ? (
                <div className="mfx-input-wrap">
                  <input
                    value={reviewForm.customSupplier}
                    placeholder="Enter new supplier name"
                    onChange={(e) => setReviewForm((f) => ({ ...f, customSupplier: e.target.value }))}
                  />
                </div>
              ) : (
                <div className="mfx-input-wrap">
                  <select
                    value={reviewForm.supplierName}
                    onChange={(e) => setReviewForm((f) => ({ ...f, supplierName: e.target.value }))}
                  >
                    <option value="">Select supplier...</option>
                    {suppliers.map((s) => (
                      <option key={s.contactID} value={s.supplierName}>
                        {s.supplierName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="mfx-field">
              <label className="mfx-field-label">Document type</label>
              <div className="mfx-input-wrap">
                <select
                  value={reviewForm.documentType}
                  onChange={(e) =>
                    setReviewForm((f) => ({
                      ...f,
                      documentType: e.target.value as 'INVOICE' | 'CREDIT',
                    }))
                  }
                >
                  <option value="INVOICE">Invoice</option>
                  <option value="CREDIT">Credit</option>
                </select>
              </div>
            </div>

            <div className="mfx-field">
              <label className="mfx-field-label">Reference</label>
              <div className="mfx-input-wrap">
                <input
                  value={reviewForm.invoiceNo}
                  onChange={(e) => setReviewForm((f) => ({ ...f, invoiceNo: e.target.value }))}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
              <div className="mfx-field">
                <label className="mfx-field-label">Document date</label>
                <div className="mfx-input-wrap">
                  <input
                    type="date"
                    value={reviewForm.invoiceDate}
                    onChange={(e) => setReviewForm((f) => ({ ...f, invoiceDate: e.target.value }))}
                  />
                </div>
              </div>
              {reviewForm.documentType === 'INVOICE' && (
                <div className="mfx-field">
                  <label className="mfx-field-label">Due date</label>
                  <div className="mfx-input-wrap">
                    <input
                      type="date"
                      value={reviewForm.dueDate}
                      onChange={(e) => setReviewForm((f) => ({ ...f, dueDate: e.target.value }))}
                    />
                  </div>
                  {activeRow.scanned.dueDateEstimated && (
                    <span style={{ fontSize: 11, color: '#b77b00' }}>Estimated (+30 days)</span>
                  )}
                </div>
              )}
            </div>

            <div className="mfx-field">
              <label className="mfx-field-label">Amount ($)</label>
              <div className="mfx-input-wrap">
                <span className="mfx-input-addon">$</span>
                <input
                  value={reviewForm.amount}
                  onChange={(e) => setReviewForm((f) => ({ ...f, amount: e.target.value }))}
                />
              </div>
            </div>

            <div style={{ background: '#f8f8fb', borderRadius: 6, padding: '8px 10px', fontSize: 12.5 }}>
              <div>Expected: <strong>{fmtCents(activeRow.expectedAmountCents)}</strong></div>
              <div>Variance: <strong>{fmtCents(activeRow.varianceCents)}</strong></div>
            </div>

            {activeKind === 'INVOICE_BATCH' ? (
              <button
                type="button"
                className="mfx-btn mfx-btn-outline-primary"
                onClick={handleRefreshSingleZ}
              >
                Refresh Z-Office amount
              </button>
            ) : (
              <button
                type="button"
                className="mfx-btn mfx-btn-outline-primary"
                onClick={openStatementMatchChooser}
              >
                Choose matching invoice
              </button>
            )}

            <div className="mfx-field">
              <label className="mfx-field-label">Notes</label>
              <div className="mfx-input-wrap" style={{ padding: '4px 8px' }}>
                <textarea
                  rows={2}
                  value={reviewForm.notes}
                  onChange={(e) => setReviewForm((f) => ({ ...f, notes: e.target.value }))}
                />
              </div>
            </div>

            <div style={{ marginTop: 'auto', display: 'flex', gap: 8, paddingTop: 6 }}>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={{ flex: 1 }}
                onClick={() => setStage('results')}
              >
                Back to scanned list
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                style={{ flex: 1 }}
                onClick={handleAcceptActiveRow}
              >
                Accept
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
