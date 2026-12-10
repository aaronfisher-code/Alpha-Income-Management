import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { buildSmoothAreaPaths } from '../../domain/bezierSpline';
import { formatCurrency } from '../../domain/tillBalance';
import type { TargetPeriod, TargetPoint, TargetSeriesResult } from '../../domain/targets';
import { FxIcon } from './Icons';

interface GraphTileProps {
  series: TargetSeriesResult;
  period: TargetPeriod;
}

const WEEKDAY_LABELS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const MONTH_LABELS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const NICE_STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

function computeNiceMaxY(maxVal: number, tickCount: number): number {
  if (maxVal <= 0) return 10;
  const rawStep = (maxVal * 1.1) / tickCount;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceNorm = NICE_STEPS.find((s) => norm <= s) ?? 10;
  return niceNorm * mag * tickCount;
}

function formatYTick(val: number, format: 'integer' | 'currency'): string {
  if (format === 'currency') {
    if (val >= 1000) {
      const k = val / 1000;
      return `$${Number.isInteger(k) ? k : k.toFixed(1)}k`;
    }
    return `$${Number.isInteger(val) ? val : val.toFixed(1)}`;
  }
  if (val >= 10000) {
    const k = val / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return Math.round(val).toLocaleString('en-US');
}

function splitDefinedSegments(
  points: TargetPoint[],
  pick: (p: TargetPoint) => number | null,
  xScale: (idx: number) => number,
  yScale: (val: number) => number
): Array<Array<{ x: number; y: number }>> {
  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < points.length; i++) {
    const val = pick(points[i]);
    if (val !== null && Number.isFinite(val)) {
      current.push({ x: xScale(i), y: yScale(val) });
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

export function GraphTile({ series, period }: GraphTileProps) {
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const plotWrapRef = useRef<HTMLDivElement>(null);
  const [chartSize, setChartSize] = useState({ w: 490, h: 225 });
  const gradId = useId().replace(/:/g, '');
  const clipId = `${gradId}-clip`;

  const effectiveViewMode = series.hideExactValues ? 'chart' : viewMode;
  const points = series.points;

  useEffect(() => {
    setHoveredIdx(null);
  }, [series.metric, period, points.length]);

  useEffect(() => {
    const el = plotWrapRef.current;
    if (!el || effectiveViewMode !== 'chart') return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(240, Math.floor(rect.width));
      const h = Math.max(120, Math.floor(rect.height));
      setChartSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [effectiveViewMode]);

  const fmtVal = (v: number | null) => {
    if (v === null || !Number.isFinite(v)) return '—';
    return series.format === 'currency'
      ? formatCurrency(v)
      : Math.round(v).toLocaleString('en-US');
  };

  const W = chartSize.w;
  const H = chartSize.h;
  const padL = series.hideExactValues ? 36 : 56;
  const padR = 16;
  const padT = 12;
  const padB = 28;
  const plotW = Math.max(80, W - padL - padR);
  const plotH = Math.max(80, H - padT - padB);

  const tickCount = 5;
  const maxY = useMemo(() => {
    let m = 0;
    for (const d of points) {
      if (d.actual !== null) m = Math.max(m, d.actual);
      if (d.target1 !== null) m = Math.max(m, d.target1);
      if (d.target2 !== null) m = Math.max(m, d.target2);
    }
    return computeNiceMaxY(m, tickCount);
  }, [points]);

  const yTicks = useMemo(
    () => Array.from({ length: tickCount + 1 }, (_, i) => (maxY / tickCount) * i),
    [maxY]
  );

  const xScale = (idx: number) => {
    if (points.length <= 1) return padL;
    return padL + (idx / (points.length - 1)) * plotW;
  };
  const yScale = (val: number) => padT + plotH - (Math.max(0, val) / maxY) * plotH;

  const actualSegments = useMemo(
    () => splitDefinedSegments(points, (d) => d.actual, xScale, yScale),
    [points, plotW, plotH, maxY, padL]
  );
  const target1Segments = useMemo(
    () => splitDefinedSegments(points, (d) => d.target1, xScale, yScale),
    [points, plotW, plotH, maxY, padL]
  );
  const target2Segments = useMemo(
    () => splitDefinedSegments(points, (d) => d.target2, xScale, yScale),
    [points, plotW, plotH, maxY, padL]
  );

  const xAxisTicks = useMemo(() => {
    if (period === 'WTD') {
      return WEEKDAY_LABELS.map((label, i) => ({
        x: padL + (i / 6) * plotW,
        label,
      }));
    }
    if (period === 'YTD') {
      return MONTH_LABELS.map((label, i) => ({
        x: padL + (i / 11) * plotW,
        label,
      }));
    }
    const count = Math.max(points.length, 1);
    const step = Math.max(1, Math.ceil(count / 8));
    const ticks: Array<{ x: number; label: string }> = [];
    for (let i = 0; i < count; i += step) {
      ticks.push({ x: xScale(i), label: String(i + 1) });
    }
    return ticks;
  }, [period, points.length, plotW, padL]);

  const sortedRows = useMemo(() => {
    const copy = [...points];
    copy.sort((a, b) =>
      sortDir === 'asc' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)
    );
    return copy;
  }, [points, sortDir]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    const rawIdx =
      points.length === 1
        ? 0
        : Math.round(((svgX - padL) / plotW) * (points.length - 1));
    const clamped = Math.max(0, Math.min(points.length - 1, rawIdx));
    setHoveredIdx((prev) => (prev === clamped ? prev : clamped));
  };

  const handleSvgFocus = () => {
    if (hoveredIdx !== null || points.length === 0) return;
    let lastDefined = 0;
    for (let i = points.length - 1; i >= 0; i--) {
      if (points[i].actual !== null) {
        lastDefined = i;
        break;
      }
    }
    setHoveredIdx(lastDefined);
  };

  const handleSvgKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setHoveredIdx((prev) => (prev === null ? 0 : Math.min(points.length - 1, prev + 1)));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setHoveredIdx((prev) => (prev === null ? points.length - 1 : Math.max(0, prev - 1)));
    } else if (e.key === 'Escape') {
      setHoveredIdx(null);
    }
  };

  const hoveredPoint = hoveredIdx !== null ? points[hoveredIdx] ?? null : null;
  const hoverX = hoveredIdx !== null ? xScale(hoveredIdx) : 0;
  const tooltipOnLeft = hoverX > W * 0.58;

  return (
    <div className="fx-tile fx-graph-tile">
      <div className="fx-graph-header">
        <div style={{ minWidth: 0 }}>
          <div className="fx-graph-title">{series.title}</div>
          <div style={{ fontSize: 13, color: 'var(--alpha-text)', marginTop: 2 }}>
            {series.summary.target1Text}
          </div>
          {series.summary.target2Text && (
            <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>
              {series.summary.target2Text}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0 }}>
          <div className="fx-graph-legend">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  width: 13,
                  height: 13,
                  borderRadius: '50%',
                  background: 'var(--chart-actual)',
                  display: 'inline-block',
                }}
              />
              <span>Actual</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  width: 13,
                  height: 13,
                  borderRadius: '50%',
                  background: '#FFBD29',
                  display: 'inline-block',
                }}
              />
              <span>Target 1</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  width: 13,
                  height: 13,
                  borderRadius: '50%',
                  background: '#FF298D',
                  display: 'inline-block',
                }}
              />
              <span>Target 2</span>
            </div>
          </div>

          {!series.hideExactValues && (
            <button
              type="button"
              className="mfx-btn-subtle"
              title={effectiveViewMode === 'chart' ? 'Switch to table view' : 'Switch to chart view'}
              aria-label={`Toggle table view for ${series.title}`}
              onClick={() => setViewMode((m) => (m === 'chart' ? 'table' : 'chart'))}
              style={{
                width: 36,
                height: 36,
                padding: 0,
                borderRadius: '50%',
                border: '1.5px solid var(--alpha-primary-border)',
                background: 'var(--glass-control)',
                WebkitBackdropFilter: 'var(--glass-blur-sm)',
                backdropFilter: 'var(--glass-blur-sm)',
                boxShadow: '0 4px 12px rgba(15, 35, 80, 0.12), var(--glass-highlight)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <FxIcon.SwapArrows size={17} color="var(--alpha-primary-text)" />
            </button>
          )}
        </div>
      </div>

      {effectiveViewMode === 'chart' ? (
        <div
          ref={plotWrapRef}
          style={{
            position: 'relative',
            flex: 1,
            minHeight: 0,
            width: '100%',
            padding: '2px 4px 0',
            overflow: 'hidden',
          }}
        >
          <svg
            width={W}
            height={H}
            viewBox={`0 0 ${W} ${H}`}
            tabIndex={0}
            role="img"
            aria-label={`${series.title} ${period} chart`}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => setHoveredIdx(null)}
            onFocus={handleSvgFocus}
            onBlur={() => setHoveredIdx(null)}
            onKeyDown={handleSvgKeyDown}
            style={{ display: 'block', width: '100%', height: '100%', outline: 'none' }}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--chart-actual)" stopOpacity="0.30" />
                <stop offset="100%" stopColor="var(--chart-actual)" stopOpacity="0.01" />
              </linearGradient>
              <clipPath id={clipId}>
                <rect x={padL - 4} y={padT - 4} width={plotW + 8} height={plotH + 8} />
              </clipPath>
            </defs>

            {yTicks.map((val, idx) => {
              const y = yScale(val);
              return (
                <g key={idx}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={W - padR}
                    y2={y}
                    stroke="var(--chart-grid)"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  {!series.hideExactValues && (
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="10"
                      fill="var(--chart-label)"
                    >
                      {formatYTick(val, series.format)}
                    </text>
                  )}
                </g>
              );
            })}

            <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--chart-axis)" strokeWidth="1" />
            <line
              x1={padL}
              y1={padT + plotH}
              x2={W - padR}
              y2={padT + plotH}
              stroke="var(--chart-axis)"
              strokeWidth="1"
            />

            <text
              x={14}
              y={padT + plotH / 2}
              textAnchor="middle"
              fontSize="11"
              fill="var(--chart-label)"
              transform={`rotate(-90, 14, ${padT + plotH / 2})`}
            >
              {series.yAxisLabel}
            </text>

            {xAxisTicks.map((t, i) => (
              <text key={i} x={t.x} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--chart-label)">
                {t.label}
              </text>
            ))}

            <g clipPath={`url(#${clipId})`}>
              {target2Segments.map((seg, i) =>
                seg.length >= 2 ? (
                  <polyline
                    key={`t2-${i}`}
                    fill="none"
                    stroke="#FF298D"
                    strokeWidth="2"
                    points={seg.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')}
                  />
                ) : (
                  <circle key={`t2-pt-${i}`} cx={seg[0].x} cy={seg[0].y} r="3" fill="#FF298D" />
                )
              )}

              {target1Segments.map((seg, i) =>
                seg.length >= 2 ? (
                  <polyline
                    key={`t1-${i}`}
                    fill="none"
                    stroke="#FFBD29"
                    strokeWidth="2"
                    points={seg.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')}
                  />
                ) : (
                  <circle key={`t1-pt-${i}`} cx={seg[0].x} cy={seg[0].y} r="3" fill="#FFBD29" />
                )
              )}

              {actualSegments.map((seg, i) => {
                if (seg.length === 1) {
                  return (
                    <circle
                      key={`act-pt-${i}`}
                      cx={seg[0].x}
                      cy={seg[0].y}
                      r="4"
                      fill="var(--chart-actual)"
                      stroke="var(--chart-dot-stroke)"
                      strokeWidth="1.5"
                    />
                  );
                }
                const { strokePath, fillPath } = buildSmoothAreaPaths(seg, padT + plotH);
                return (
                  <g key={`act-${i}`}>
                    {fillPath && <path d={fillPath} fill={`url(#${gradId})`} />}
                    {strokePath && (
                      <path d={strokePath} fill="none" stroke="var(--chart-actual)" strokeWidth="2.2" />
                    )}
                  </g>
                );
              })}

              {hoveredPoint && (
                <g>
                  <line
                    x1={hoverX}
                    y1={padT}
                    x2={hoverX}
                    y2={padT + plotH}
                    stroke="var(--chart-guide)"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  {hoveredPoint.target2 !== null && (
                    <circle
                      cx={hoverX}
                      cy={yScale(hoveredPoint.target2)}
                      r="3.5"
                      fill="#FF298D"
                      stroke="var(--chart-dot-stroke)"
                      strokeWidth="1.5"
                    />
                  )}
                  {hoveredPoint.target1 !== null && (
                    <circle
                      cx={hoverX}
                      cy={yScale(hoveredPoint.target1)}
                      r="3.5"
                      fill="#FFBD29"
                      stroke="var(--chart-dot-stroke)"
                      strokeWidth="1.5"
                    />
                  )}
                  {hoveredPoint.actual !== null && (
                    <circle
                      cx={hoverX}
                      cy={yScale(hoveredPoint.actual)}
                      r="4.5"
                      fill="var(--chart-actual)"
                      stroke="var(--chart-dot-stroke)"
                      strokeWidth="1.8"
                    />
                  )}
                </g>
              )}
            </g>
          </svg>

          {hoveredPoint && (
            <div
              role="status"
              style={{
                position: 'absolute',
                top: 12,
                left: tooltipOnLeft ? undefined : Math.min(W - 156, Math.max(padL + 6, hoverX + 10)),
                right: tooltipOnLeft ? Math.max(padR + 6, W - hoverX + 10) : undefined,
                pointerEvents: 'none',
                background: 'var(--chart-tooltip-bg)',
                WebkitBackdropFilter: 'var(--glass-blur-sm)',
                backdropFilter: 'var(--glass-blur-sm)',
                border: '1px solid var(--chart-tooltip-border)',
                borderRadius: 10,
                boxShadow: 'var(--shadow-popover), var(--glass-highlight)',
                padding: '7px 10px',
                fontSize: 11.5,
                lineHeight: 1.45,
                color: 'var(--alpha-text-dark)',
                minWidth: 132,
                zIndex: 5,
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 3 }}>{hoveredPoint.label}</div>
              {series.hideExactValues ? (
                hoveredPoint.actual === null ? (
                  <div style={{ color: 'var(--alpha-text)' }}>No actual data</div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                      <span style={{ color: 'var(--chart-t1-text)' }}>Target 1</span>
                      <span>
                        {hoveredPoint.target1 && hoveredPoint.target1 > 0
                          ? `${((hoveredPoint.actual / hoveredPoint.target1) * 100).toFixed(1)}%`
                          : '—'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                      <span style={{ color: 'var(--chart-t2-text)' }}>Target 2</span>
                      <span>
                        {hoveredPoint.target2 && hoveredPoint.target2 > 0
                          ? `${((hoveredPoint.actual / hoveredPoint.target2) * 100).toFixed(1)}%`
                          : '—'}
                      </span>
                    </div>
                  </>
                )
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <span style={{ color: 'var(--chart-actual-text)' }}>Actual</span>
                    <strong>{fmtVal(hoveredPoint.actual)}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <span style={{ color: 'var(--chart-t1-text)' }}>Target 1</span>
                    <span>{fmtVal(hoveredPoint.target1)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <span style={{ color: 'var(--chart-t2-text)' }}>Target 2</span>
                    <span>{fmtVal(hoveredPoint.target2)}</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="fx-table-wrap" style={{ flex: 1, minHeight: 0, marginTop: 6 }}>
          <table className="fx-table">
            <thead>
              <tr>
                <th
                  className="sortable"
                  onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                >
                  {period === 'YTD' ? 'Month' : 'Date'} {sortDir === 'asc' ? '▲' : '▼'}
                </th>
                <th>Actual</th>
                <th>Target 1</th>
                <th>Target 2</th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((r) => (
                <tr key={r.date}>
                  <td>{r.label}</td>
                  <td>{fmtVal(r.actual)}</td>
                  <td>{fmtVal(r.target1)}</td>
                  <td>{fmtVal(r.target2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
