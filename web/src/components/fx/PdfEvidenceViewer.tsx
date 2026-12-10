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

const MAX_CANVAS_WIDTH = 3200;
const MAX_CANVAS_HEIGHT = 4400;
const MAX_CANVAS_AREA = 12_000_000;

interface PdfEvidenceViewerProps {
  pdfBuffer: ArrayBuffer | null;
  loading?: boolean;
  evidence?: Partial<Record<PdfEvidenceField, PdfEvidenceLocation>>;
  topRightToggle?: React.ReactNode;
}

/**
 * Browser-native PDF.js counterpart of PdfPreviewService + AiInvoiceScanController
 * PDF evidence canvas with HiDPI crisp rendering, intrinsic PDF /Rotate handling,
 * zoom (0.5-2.5), 90° clockwise rotation, page stepping, and dashed evidence boxes.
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
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const renderQueueRef = useRef<Promise<void>>(Promise.resolve());
  const evidenceRef = useRef(evidence);
  evidenceRef.current = evidence;

  const [loadedPdf, setLoadedPdf] = useState<{ buffer: ArrayBuffer; doc: pdfjsLib.PDFDocumentProxy } | null>(null);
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
    const measure = () => {
      const next = Math.round(el.clientWidth);
      setContainerWidth((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setError(null);
    setLoadedPdf(null);
    setQuarterTurns(0);
    setZoom(1.0);

    if (!pdfBuffer) {
      return;
    }

    const copy = pdfBuffer.slice(0);
    const loadingTask = pdfjsLib.getDocument({ data: copy });
    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          doc.destroy().catch(() => {});
          return;
        }
        loadedDoc = doc;
        setLoadedPdf({ buffer: pdfBuffer, doc });
        setNumPages(doc.numPages);
        const ev = evidenceRef.current;
        const targetPage =
          (ev?.REFERENCE?.pageIndex ??
            ev?.AMOUNT?.pageIndex ??
            ev?.SUPPLIER?.pageIndex ??
            0) + 1;
        setPageNum(Math.min(doc.numPages, Math.max(1, targetPage)));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to render PDF');
      });

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      const docToDestroy = loadedDoc;
      renderQueueRef.current = renderQueueRef.current
        .catch(() => {})
        .then(() => {
          if (docToDestroy) {
            return docToDestroy.destroy().catch(() => {});
          }
          return loadingTask.destroy().catch(() => {});
        });
    };
  }, [pdfBuffer]);

  useEffect(() => {
    if (loading || !loadedPdf || loadedPdf.buffer !== pdfBuffer || !canvasRef.current) return;
    const pdfDoc = loadedPdf.doc;
    let cancelled = false;

    // Cancel any currently running PDF.js render immediately so the queue advances quickly
    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // ignore cancel errors
      }
    }

    const runRender = async () => {
      if (cancelled || !canvasRef.current) return;
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled || !canvasRef.current) return;

        // Preserve the PDF page's intrinsic /Rotate metadata (e.g. 180° for upside-down
        // scanner output) and apply the user's clockwise quarter-turns on top of it.
        const intrinsicRotate = Number.isFinite(page.rotate) ? page.rotate : 0;
        const userTurns = ((quarterTurns % 4) + 4) % 4;
        const totalRotation = (((intrinsicRotate + userTurns * 90) % 360) + 360) % 360;

        const naturalViewport = page.getViewport({ scale: 1, rotation: totalRotation });
        const measuredWidth = scrollRef.current?.clientWidth || containerWidth;
        const baseScale =
          isCompact && measuredWidth > 0
            ? Math.min(1.35, Math.max(0.32, (measuredWidth - 16) / naturalViewport.width))
            : 1.35;

        const renderScale = zoom * baseScale;
        const viewport = page.getViewport({ scale: renderScale, rotation: totalRotation });
        const cssWidth = Math.max(1, Math.floor(viewport.width));
        const cssHeight = Math.max(1, Math.floor(viewport.height));

        // Render at full devicePixelRatio with a high-DPI oversampling floor on compact/mobile
        // screens so small invoice numbers stay sharp instead of upscaling a tiny bitmap.
        const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const desiredOversample = isCompact
          ? Math.max(dpr, 2.2 / Math.max(renderScale, 0.35))
          : Math.max(dpr, 1.5);
        const maxByWidth = MAX_CANVAS_WIDTH / cssWidth;
        const maxByHeight = MAX_CANVAS_HEIGHT / cssHeight;
        const maxByArea = Math.sqrt(MAX_CANVAS_AREA / (cssWidth * cssHeight));
        const outputScale = Math.max(1, Math.min(desiredOversample, 4, maxByWidth, maxByHeight, maxByArea));

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.max(1, Math.floor(cssWidth * outputScale));
        canvas.height = Math.max(1, Math.floor(cssHeight * outputScale));
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
        setCanvasSize((prev) =>
          prev.width === cssWidth && prev.height === cssHeight ? prev : { width: cssWidth, height: cssHeight }
        );

        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        const task = page.render({
          canvasContext: ctx,
          viewport,
          transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
        });
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) {
          renderTaskRef.current = null;
        }
      } catch (err) {
        if (
          !cancelled &&
          err &&
          (err as { name?: string }).name !== 'RenderingCancelledException'
        ) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF page');
        }
      }
    };

    // Serialize renders against the shared canvas so PDF.js never collides on concurrent draws
    renderQueueRef.current = renderQueueRef.current.then(runRender, runRender);

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [loadedPdf, pdfBuffer, pageNum, zoom, quarterTurns, isCompact, containerWidth, loading]);

  // Transform top-left PDF points (already in upright/intrinsic-rotated page space)
  // into CSS canvas pixel coordinates for the user's manual quarter-turns.
  const transformBox = (loc: PdfEvidenceLocation) => {
    const rot = ((quarterTurns % 4) + 4) % 4;
    const sx = canvasSize.width / (rot % 2 === 0 ? loc.pageWidth : loc.pageHeight);
    const sy = canvasSize.height / (rot % 2 === 0 ? loc.pageHeight : loc.pageWidth);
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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--glass-surface)', borderRadius: 14, overflow: 'hidden', border: '1px solid var(--glass-border)', boxShadow: 'var(--glass-highlight)' }}>
      {/* Preview Toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: isCompact ? '7px 10px' : '10px 14px',
          background: 'var(--glass-header)',
          borderBottom: '1px solid var(--alpha-border-light)',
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
          background: 'var(--alpha-pdf-backdrop)',
          padding: isCompact ? 8 : 16,
        }}
      >
        {loading ? (
          <div style={{ marginTop: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--alpha-text-dark)' }}>
            <span className="mfx-spinner" /> Loading PDF preview...
          </div>
        ) : error ? (
          <div style={{ marginTop: 48, textAlign: 'center', color: 'var(--alpha-danger-text)', fontSize: 13 }}>{error}</div>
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
          background: 'var(--glass-header)',
          borderTop: '1px solid var(--alpha-border-light)',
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
