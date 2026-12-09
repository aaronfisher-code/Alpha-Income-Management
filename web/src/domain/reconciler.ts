import type {
  Invoice,
  InvoiceReconciliationRow,
  InvoiceSupplier,
  ScannedInvoice,
  StatementComparison,
  StatementInvoice,
} from '../types/domain';

export const DEFAULT_TOLERANCE_CENTS = 20;
export const REVIEW_CONFIDENCE = 0.90;
const CONFIDENT_MATCH = 0.90;
const MINIMUM_LEAD = 0.05;
const COMPANY_SUFFIXES = new Set(['PTY', 'LTD', 'LIMITED', 'AUSTRALIA', 'THE']);

export function normalizeReference(value: string | null | undefined): string {
  return (value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function normalizeSupplier(value: string | null | undefined): string {
  if (!value) return '';
  const stripped = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  if (!stripped) return '';
  return stripped
    .split(/\s+/)
    .filter((tok) => tok && !COMPANY_SUFFIXES.has(tok))
    .join(' ');
}

export function normalizedSupplierName(value: string | null | undefined): string {
  return normalizeSupplier(value).replace(/\bD\s*C\s*O\b/g, 'DIRECT CHEMIST OUTLET');
}

export function extractNumericReference(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = value.trim().match(/^[^0-9]*([0-9]+)[^0-9]*$/);
  return m ? m[1] : null;
}

export function areAlternativeReferences(left: string, right: string): boolean {
  const nl = normalizeReference(left);
  const nr = normalizeReference(right);
  if (!nl || !nr) return false;
  if (nl === nr) return true;
  const numL = extractNumericReference(left);
  const numR = extractNumericReference(right);
  if (!numL || !numR || numL !== numR) return false;
  return nl === numL || nr === numR;
}

function jaroWinkler(s1: string, s2: string): number {
  if (s1 === s2) return 1.0;
  if (!s1.length || !s2.length) return 0.0;
  const matchDist = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const s1Matches = new Array(s1.length).fill(false);
  const s2Matches = new Array(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    const start = Math.max(0, i - matchDist);
    const end = Math.min(i + matchDist + 1, s2.length);
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0.0;
  let k = 0;
  let transpositions = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) transpositions++;
    k++;
  }
  const jaro = (matches / s1.length + matches / s2.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, s1.length, s2.length); i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}

function expandShorthand(token: string): string {
  // e.g. CH2 -> CHH, 3M -> MMM
  if (/^[A-Z]+[2-9]$/.test(token)) {
    const ch = token[token.length - 2];
    const count = Number(token[token.length - 1]);
    return token.slice(0, -2) + ch.repeat(count);
  }
  if (/^[2-9][A-Z]+$/.test(token)) {
    const count = Number(token[0]);
    const ch = token[1];
    return ch.repeat(count) + token.slice(2);
  }
  return token;
}

const CH2_ALIASES = new Set([
  'CH2',
  'CLIFFORD HALLAM HEALTHCARE',
  'CLIFFORD HALLOM HEALTHCARE',
  'PARAGONCARE',
  'PARAGON CARE',
]);

export function scoreSupplierMatch(ocrRaw: string, configuredRaw: string): number {
  const a = normalizedSupplierName(ocrRaw);
  const b = normalizedSupplierName(configuredRaw);
  if (!a || !b) return 0;
  if (a === b) return 1.0;

  // DCO branch rule
  const aDco = a.includes('DIRECT CHEMIST OUTLET');
  const bDco = b.includes('DIRECT CHEMIST OUTLET');
  if (aDco || bDco) {
    if (!(aDco && bDco)) return 0.0;
    const branchA = a.replace(/DIRECT CHEMIST OUTLET/g, '').replace(/\bPHARMACY\b/g, '').trim();
    const branchB = b.replace(/DIRECT CHEMIST OUTLET/g, '').replace(/\bPHARMACY\b/g, '').trim();
    return branchA && branchA === branchB ? 1.0 : 0.0;
  }

  // CH2 / Clifford Hallam / ParagonCare rule
  if (CH2_ALIASES.has(a) && CH2_ALIASES.has(b)) return 0.97;

  // Acronym / shorthand expansion
  const aTokens = a.split(' ');
  const bTokens = b.split(' ');
  const initialsA = aTokens.map((t) => t[0]).join('');
  const initialsB = bTokens.map((t) => t[0]).join('');
  if (aTokens.length === 1 && expandShorthand(aTokens[0]) === initialsB && initialsB.length >= 2) return 0.97;
  if (bTokens.length === 1 && expandShorthand(bTokens[0]) === initialsA && initialsA.length >= 2) return 0.97;

  // Fuzzy score: Jaro-Winkler vs token containment / Dice
  const compactA = a.replace(/\s+/g, '');
  const compactB = b.replace(/\s+/g, '');
  const jw = jaroWinkler(compactA, compactB);

  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  let overlap = 0;
  for (const t of setA) if (setB.has(t)) overlap++;
  const lenBalance = Math.min(compactA.length, compactB.length) / Math.max(compactA.length, compactB.length);
  const containment = overlap / Math.min(setA.size, setB.size);
  const dice = (2 * overlap) / (setA.size + setB.size);
  const tokenScore = containment === 1.0 ? 0.90 + 0.08 * lenBalance : 0.75 * dice + 0.15 * lenBalance;

  return Math.max(jw, tokenScore);
}

export function sameSupplier(a: string, b: string): boolean {
  return scoreSupplierMatch(a, b) >= CONFIDENT_MATCH;
}

export function correlateSupplier(
  row: ScannedInvoice,
  suppliers: InvoiceSupplier[]
): ScannedInvoice {
  if (!row.supplierName || suppliers.length === 0) return row;
  const scored = suppliers
    .map((s) => ({ supplier: s, score: scoreSupplierMatch(row.supplierName, s.supplierName) }))
    .sort((x, y) => y.score - x.score);

  const best = scored[0];
  const runnerUp = scored[1]?.score ?? 0;
  const exactUnique = best.score === 1.0 && runnerUp < 1.0;
  const confident = best.score >= CONFIDENT_MATCH && (exactUnique || best.score - runnerUp >= MINIMUM_LEAD);

  if (confident) {
    return {
      ...row,
      supplierName: best.supplier.supplierName,
      fieldConfidences: {
        ...row.fieldConfidences,
        supplier: Math.min(row.fieldConfidences.supplier ?? 1, best.score),
      },
    };
  }
  return {
    ...row,
    fieldConfidences: {
      ...row.fieldConfidences,
      supplier: Math.min(row.fieldConfidences.supplier ?? 0.5, 0.89),
    },
  };
}

export function reconcileInvoiceRow(
  base: Omit<InvoiceReconciliationRow, 'expectedAmountCents' | 'varianceCents' | 'matchedReference' | 'matchedInvoice' | 'status'>,
  importedCandidates: Invoice[],
  toleranceCents = DEFAULT_TOLERANCE_CENTS,
  forceNeedsReview = false
): InvoiceReconciliationRow {
  const { scanned } = base;
  const isCredit = scanned.documentType === 'CREDIT';
  const ref = normalizeReference(scanned.invoiceNo);

  if (!ref) {
    return {
      ...base,
      expectedAmountCents: null,
      varianceCents: null,
      matchedReference: null,
      matchedInvoice: null,
      status: 'NEEDS_REVIEW',
    };
  }

  let matches: Invoice[];
  if (isCredit) {
    const sup = normalizeSupplier(scanned.supplierName);
    matches = importedCandidates.filter(
      (c) =>
        (c.reconciliationType === 'CREDIT' || c.creditExists) &&
        normalizeReference(c.invoiceNo) === ref &&
        (!sup || normalizeSupplier(c.supplierName) === sup)
    );
  } else {
    const exact = importedCandidates.filter(
      (c) =>
        c.reconciliationType !== 'CREDIT' &&
        normalizeReference(c.invoiceNo) === ref &&
        (!scanned.supplierName || !c.supplierName || sameSupplier(scanned.supplierName, c.supplierName))
    );
    matches =
      exact.length > 0
        ? exact
        : importedCandidates.filter(
            (c) =>
              c.reconciliationType !== 'CREDIT' &&
              areAlternativeReferences(scanned.invoiceNo, c.invoiceNo) &&
              (!scanned.supplierName || !c.supplierName || sameSupplier(scanned.supplierName, c.supplierName))
          );
  }

  if (matches.length === 0) {
    return {
      ...base,
      expectedAmountCents: null,
      varianceCents: null,
      matchedReference: null,
      matchedInvoice: null,
      status: 'NOT_IN_Z_OFFICE',
    };
  }
  if (matches.length > 1) {
    return {
      ...base,
      expectedAmountCents: null,
      varianceCents: null,
      matchedReference: null,
      matchedInvoice: null,
      status: 'AMBIGUOUS',
    };
  }

  const matched = matches[0];
  const expectedCents = Math.round(Number(matched.importedInvoiceAmount || 0) * 100);
  const scannedSigned = isCredit ? -Math.abs(scanned.amountCents) : scanned.amountCents;
  const expectedSigned = isCredit ? -Math.abs(expectedCents) : expectedCents;
  const varianceCents = scannedSigned - expectedSigned;

  const fc = scanned.fieldConfidences;
  const confidentIdentity =
    Boolean(scanned.supplierName) &&
    Boolean(scanned.invoiceNo) &&
    Boolean(scanned.invoiceDate) &&
    (fc.supplier ?? 0) >= REVIEW_CONFIDENCE &&
    (fc.reference ?? 0) >= REVIEW_CONFIDENCE &&
    (fc.date ?? 0) >= REVIEW_CONFIDENCE &&
    (fc.type ?? 0) >= REVIEW_CONFIDENCE;

  let status: InvoiceReconciliationRow['status'];
  if (forceNeedsReview || matched.reconciliationStale) {
    status = 'NEEDS_REVIEW';
  } else if (scannedSigned === 0 && (fc.amount ?? 0) < REVIEW_CONFIDENCE) {
    status = !confidentIdentity ? 'NEEDS_REVIEW' : expectedSigned === 0 ? 'MATCHED' : 'AMOUNT_MISMATCH';
  } else if (!confidentIdentity || (fc.amount ?? 0) < REVIEW_CONFIDENCE) {
    status = 'NEEDS_REVIEW';
  } else if (varianceCents === 0) {
    status = 'MATCHED';
  } else if (Math.abs(varianceCents) <= toleranceCents) {
    status = 'WITHIN_TOLERANCE';
  } else {
    status = 'AMOUNT_MISMATCH';
  }

  return {
    ...base,
    expectedAmountCents: expectedSigned,
    varianceCents,
    matchedReference: matched.invoiceNo,
    matchedInvoice: matched,
    status,
  };
}

export function reconcileStatementRows(
  rows: Array<Omit<InvoiceReconciliationRow, 'expectedAmountCents' | 'varianceCents' | 'matchedReference' | 'matchedInvoice' | 'status'>>,
  comparison: StatementComparison,
  selections: Map<number, StatementInvoice> = new Map(),
  toleranceCents = DEFAULT_TOLERANCE_CENTS
): InvoiceReconciliationRow[] {
  const entryKey = (s: ScannedInvoice) =>
    `${normalizeSupplier(s.supplierName)}:${s.documentType}:${normalizeReference(s.invoiceNo)}`;

  const usageCount = new Map<string, number>();

  const preliminary = rows.map((base) => {
    const selected = selections.get(base.rowIndex);
    let candidates: StatementInvoice[];
    if (selected) {
      candidates = [selected];
    } else {
      candidates = comparison.enteredInvoices.filter((entry) => {
        if (entry.values.documentType !== base.scanned.documentType) return false;
        const refOk =
          base.scanned.documentType === 'CREDIT'
            ? normalizeReference(entry.values.invoiceNo) === normalizeReference(base.scanned.invoiceNo)
            : areAlternativeReferences(entry.values.invoiceNo, base.scanned.invoiceNo);
        if (!refOk) return false;
        return !base.scanned.supplierName || sameSupplier(base.scanned.supplierName, entry.values.supplierName);
      });
    }
    if (candidates.length === 1) {
      const k = entryKey(candidates[0].values);
      usageCount.set(k, (usageCount.get(k) || 0) + 1);
    }
    return { base, candidates };
  });

  return preliminary.map(({ base, candidates }) => {
    if (comparison.pendingDocuments > 0) {
      return {
        ...base,
        expectedAmountCents: null,
        varianceCents: null,
        matchedReference: null,
        matchedStatementInvoice: null,
        ambiguousCandidates: candidates,
        status: 'WAITING_FOR_INVOICES',
      };
    }

    if (candidates.length === 0) {
      return {
        ...base,
        expectedAmountCents: null,
        varianceCents: null,
        matchedReference: null,
        matchedStatementInvoice: null,
        status: 'MISSING_SCANNED_INVOICE',
      };
    }

    if (candidates.length > 1) {
      return {
        ...base,
        expectedAmountCents: null,
        varianceCents: null,
        matchedReference: null,
        matchedStatementInvoice: null,
        ambiguousCandidates: candidates,
        status: 'AMBIGUOUS',
      };
    }

    const chosen = candidates[0];
    if ((usageCount.get(entryKey(chosen.values)) || 0) > 1 && !selections.has(base.rowIndex)) {
      return {
        ...base,
        expectedAmountCents: null,
        varianceCents: null,
        matchedReference: null,
        matchedStatementInvoice: null,
        ambiguousCandidates: candidates,
        status: 'AMBIGUOUS',
      };
    }

    // StatementReconciler variance = entered - statement
    const enteredCents = chosen.values.amountCents;
    const stmtCents = base.scanned.amountCents;
    const varianceCents = enteredCents - stmtCents;
    const fc = base.scanned.fieldConfidences;
    const allConfident =
      (fc.supplier ?? 0) >= REVIEW_CONFIDENCE &&
      (fc.reference ?? 0) >= REVIEW_CONFIDENCE &&
      (fc.date ?? 0) >= REVIEW_CONFIDENCE &&
      (fc.type ?? 0) >= REVIEW_CONFIDENCE &&
      (fc.amount ?? 0) >= REVIEW_CONFIDENCE;

    let status: InvoiceReconciliationRow['status'];
    if (!allConfident) {
      status = 'NEEDS_REVIEW';
    } else if (varianceCents === 0) {
      status = 'MATCHED';
    } else if (Math.abs(varianceCents) <= toleranceCents) {
      status = 'WITHIN_TOLERANCE';
    } else {
      status = 'AMOUNT_MISMATCH';
    }

    return {
      ...base,
      expectedAmountCents: enteredCents,
      varianceCents,
      matchedReference: chosen.values.invoiceNo,
      matchedStatementInvoice: chosen,
      ambiguousCandidates: [chosen],
      status,
    };
  });
}

export type ScanIntervalUnit = 'MINUTES' | 'HOURS' | 'DAYS';

export function intervalToMinutes(value: number, unit: ScanIntervalUnit): number {
  const factor = unit === 'DAYS' ? 1440 : unit === 'HOURS' ? 60 : 1;
  return Math.round(value * factor);
}

export function minutesToBestInterval(minutes: number): { value: number; unit: ScanIntervalUnit } {
  if (minutes >= 1440 && minutes % 1440 === 0) return { value: minutes / 1440, unit: 'DAYS' };
  if (minutes >= 60 && minutes % 60 === 0) return { value: minutes / 60, unit: 'HOURS' };
  return { value: minutes, unit: 'MINUTES' };
}

export function validateScanInterval(value: number, unit: ScanIntervalUnit): string | null {
  if (!Number.isInteger(value) || value < 1) {
    return 'Interval must be a positive whole number.';
  }
  const mins = intervalToMinutes(value, unit);
  if (mins < 5) return 'Interval must be at least 5 minutes.';
  if (mins > 365 * 1440) return 'Interval cannot exceed 365 days.';
  return null;
}
