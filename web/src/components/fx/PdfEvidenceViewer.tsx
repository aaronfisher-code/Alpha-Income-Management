import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfEvidenceField, PdfEvidenceLocation } from '../../types/domain';
import { useIsCompact } from './useViewport';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const FIELD_COLORS: Record<PdfEvidenceField, string> = {
  SUPPLIER: '#2f80ed',
  REFERENCE: '#e05260',
  DATE: '#8e5bd9',
  AMOUNT: '#2ca46f',
};

interface PdfEvidenceViewerProps {
  pdfBuffer: ArrayBuffer | null;
  loading?: boolean;
  evidence?: Partial<Record<PdfEvidenceField, PdfEvidenceLocation>>;
  topRightToggle?: React.ReactNode;
}

/**
 * Browser-native PDF.js counterpart of PdfPreviewService + AiInvoiceScanController
 * PDF evidence canvas with zoom (0.2-2.0), 90° clockwise rotation, page stepping,
 * and dashed color-coded evidence bounding boxes.
 */
export function PdfEvidenceViewer({
  pdfBuffer,
  loading,
  evidence,
  topRightToggle,
}: PdfEvidenceViewerProps) {
  const isCompact = useIsCompact();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [zoom, setZoom] = useState(1.0);
  const [quarterTurns, setQuarterTurns] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const [canvasSize, setCanvasSize] = useState({ width: 595, height: 842 });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setContainerWidth(Math.round(el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    if (!pdfBuffer) {
      setPdfDoc(null);
      return;
    }
    const copy = pdfBuffer.slice(0);
    pdfjsLib
      .getDocument({ data: copy })
      .promise.then((doc) => {
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        const targetPage =
          (evidence?.REFERENCE?.pageIndex ??
            evidence?.AMOUNT?.pageIndex ??
            evidence?.SUPPLIER?.pageIndex ??
            0) + 1;
        setPageNum(Math.min(doc.numPages, Math.max(1, targetPage)));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to render PDF');
      });
    return () => {
      cancelled = true;
    };
  }, [pdfBuffer]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    pdfDoc
      .getPage(pageNum)
      .then((page) => {
        if (cancelled) return;
        const rotDeg = (quarterTurns % 4) * 90;
        const naturalViewport = page.getViewport({ scale: 1, rotation: rotDeg });
        const baseScale =
          isCompact && containerWidth > 0
            ? Math.min(1.35, Math.max(0.32, (containerWidth - 16) / naturalViewport.width))
            : 1.35;
        const viewport = page.getViewport({ scale: zoom * baseScale, rotation: rotDeg });
        const canvas = canvasRef.current!;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        setCanvasSize({ width: viewport.width, height: viewport.height });
        return page.render({ canvasContext: ctx, viewport }).promise;
      })
      .catch(() => {
        // ignore cancelled render
      });
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNum, zoom, quarterTurns, isCompact, containerWidth]);

  // Transform top-left PDF points into rotated canvas pixel coordinates
  const transformBox = (loc: PdfEvidenceLocation) => {
    const sx = canvasSize.width / (quarterTurns % 2 === 0 ? loc.pageWidth : loc.pageHeight);
    const sy = canvasSize.height / (quarterTurns % 2 === 0 ? loc.pageHeight : loc.pageWidth);
    const rot = ((quarterTurns % 4) + 4) % 4;
    let x = loc.x;
    let y = loc.y;
    let w = loc.width;
    let h = loc.height;
    const W = loc.pageWidth;
    const H = loc.pageHeight;

    if (rot === 1) {
      x = H - loc.y - loc.height;
      y = loc.x;
      w = loc.height;
      h = loc.width;
    } else if (rot === 2) {
      x = W - loc.x - loc.width;
      y = H - loc.y - loc.height;
    } else if (rot === 3) {
      x = loc.y;
      y = W - loc.x - loc.width;
      w = loc.height;
      h = loc.width;
    }
    return { left: x * sx, top: y * sy, width: w * sx, height: h * sy };
  };

  const pageBoxes = evidence
    ? (Object.entries(evidence) as Array<[PdfEvidenceField, PdfEvidenceLocation | undefined]>).filter(
        ([, loc]) => loc && loc.pageIndex === pageNum - 1
      )
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: '#f8f8fb', borderRadius: 8, overflow: 'hidden', border: '1px solid #e2e1e7' }}>
      {/* Preview Toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: isCompact ? '7px 10px' : '10px 14px',
          background: '#ffffff',
          borderBottom: '1px solid #e2e1e7',
          gap: isCompact ? 6 : 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: isCompact ? 8 : 12, flexWrap: 'wrap' }}>
          {(Object.keys(FIELD_COLORS) as PdfEvidenceField[]).map((f) => (
            <span
              key={f}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: isCompact ? 11 : 12,
                color: 'var(--alpha-text-dark)',
              }}
            >
              <span
                style={{
                  width: isCompact ? 8 : 10,
                  height: isCompact ? 8 : 10,
                  borderRadius: 2,
                  background: FIELD_COLORS[f],
                  display: 'inline-block',
                }}
              />
              {f.charAt(0) + f.slice(1).toLowerCase()}
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          {topRightToggle}
          <button
            type="button"
            className="mfx-btn mfx-btn-outline"
            style={{ height: isCompact ? 28 : 30, padding: isCompact ? '0 8px' : '0 10px' }}
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z / 1.2).toFixed(2))))}
          >
            &minus;
          </button>
          <span style={{ fontSize: 11.5, minWidth: 38, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="mfx-btn mfx-btn-outline"
            style={{ height: isCompact ? 28 : 30, padding: isCompact ? '0 8px' : '0 10px' }}
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z * 1.2).toFixed(2))))}
          >
            +
          </button>
          <button
            type="button"
            className="mfx-btn mfx-btn-outline"
            style={{ height: isCompact ? 28 : 30, padding: isCompact ? '0 8px' : '0 10px' }}
            title="Rotate 90°"
            aria-label="Rotate 90 degrees"
            onClick={() => setQuarterTurns((r) => (r + 1) % 4)}
          >
            &#8635;
          </button>
        </div>
      </div>

      {/* Scrollable PDF canvas + evidence overlays (margin: 0 auto prevents left clipping on zoom) */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflow: 'auto',
          WebkitOverflowScrolling: 'touch',
          background: '#d9d9de',
          padding: isCompact ? 8 : 16,
        }}
      >
        {loading ? (
          <div style={{ marginTop: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--alpha-text-dark)' }}>
            <span className="mfx-spinner" /> Loading PDF preview...
          </div>
        ) : error ? (
          <div style={{ marginTop: 48, textAlign: 'center', color: '#a61b29', fontSize: 13 }}>{error}</div>
        ) : !pdfBuffer ? (
          <div style={{ marginTop: 48, textAlign: 'center', color: 'var(--alpha-text)', fontSize: 13 }}>No linked PDF available for this document.</div>
        ) : (
          <div
            style={{
              position: 'relative',
              width: 'fit-content',
              margin: '0 auto',
              boxShadow: '0 4px 16px rgba(0,0,0,0.22)',
              background: '#ffffff',
            }}
          >
            <canvas ref={canvasRef} style={{ display: 'block' }} />
            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
              {pageBoxes.map(([field, loc]) => {
                if (!loc) return null;
                const box = transformBox(loc);
                const color = FIELD_COLORS[field];
                return (
                  <div
                    key={field}
                    style={{
                      position: 'absolute',
                      left: box.left,
                      top: box.top,
                      width: box.width,
                      height: box.height,
                      background: `${color}14`,
                      border: `${field === 'REFERENCE' ? 2 : 1.5}px dashed ${color}`,
                      borderRadius: 2,
                    }}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Page Footer */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          padding: isCompact ? '6px 10px' : '8px 14px',
          background: '#ffffff',
          borderTop: '1px solid #e2e1e7',
        }}
      >
        <button
          type="button"
          className="mfx-btn mfx-btn-outline"
          style={{ height: isCompact ? 28 : 30, padding: '0 10px', fontSize: isCompact ? 12 : 13 }}
          disabled={pageNum <= 1}
          onClick={() => setPageNum((p) => Math.max(1, p - 1))}
        >
          Previous
        </button>
        <span style={{ fontSize: 12, color: 'var(--alpha-text-dark)', fontVariantNumeric: 'tabular-nums' }}>
          Page {pageNum} of {numPages}
        </span>
        <button
          type="button"
          className="mfx-btn mfx-btn-outline"
          style={{ height: isCompact ? 28 : 30, padding: '0 10px', fontSize: isCompact ? 12 : 13 }}
          disabled={pageNum >= numPages}
          onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
        >
          Next
        </button>
      </div>
    </div>
  );
}
