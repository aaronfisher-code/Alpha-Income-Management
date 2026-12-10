import React from 'react';
import type { GaugeSummaryResult } from '../../domain/targets';

interface GaugeTileProps {
  gauge: GaugeSummaryResult;
}

export function GaugeTile({ gauge }: GaugeTileProps) {
  const ratio = gauge.max > 0 ? Math.max(0, Math.min(1, gauge.actual / gauge.max)) : 0;
  const r = 82;
  const cx = 100;
  const cy = 100;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - ratio);

  const showTarget1Tick =
    gauge.target1 !== null &&
    gauge.target2 !== null &&
    gauge.target2 > gauge.target1 &&
    gauge.max > 0;
  const tickAngle = showTarget1Tick
    ? (Math.min(1, gauge.target1! / gauge.max) * 2 * Math.PI) - Math.PI / 2
    : 0;
  const tickX1 = cx + (r - 8) * Math.cos(tickAngle);
  const tickY1 = cy + (r - 8) * Math.sin(tickAngle);
  const tickX2 = cx + (r + 8) * Math.cos(tickAngle);
  const tickY2 = cy + (r + 8) * Math.sin(tickAngle);

  const displayText = gauge.hasActual
    ? Math.round(gauge.actual).toLocaleString('en-US')
    : '—';
  const valueFontSize = displayText.length >= 5 ? 34 : 42;

  return (
    <div className="fx-tile fx-gauge-tile">
      <div style={{ textAlign: 'center', paddingTop: 2, flexShrink: 0 }}>
        <div className="fx-graph-title">{gauge.title}</div>
        <div style={{ fontSize: 12, color: 'var(--alpha-text)', marginTop: 1 }}>
          {gauge.subtitle}
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '2px 20px 2px',
        }}
      >
        <svg viewBox="0 0 200 200" preserveAspectRatio="xMidYMid meet">
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke="var(--gauge-track)"
            strokeWidth="8"
          />
          {ratio > 0 && (
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke="var(--alpha-primary)"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              transform={`rotate(-90 ${cx} ${cy})`}
              style={{ transition: 'stroke-dashoffset 400ms ease' }}
            />
          )}
          {showTarget1Tick && (
            <line
              x1={tickX1}
              y1={tickY1}
              x2={tickX2}
              y2={tickY2}
              stroke="#FFBD29"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
          )}
          <text
            x={cx}
            y={cy + 13}
            textAnchor="middle"
            fontSize={valueFontSize}
            fontWeight="300"
            fill="var(--gauge-value)"
          >
            {displayText}
          </text>
        </svg>
      </div>

      <div
        style={{
          textAlign: 'center',
          fontSize: 12,
          color: 'var(--alpha-text)',
          paddingBottom: 2,
          flexShrink: 0,
        }}
      >
        {gauge.statusLine}
      </div>
    </div>
  );
}
