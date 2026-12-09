import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { TargetDataPoint } from '../../types/domain';
import { buildSmoothAreaPaths } from '../../domain/bezierSpline';
import { formatDateAU } from '../../domain/rosterUtils';
import { formatCurrency } from '../../domain/tillBalance';
import { FxIcon } from './Icons';

interface GraphTileProps {
  title: string;
  yAxisLabel: string;
  data: TargetDataPoint[];
  period: 'WTD' | 'MTD' | 'YTD';
  formatAsCurrency?: boolean;
  showYAxis?: boolean;
}

const WEEKDAY_LABELS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const MONTH_LABELS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/**
 * Exact web counterpart of GraphTile.fxml + GraphTileController +
 * CurvedFittedAreaChart + WeekdayAxis + MonthAxis + Target1/Target2 LineCharts
 * (verified against 02-target-graphs.png & comp-graph-tile.png).
 */
export function GraphTile({
  title,
  yAxisLabel,
  data,
  period,
  formatAsCurrency = false,
  showYAxis = true,
}: GraphTileProps) {
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const plotWrapRef = useRef<HTMLDivElement>(null);
  const [chartSize, setChartSize] = useState({ w: 490, h: 225 });
  const gradId = useId().replace(/:/g, '');
  const clipId = `${gradId}-clip`;

  useEffect(() => {
    const el = plotWrapRef.current;
    if (!el || viewMode !== 'chart') return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(240, Math.floor(rect.width));
      const h = Math.max(170, Math.floor(rect.height));
      setChartSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode]);

  const fmtVal = (v: number) =>
    formatAsCurrency ? formatCurrency(v) : Math.round(v).toLocaleString('en-US');

  const { target1Text, target2Text } = useMemo(() => {
    if (data.length === 0) {
      return { target1Text: 'No data for this period', target2Text: '' };
    }
    const avgActual = data.reduce((a, b) => a + b.actual, 0) / data.length;
    const avgT1 = data.reduce((a, b) => a + b.target1, 0) / data.length;
    const avgT2 = data.reduce((a, b) => a + b.target2, 0) / data.length;
    const diff1 = avgActual - avgT1;
    const diff2 = avgActual - avgT2;

    const mk = (diff: number, num: 1 | 2) =>
      diff >= 0
        ? `${fmtVal(diff)} over Target ${num}!`
        : `${fmtVal(Math.abs(diff))} left until you hit Target ${num}!`;

    return { target1Text: mk(diff1, 1), target2Text: mk(diff2, 2) };
  }, [data, formatAsCurrency]);

  // Chart geometry adapts to actual tile width/height so the plot fills the card
  const W = chartSize.w;
  const H = chartSize.h;
  const padL = showYAxis ? 56 : 36;
  const padR = 16;
  const padT = 12;
  const padB = 28;
  const plotW = Math.max(80, W - padL - padR);
  const plotH = Math.max(80, H - padT - padB);

  const maxY = useMemo(() => {
    let m = 10;
    for (const d of data) {
      m = Math.max(m, d.actual, d.target1, d.target2);
    }
    const step = Math.pow(10, Math.floor(Math.log10(m)));
    return Math.ceil((m * 1.12) / step) * step;
  }, [data]);

  const yTicks = useMemo(() => {
    const count = 5;
    return Array.from({ length: count + 1 }, (_, i) => (maxY / count) * i);
  }, [maxY]);

  const xScale = (idx: number) => {
    if (data.length <= 1) return padL;
    return padL + (idx / (data.length - 1)) * plotW;
  };
  const yScale = (val: number) => padT + plotH - (Math.max(0, val) / maxY) * plotH;

  const actualPts = data.map((d, i) => ({ x: xScale(i), y: yScale(d.actual) }));
  const { strokePath, fillPath } = buildSmoothAreaPaths(actualPts, padT + plotH);

  const buildPolyline = (pick: (d: TargetDataPoint) => number) =>
    data.map((d, i) => `${xScale(i).toFixed(2)},${yScale(pick(d)).toFixed(2)}`).join(' ');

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
    const count = Math.max(data.length, 1);
    const step = Math.max(1, Math.ceil(count / 8));
    const ticks: Array<{ x: number; label: string }> = [];
    for (let i = 0; i < count; i += step) {
      ticks.push({ x: xScale(i), label: String(i + 1) });
    }
    return ticks;
  }, [period, data.length, plotW, padL]);

  const sortedRows = useMemo(() => {
    const copy = [...data];
    copy.sort((a, b) => (sortDir === 'asc' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
    return copy;
  }, [data, sortDir]);

  return (
    <div className="fx-tile" style={{ flex: 1, height: '100%', minHeight: 300 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: 74,
          padding: '0 10px',
          gap: 10,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 20, fontWeight: 500, color: 'var(--alpha-text)' }}>{title}</div>
          {showYAxis && (
            <>
              <div style={{ fontSize: 13, color: 'var(--alpha-text)', marginTop: 2 }}>{target1Text}</div>
              <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>{target2Text}</div>
            </>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 13, color: 'var(--alpha-text)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 13, height: 13, borderRadius: '50%', background: '#0F60FF', display: 'inline-block' }} />
              <span>Actual</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 13, height: 13, borderRadius: '50%', background: '#FFBD29', display: 'inline-block' }} />
              <span>Target 1</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 13, height: 13, borderRadius: '50%', background: '#FF298D', display: 'inline-block' }} />
              <span>Target 2</span>
            </div>
          </div>

          {showYAxis && (
            <button
              type="button"
              title={viewMode === 'chart' ? 'Switch to table view' : 'Switch to chart view'}
              aria-label={`Toggle table view for ${title}`}
              onClick={() => setViewMode((m) => (m === 'chart' ? 'table' : 'chart'))}
              style={{
                width: 35,
                height: 35,
                borderRadius: '50%',
                border: '1.5px solid #0F60FF',
                background: '#ffffff',
                boxShadow: '0 2px 6px rgba(0, 0, 0, 0.16)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <FxIcon.SwapArrows size={17} color="#0F60FF" />
            </button>
          )}
        </div>
      </div>

      {viewMode === 'chart' ? (
        <div
          ref={plotWrapRef}
          style={{ flex: 1, minHeight: 185, width: '100%', padding: '4px 4px 0', overflow: 'hidden' }}
        >
          <svg
            width={W}
            height={H}
            viewBox={`0 0 ${W} ${H}`}
            style={{ display: 'block', width: '100%', height: '100%' }}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0F60FF" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#0F60FF" stopOpacity="0.01" />
              </linearGradient>
              <clipPath id={clipId}>
                <rect x={padL - 2} y={padT - 2} width={plotW + 4} height={plotH + 4} />
              </clipPath>
            </defs>

            {/* Horizontal dashed grid lines + Y ticks */}
            {yTicks.map((val, idx) => {
              const y = yScale(val);
              return (
                <g key={idx}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={W - padR}
                    y2={y}
                    stroke="#d9dbe3"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  {showYAxis && (
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="10"
                      fill="#6e6b7b"
                    >
                      {formatAsCurrency ? Math.round(val) : Math.round(val)}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Axes lines */}
            <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#c8cbd5" strokeWidth="1" />
            <line x1={padL} y1={padT + plotH} x2={W - padR} y2={padT + plotH} stroke="#c8cbd5" strokeWidth="1" />

            {/* Rotated Y-axis label */}
            <text
              x={14}
              y={padT + plotH / 2}
              textAnchor="middle"
              fontSize="11"
              fill="#6e6b7b"
              transform={`rotate(-90, 14, ${padT + plotH / 2})`}
            >
              {yAxisLabel}
            </text>

            {/* X-axis labels */}
            {xAxisTicks.map((t, i) => (
              <text key={i} x={t.x} y={H - 8} textAnchor="middle" fontSize="10" fill="#6e6b7b">
                {t.label}
              </text>
            ))}

            {/* Clipped plot area matching JavaFX XYChart plotAreaClip */}
            <g clipPath={`url(#${clipId})`}>
              {/* Layer 1: Target 2 (#FF298D) */}
              {data.length > 0 && (
                <polyline
                  fill="none"
                  stroke="#FF298D"
                  strokeWidth="2"
                  points={buildPolyline((d) => d.target2)}
                />
              )}

              {/* Layer 2: Target 1 (#FFBD29) */}
              {data.length > 0 && (
                <polyline
                  fill="none"
                  stroke="#FFBD29"
                  strokeWidth="2"
                  points={buildPolyline((d) => d.target1)}
                />
              )}

              {/* Layer 3: CurvedFittedAreaChart Actual (#0F60FF) */}
              {fillPath && <path d={fillPath} fill={`url(#${gradId})`} />}
              {strokePath && <path d={strokePath} fill="none" stroke="#0F60FF" strokeWidth="2.2" />}
            </g>
          </svg>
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
                  Date {sortDir === 'asc' ? '▲' : '▼'}
                </th>
                <th>Actual</th>
                <th>Target 1</th>
                <th>Target 2</th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((r) => (
                <tr key={r.date}>
                  <td>{formatDateAU(r.date)}</td>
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
