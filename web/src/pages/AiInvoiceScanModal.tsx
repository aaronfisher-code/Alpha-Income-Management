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
import { useViewportTier } from '../components/fx/useViewport';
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

function fmtSignedCents(cents: number | null): string {
  if (cents === null || cents === undefined) return '—';
  if (cents > 0) return `+${formatCurrency(cents / 100)}`;
  return formatCurrency(cents / 100);
}

function formatQueueStatus(status: BatchSummary['status']): string {
  const map: Record<string, string> = {
    REVIEW_REQUIRED: 'Review required',
    QUEUED: 'Queued',
    SCANNING: 'Scanning',
    FAILED: 'Failed',
    COMPLETED: 'Completed',
  };
  return map[status] || status.replace(/_/g, ' ');
}

function formatRowStatus(status: InvoiceReconciliationRow['status']): string {
  const map: Record<string, string> = {
    MATCHED: 'Matched',
    ACCEPTED: 'Accepted',
    SAVED: 'Saved',
    WITHIN_TOLERANCE: 'Within tolerance',
    NEEDS_REVIEW: 'Needs review',
    MISSING: 'Missing',
    ERROR: 'Error',
  };
  return map[status] || status.replace(/_/g, ' ');
}

function formatCompactDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}, ${hh}:${min}`;
}

function variancePillClass(cents: number | null): string {
  if (cents === null || cents === undefined) return 'fx-inv-var-pill';
  const abs = Math.abs(cents);
  if (abs === 0) return 'fx-inv-var-pill ok';
  if (abs <= 20) return 'fx-inv-var-pill warn';
  return 'fx-inv-var-pill alert';
}

function isRowAccepted(status: InvoiceReconciliationRow['status']): boolean {
  return status === 'MATCHED' || status === 'ACCEPTED' || status === 'SAVED';
}

function rowBgColor(status: InvoiceReconciliationRow['status']): string {
  if (status === 'MATCHED' || status === 'ACCEPTED' || status === 'SAVED') return 'var(--ai-row-ok)';
  if (status === 'WITHIN_TOLERANCE') return 'var(--ai-row-warn)';
  return 'var(--ai-row-alert)';
}

function rowStatusBadgeTone(status: InvoiceReconciliationRow['status']): string {
  if (status === 'MATCHED' || status === 'ACCEPTED' || status === 'SAVED') return 'success';
  if (status === 'WITHIN_TOLERANCE') return 'warning';
  return 'danger';
}

function queueStatusBadgeTone(status: BatchSummary['status']): string {
  if (status === 'REVIEW_REQUIRED') return 'primary';
  if (status === 'FAILED') return 'danger';
  if (status === 'QUEUED' || status === 'SCANNING') return 'warning';
  return 'success';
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
  const tier = useViewportTier();
  const isMobile = tier === 'mobile';
  const isCompact = tier !== 'desktop';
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
  const [pdfExpanded, setPdfExpanded] = useState(false);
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
    setPdfExpanded(false);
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
          <div style={{ width: 'min(820px, 100%)', display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 10 }}>
            <h3 style={{ margin: 0, fontSize: 16, color: 'var(--alpha-text-dark)' }}>
              {activeRow!.scanned.supplierName} &middot; Statement reference {activeRow!.scanned.invoiceNo}
            </h3>
            <div style={{ fontSize: 12.5, color: 'var(--alpha-text)' }}>
              Choose the saved invoice or credit that matches this statement row (1-to-1).
            </div>
            {isMobile ? (
              <div className="fx-mobile-cards" style={{ maxHeight: 340, padding: '2px 0' }}>
                {candidates.map((c, idx) => {
                  const diff = c.values.amountCents - activeRow!.scanned.amountCents;
                  const selected = pickedIdx === idx;
                  return (
                    <div
                      key={`${c.values.invoiceNo}-${idx}`}
                      className="fx-mobile-card interactive"
                      role="button"
                      tabIndex={0}
                      style={{
                        borderColor: selected ? 'var(--alpha-primary)' : undefined,
                        background: selected ? 'var(--alpha-primary-tint)' : undefined,
                        padding: '10px 12px',
                        gap: 5,
                      }}
                      onClick={() => setPickedIdx(idx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setPickedIdx(idx);
                        }
                      }}
                    >
                      <div className="fx-mobile-card-head">
                        <div style={{ minWidth: 0 }}>
                          <div className="fx-mobile-card-title">{c.values.supplierName}</div>
                          <div className="fx-mobile-card-subtitle">
                            #{c.values.invoiceNo} &middot; {formatDateAU(c.values.invoiceDate)}
                          </div>
                        </div>
                        <div className="fx-mobile-card-amount">{fmtCents(c.values.amountCents)}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11.5, color: 'var(--alpha-text)' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {c.values.sourceFile || 'Manual'}
                        </span>
                        <span className={variancePillClass(diff)}>{fmtSignedCents(diff)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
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
                            background: selected ? 'var(--alpha-primary-tint)' : undefined,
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
            )}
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

  const handleRetryBatch = async (b: BatchSummary) => {
    await documentAiApi.retryBatch(b.id, store.storeID);
    await documentAiApi.scanNow(store.storeID);
    await refreshQueue();
  };

  const handleRescanBatch = async (b: BatchSummary) => {
    await documentAiApi.rescanBatch(b.id, store.storeID);
    await refreshQueue();
  };

  const handleDismissBatch = async (b: BatchSummary) => {
    await documentAiApi.dismissBatch(b.id, store.storeID);
    await refreshQueue();
  };

  const handleDeleteBatch = async (b: BatchSummary) => {
    const ok = await dialogPane.showConfirm(
      'Move PDF(s) to Drive Trash?',
      `Delete "${b.sourceLabel}" from review and move its PDFs to Google Drive Trash?`,
      { confirmLabel: 'Delete', danger: true }
    );
    if (!ok) return;
    await documentAiApi.deleteBatch(b.id, store.storeID);
    await refreshQueue();
  };

  const toggleRowSelected = (rowKey: string, checked: boolean) => {
    const next = new Set(selectedKeys);
    if (checked) next.add(rowKey);
    else next.delete(rowKey);
    setSelectedKeys(next);
  };

  const handleScanNow = async () => {
    setScanningNow(true);
    try {
      await documentAiApi.scanNow(store.storeID);
      await refreshQueue();
    } catch (err) {
      await dialogPane.showError('Scan failed', err);
    } finally {
      setScanningNow(false);
    }
  };

  const commitButtonLabel = committing
    ? 'Saving...'
    : rows.every((r) => r.status === 'SAVED') && pendingBatchIds.length > 0
      ? 'Retry completion'
      : 'Save accepted documents';

  return (
    <div className={`fx-ai-modal${isMobile ? ' fx-ai-modal-mobile' : ''}`}>
      {/* Header: desktop keeps persistent 12-ai-invoice-scan.png header; mobile adapts cleanly per stage */}
      {!isMobile ? (
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--alpha-primary-text)', letterSpacing: '0.06em' }}>
            DOCUMENT AI
          </div>
          <h2 style={{ margin: '2px 0 4px 0', fontSize: 24, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
            Document review queue
          </h2>
          <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>
            Review invoices and statements discovered in this store&apos;s watched Google Drive folders.
          </div>
        </div>
      ) : stage === 'queue' ? (
        <div className="fx-ai-mobile-queue-head">
          <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--alpha-primary-text)', letterSpacing: '0.06em' }}>
            DOCUMENT AI
          </div>
          <h2 style={{ margin: '1px 0 2px 0', fontSize: 19, fontWeight: 600, color: 'var(--alpha-text-dark)', lineHeight: 1.2 }}>
            Document review queue
          </h2>
          <div style={{ fontSize: 12, color: 'var(--alpha-text)', lineHeight: 1.35 }}>
            Review invoices and statements from watched Drive folders.
          </div>
        </div>
      ) : stage === 'results' ? (
        <div className="fx-ai-mobile-header">
          <button
            type="button"
            className="mfx-btn mfx-btn-outline fx-ai-back-btn"
            onClick={() => {
              setStage('queue');
              refreshQueue();
            }}
          >
            &lsaquo; Queue
          </button>
          <div className="fx-ai-mobile-header-title">
            <div className="fx-ai-mobile-title-text">
              {activeKind === 'STATEMENT' ? 'Statement reconciliation' : 'Reconciliation results'}
            </div>
            <div className="fx-ai-mobile-title-sub">
              {acceptedCount} of {rows.length} accepted
            </div>
          </div>
        </div>
      ) : (
        <div className="fx-ai-mobile-header">
          <button
            type="button"
            className="mfx-btn mfx-btn-outline fx-ai-back-btn"
            onClick={() => setStage('results')}
          >
            &lsaquo; List
          </button>
          <div className="fx-ai-mobile-header-title">
            <div className="fx-ai-mobile-title-text">
              {activeRow?.scanned.supplierName || 'Document review'}
            </div>
            <div className="fx-ai-mobile-title-sub">
              {activeRow?.matchedReference || activeRow?.scanned.invoiceNo || activeRow?.sourceFile || ''}
            </div>
          </div>
          {activeRow && (
            <span className={`fx-mobile-card-badge ${rowStatusBadgeTone(activeRow.status)}`}>
              {formatRowStatus(activeRow.status)}
            </span>
          )}
        </div>
      )}

      {/* Scan source toolbar (#f8f8fb); mobile renders a clean full-width toolbar on Stage 1 */}
      {(!isCompact || stage === 'queue') && (
        isMobile ? (
          <div className="fx-ai-mobile-toolbar">
            <div className="fx-ai-mobile-toolbar-row">
              <button
                type="button"
                className="mfx-btn mfx-btn-outline-primary"
                style={{ flex: 1, height: 36 }}
                disabled={scanningNow}
                onClick={handleScanNow}
              >
                {scanningNow ? 'Scanning...' : 'Scan now'}
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={{ width: 38, height: 36, padding: 0, flexShrink: 0 }}
                title="Refresh queue"
                aria-label="Refresh queue"
                onClick={() => refreshQueue()}
              >
                <FxIcon.Refresh size={15} />
              </button>
            </div>
            <button
              type="button"
              className="mfx-btn mfx-btn-outline"
              style={{ width: '100%', height: 36, fontSize: 12.5 }}
              disabled={readyInvoiceBatchIds.length === 0 || Boolean(loadProgress)}
              onClick={() => openInvoiceBatches(readyInvoiceBatchIds, true)}
            >
              Refresh all Z-Office amounts
            </button>
            <button
              type="button"
              className="mfx-btn mfx-btn-primary"
              style={{ width: '100%', height: 40 }}
              disabled={readyInvoiceBatchIds.length === 0 || Boolean(loadProgress)}
              onClick={() => openInvoiceBatches(readyInvoiceBatchIds, false)}
            >
              Review all invoices
            </button>
          </div>
        ) : (
          <div className="fx-ai-toolbar">
            <div className="fx-ai-toolbar-group">
              <span style={{ fontSize: 12.5, color: 'var(--alpha-text)' }}>
                Source folders and automatic scanning are managed from Settings.
              </span>
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                disabled={scanningNow}
                onClick={handleScanNow}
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

            <div className="fx-ai-toolbar-group">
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
        )
      )}

      {loadProgress && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
          <div style={{ fontSize: 12, color: 'var(--alpha-text)' }}>
            Reconciling documents ({loadProgress.done} / {loadProgress.total})...
          </div>
          <div className="mfx-progress-bar" />
        </div>
      )}

      {/* Results / Review Summary Bar (desktop & tablet; mobile uses dedicated per-stage headers & footers) */}
      {stage !== 'queue' && !isMobile && (
        <div className="fx-ai-summary-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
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
            <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--alpha-text-dark)' }}>
              {activeKind === 'STATEMENT' ? 'Statement reconciliation' : 'Reconciliation results'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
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
              {commitButtonLabel}
            </button>
          </div>
        </div>
      )}

      {/* Statement Totals Bar */}
      {stage !== 'queue' && statementTotals && !(isMobile && stage === 'review') && (
        isMobile ? (
          <div className="fx-ai-statement-kpi">
            <div className="fx-ai-statement-kpi-cell">
              <span className="fx-ai-statement-kpi-label">Printed</span>
              <span className="fx-ai-statement-kpi-val">
                {statementTotals.printed !== null ? fmtCents(statementTotals.printed) : 'N/A'}
              </span>
            </div>
            <div className="fx-ai-statement-kpi-cell">
              <span className="fx-ai-statement-kpi-label">Extracted</span>
              <span className="fx-ai-statement-kpi-val">{fmtCents(statementTotals.extracted)}</span>
            </div>
            <div className="fx-ai-statement-kpi-cell" style={{ alignItems: 'flex-end', textAlign: 'right' }}>
              <span className="fx-ai-statement-kpi-label">Variance</span>
              <span className={variancePillClass(statementTotals.variance)}>
                {fmtSignedCents(statementTotals.variance)}
              </span>
            </div>
          </div>
        ) : (
          <div className="fx-ai-statement-totals">
            <div style={{ background: 'var(--glass-surface)', border: '1px solid var(--glass-border)', boxShadow: 'var(--glass-highlight)', borderRadius: 12, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--alpha-text)' }}>PRINTED STATEMENT AMOUNT</div>
              <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--alpha-text-dark)', marginTop: 4 }}>
                {statementTotals.printed !== null ? fmtCents(statementTotals.printed) : 'Unavailable'}
              </div>
            </div>
            <div style={{ background: 'var(--glass-surface)', border: '1px solid var(--glass-border)', boxShadow: 'var(--glass-highlight)', borderRadius: 12, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--alpha-text)' }}>EXTRACTED INVOICES + CREDITS</div>
              <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--alpha-text-dark)', marginTop: 4 }}>
                {fmtCents(statementTotals.extracted)}
              </div>
            </div>
            <div style={{ background: 'var(--glass-surface)', border: '1px solid var(--glass-border)', boxShadow: 'var(--glass-highlight)', borderRadius: 12, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--alpha-text)' }}>STATEMENT VARIANCE</div>
              <div
                style={{
                  fontSize: 18,
                  fontWeight: 600,
                  marginTop: 4,
                  color:
                    statementTotals.variance === null
                      ? 'var(--alpha-text)'
                      : statementTotals.variance === 0
                        ? 'var(--alpha-success-text)'
                        : Math.abs(statementTotals.variance) <= 20
                          ? 'var(--alpha-warning-text)'
                          : 'var(--alpha-danger-text)',
                }}
              >
                {statementTotals.variance !== null ? fmtCents(statementTotals.variance) : '—'}
              </div>
            </div>
          </div>
        )
      )}

      {/* STAGE 1: QUEUE TABLE / MOBILE CARDS */}
      {stage === 'queue' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, gap: 8 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
            {queueLoading ? 'Loading the store review queue...' : 'Waiting for review'}
          </div>
          {isCompact ? (
            <div className="fx-mobile-cards" style={{ padding: '2px 0 8px' }}>
              {queue.length === 0 ? (
                <div className="fx-table-empty">No Drive documents currently require review.</div>
              ) : (
                queue.map((b) => (
                  <div key={b.id} className="fx-mobile-card fx-ai-queue-card">
                    <div className="fx-mobile-card-head">
                      <div style={{ minWidth: 0 }}>
                        <div className="fx-mobile-card-title" style={{ overflowWrap: 'anywhere' }}>
                          {b.sourceLabel}
                        </div>
                        <div className="fx-mobile-card-subtitle">
                          {b.kind === 'STATEMENT' ? 'Statement' : 'Invoice batch'} &middot; {b.documentCount} PDF
                          {b.documentCount === 1 ? '' : 's'} &middot; {b.transactionCount} rows
                        </div>
                      </div>
                      <span className={`fx-mobile-card-badge ${queueStatusBadgeTone(b.status)}`} style={{ flexShrink: 0 }}>
                        {formatQueueStatus(b.status)}
                      </span>
                    </div>

                    <div className="fx-ai-card-meta-line">
                      <span>Discovered {formatCompactDateTime(b.createdAt)}</span>
                    </div>

                    {b.error && (
                      <div className="fx-mobile-card-note" style={{ background: 'var(--alpha-danger-bg)', color: 'var(--alpha-danger-dark)' }}>
                        {b.error}
                      </div>
                    )}

                    <div className="fx-ai-card-actions">
                      {b.status === 'REVIEW_REQUIRED' && (
                        <button
                          type="button"
                          className="mfx-btn mfx-btn-primary fx-ai-card-primary-btn"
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
                          className="mfx-btn mfx-btn-outline-primary fx-ai-card-primary-btn"
                          onClick={() => handleRetryBatch(b)}
                        >
                          Retry
                        </button>
                      )}
                      <div className="fx-ai-card-secondary-btns">
                        <button
                          type="button"
                          className="mfx-btn mfx-btn-outline"
                          title="Rescan"
                          onClick={() => handleRescanBatch(b)}
                        >
                          <FxIcon.Refresh size={13} />
                          <span>Rescan</span>
                        </button>
                        <button
                          type="button"
                          className="mfx-btn mfx-btn-outline"
                          onClick={() => handleDismissBatch(b)}
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          className="mfx-btn mfx-btn-danger-outline"
                          onClick={() => handleDeleteBatch(b)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="fx-table-wrap" style={{ flex: 1 }}>
              <table className="fx-table fx-table-fill fx-table-sticky-first">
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
                                onClick={() => handleRetryBatch(b)}
                              >
                                Retry
                              </button>
                            )}
                            <button
                              type="button"
                              className="mfx-btn mfx-btn-outline"
                              style={{ height: 28, padding: '0 8px', fontSize: 12 }}
                              title="Rescan"
                              onClick={() => handleRescanBatch(b)}
                            >
                              <FxIcon.Refresh size={13} />
                            </button>
                            <button
                              type="button"
                              className="mfx-btn mfx-btn-outline"
                              style={{ height: 28, padding: '0 8px', fontSize: 12 }}
                              onClick={() => handleDismissBatch(b)}
                            >
                              Dismiss
                            </button>
                            <button
                              type="button"
                              className="mfx-btn mfx-btn-danger-outline"
                              style={{ height: 28, padding: '0 8px', fontSize: 12 }}
                              onClick={() => handleDeleteBatch(b)}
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
          )}
          <div style={{ fontSize: 11.5, color: 'var(--alpha-text-muted)', flexShrink: 0, paddingBottom: isMobile ? 10 : 0 }}>
            {isMobile
              ? 'Auto-refreshes every 5s. Manage source folders in Settings.'
              : 'Queued means waiting for the worker; Scanning means Gemini is processing; Failed rows show a reason and can be retried. This table refreshes every 5 seconds.'}
          </div>
        </div>
      )}

      {/* STAGE 2: RECONCILIATION RESULTS TABLE / MOBILE CARDS */}
      {stage === 'results' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, gap: 8 }}>
          {/* Bulk selection toolbar: compact single-row + contextual bulk bar on mobile */}
          {isMobile ? (
            <>
              <div className="fx-ai-mobile-results-controls">
                <label className="mfx-checkbox" style={{ fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={showAccepted}
                    onChange={(e) => setShowAccepted(e.target.checked)}
                  />
                  <span>Show accepted</span>
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {selectedKeys.size > 0 && (
                    <span className="fx-mobile-card-badge primary">{selectedKeys.size} selected</span>
                  )}
                  <button
                    type="button"
                    className="mfx-btn mfx-btn-outline"
                    style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                    onClick={() =>
                      selectedKeys.size > 0
                        ? setSelectedKeys(new Set())
                        : setSelectedKeys(new Set(visibleRows.map((r) => r.rowKey)))
                    }
                  >
                    {selectedKeys.size > 0 ? 'Clear' : 'Select all'}
                  </button>
                </div>
              </div>

              {selectedKeys.size > 0 && (
                <div className="fx-ai-mobile-bulk-bar">
                  <button
                    type="button"
                    className="mfx-btn mfx-btn-outline"
                    style={{ flex: 1, height: 34, fontSize: 12.5 }}
                    onClick={() => setBulkPanelOpen((v) => !v)}
                  >
                    {bulkPanelOpen ? 'Hide bulk edit' : 'Edit selected'}
                  </button>
                  <button
                    type="button"
                    className="mfx-btn mfx-btn-primary"
                    style={{ flex: 1, height: 34, fontSize: 12.5 }}
                    onClick={() => {
                      setRows((prev) =>
                        prev.map((r) =>
                          selectedKeys.has(r.rowKey) && r.status !== 'SAVED' ? { ...r, status: 'ACCEPTED' } : r
                        )
                      );
                      setSelectedKeys(new Set());
                    }}
                  >
                    Accept selected ({selectedKeys.size})
                  </button>
                </div>
              )}
            </>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12.5, color: 'var(--alpha-text)' }}>{selectedKeys.size} selected</span>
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
          )}

          {bulkPanelOpen && (
            <div className="fx-ai-bulk-panel">
              <select
                value={bulkField}
                onChange={(e) => {
                  setBulkField(e.target.value as typeof bulkField);
                  setBulkValue('');
                }}
                style={{ height: 36, borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 8px', background: 'var(--alpha-input-bg)', color: 'var(--alpha-text-dark)' }}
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
                    style={{ height: 36, borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 8px', background: 'var(--alpha-input-bg)', color: 'var(--alpha-text-dark)' }}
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
                      style={{ height: 36, borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 8px', background: 'var(--alpha-input-bg)', color: 'var(--alpha-text-dark)' }}
                    />
                  )}
                </>
              ) : (
                <input
                  type={bulkField === 'NOTES' ? 'text' : 'date'}
                  value={bulkValue}
                  onChange={(e) => setBulkValue(e.target.value)}
                  style={{ height: 36, borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 8px', background: 'var(--alpha-input-bg)', color: 'var(--alpha-text-dark)' }}
                />
              )}

              <button type="button" className="mfx-btn mfx-btn-primary" style={{ height: 36 }} onClick={handleApplyBulkEdit}>
                Apply to selected
              </button>
            </div>
          )}

          {isCompact ? (
            <div className="fx-mobile-cards" style={{ padding: '2px 0 8px' }}>
              {visibleRows.length === 0 ? (
                <div className="fx-table-empty">
                  {rows.length > 0 && !showAccepted
                    ? 'All documents are accepted. Tap "Show accepted" to review them.'
                    : 'No documents to display.'}
                </div>
              ) : (
                visibleRows.map((r) => {
                  const fc = r.scanned.fieldConfidences;
                  const low = (val?: number) => (val ?? 1) <= REVIEW_CONFIDENCE;
                  const checked = selectedKeys.has(r.rowKey);
                  return (
                    <div
                      key={r.rowKey}
                      className="fx-mobile-card fx-ai-result-card"
                      style={{ background: rowBgColor(r.status) }}
                    >
                      <div className="fx-mobile-card-head">
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, minWidth: 0 }}>
                          <label className="mfx-checkbox" style={{ paddingTop: 2 }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => toggleRowSelected(r.rowKey, e.target.checked)}
                            />
                          </label>
                          <div style={{ minWidth: 0 }}>
                            <div className={`fx-mobile-card-title${low(fc.supplier) ? ' fx-ai-low-conf' : ''}`}>
                              {r.scanned.supplierName || 'Unknown supplier'}
                            </div>
                            <div className="fx-mobile-card-subtitle">
                              <span className={low(fc.reference) ? 'fx-ai-low-conf' : undefined}>
                                #{r.matchedReference || r.scanned.invoiceNo || '—'}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className={`fx-mobile-card-amount${low(fc.amount) ? ' fx-ai-low-conf' : ''}`}>
                          {fmtCents(r.scanned.amountCents)}
                        </div>
                      </div>

                      <div className="fx-ai-result-meta">
                        <span className={`fx-mobile-card-badge ${rowStatusBadgeTone(r.status)}`}>
                          {formatRowStatus(r.status)}
                        </span>
                        <span className={`fx-mobile-card-badge${low(fc.type) ? ' fx-ai-low-conf' : ''}`}>
                          {r.scanned.documentType === 'CREDIT' ? 'Credit' : 'Invoice'}
                        </span>
                        <span className={`fx-ai-result-date${low(fc.date) ? ' fx-ai-low-conf' : ''}`}>
                          {formatDateAU(r.scanned.invoiceDate)}
                        </span>
                      </div>

                      <div className="fx-ai-reconcile-strip">
                        <div className="fx-ai-reconcile-item">
                          <span className="fx-ai-reconcile-label">
                            {activeKind === 'STATEMENT' ? 'Entered' : 'Expected'}
                          </span>
                          <span className="fx-ai-reconcile-val">{fmtCents(r.expectedAmountCents)}</span>
                        </div>
                        <div className="fx-ai-reconcile-item" style={{ alignItems: 'flex-end', textAlign: 'right' }}>
                          <span className="fx-ai-reconcile-label">Variance</span>
                          <span className={variancePillClass(r.varianceCents)}>
                            {fmtSignedCents(r.varianceCents)}
                          </span>
                        </div>
                      </div>

                      {r.sourceFile && (
                        <div className="fx-ai-source-file" title={r.sourceFile}>
                          PDF: {r.sourceFile}
                        </div>
                      )}

                      <div className="fx-ai-result-actions">
                        <button
                          type="button"
                          className="mfx-btn mfx-btn-primary"
                          style={{ flex: 1, height: 34, fontSize: 12.5 }}
                          onClick={() => openRowReview(r)}
                        >
                          {r.status === 'SAVED' ? 'Saved' : 'Review'}
                        </button>
                        <button
                          type="button"
                          className="mfx-btn mfx-btn-outline"
                          style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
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
                          style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
                          onClick={async () => {
                            await documentAiApi.deleteDocument(r.documentId, store.storeID);
                            setRows((prev) => prev.filter((x) => x.documentId !== r.documentId));
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="fx-table-wrap" style={{ flex: 1 }}>
              <table className="fx-table fx-table-fill fx-table-sticky-first">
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
                            onChange={(e) => toggleRowSelected(r.rowKey, e.target.checked)}
                          />
                        </td>
                        <td style={{ fontWeight: 600, fontSize: 11 }}>{r.status}</td>
                        <td className="left" style={{ background: low(fc.supplier) ? 'var(--ai-low-conf-bg)' : undefined, color: low(fc.supplier) ? 'var(--ai-low-conf-text)' : undefined }}>
                          {r.scanned.supplierName}
                        </td>
                        <td style={{ background: low(fc.reference) ? 'var(--ai-low-conf-bg)' : undefined, color: low(fc.reference) ? 'var(--ai-low-conf-text)' : undefined }}>
                          {r.matchedReference || r.scanned.invoiceNo}
                        </td>
                        <td style={{ background: low(fc.type) ? 'var(--ai-low-conf-bg)' : undefined, color: low(fc.type) ? 'var(--ai-low-conf-text)' : undefined }}>
                          {r.scanned.documentType}
                        </td>
                        <td style={{ background: low(fc.date) ? 'var(--ai-low-conf-bg)' : undefined, color: low(fc.date) ? 'var(--ai-low-conf-text)' : undefined }}>
                          {formatDateAU(r.scanned.invoiceDate)}
                        </td>
                        <td style={{ background: low(fc.amount) ? 'var(--ai-low-conf-bg)' : undefined, color: low(fc.amount) ? 'var(--ai-low-conf-text)' : undefined }}>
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
          )}

          {isMobile && (
            <div className="fx-ai-mobile-footer">
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                style={{ width: '100%', height: 42 }}
                disabled={!allAccepted || committing}
                onClick={handleCommitAccepted}
              >
                {commitButtonLabel} ({acceptedCount}/{rows.length})
              </button>
            </div>
          )}
        </div>
      )}

      {/* STAGE 3: SPLIT PDF EVIDENCE & FORM REVIEW */}
      {stage === 'review' && activeRow && (
        <>
          <div className={`fx-ai-review-split${isMobile ? ' fx-ai-mobile-scroll' : ''}`}>
            <div className={`fx-ai-pdf-pane${isMobile && pdfExpanded ? ' expanded' : ''}`}>
              <PdfEvidenceViewer
                pdfBuffer={pdfBuffer}
                loading={pdfLoading}
                evidence={pdfMode === 'source' ? activeRow.evidence : undefined}
                topRightToggle={
                  <>
                    {activeKind === 'STATEMENT' && activeRow.matchedStatementInvoice?.documentId && (
                      <button
                        type="button"
                        className="mfx-btn mfx-btn-outline-primary"
                        style={{ height: isMobile ? 28 : 30, fontSize: 11.5, padding: '0 8px' }}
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
                            ? 'Credit PDF'
                            : 'Invoice PDF'
                          : 'Statement PDF'}
                      </button>
                    )}
                    {isMobile && (
                      <button
                        type="button"
                        className="mfx-btn mfx-btn-outline"
                        style={{ height: 28, fontSize: 11.5, padding: '0 8px' }}
                        onClick={() => setPdfExpanded((v) => !v)}
                      >
                        {pdfExpanded ? 'Compact' : 'Expand'}
                      </button>
                    )}
                  </>
                }
              />
            </div>

            <div className="fx-ai-details-pane">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--alpha-text-dark)' }}>Document details</span>
                {!isMobile && (
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--alpha-primary-text)' }}>{activeRow.status}</span>
                )}
              </div>

              <div className="mfx-field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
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

              <div className={isMobile ? 'fx-ai-form-grid-2' : undefined} style={isMobile ? undefined : { display: 'contents' }}>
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

                {isMobile && (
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
                )}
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

              <div className={isMobile ? 'fx-ai-form-grid-2' : 'fx-drawer-grid-2'}>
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
                      <span style={{ fontSize: 11, color: 'var(--alpha-warning-text)' }}>Estimated (+30 days)</span>
                    )}
                  </div>
                )}
              </div>

              {!isMobile && (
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
              )}

              <div className="fx-ai-reconcile-strip">
                <div className="fx-ai-reconcile-item">
                  <span className="fx-ai-reconcile-label">
                    {activeKind === 'STATEMENT' ? 'Entered' : 'Expected'}
                  </span>
                  <span className="fx-ai-reconcile-val">{fmtCents(activeRow.expectedAmountCents)}</span>
                </div>
                <div className="fx-ai-reconcile-item" style={{ alignItems: 'flex-end', textAlign: 'right' }}>
                  <span className="fx-ai-reconcile-label">Variance</span>
                  <span className={variancePillClass(activeRow.varianceCents)}>
                    {fmtSignedCents(activeRow.varianceCents)}
                  </span>
                </div>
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

              {!isMobile && (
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
              )}
            </div>
          </div>

          {isMobile && (
            <div className="fx-ai-mobile-footer fx-ai-mobile-footer-split">
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={{ flex: 1, height: 42 }}
                onClick={() => setStage('results')}
              >
                Back to list
              </button>
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                style={{ flex: 1.4, height: 42 }}
                onClick={handleAcceptActiveRow}
              >
                Accept
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
