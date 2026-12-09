import React from 'react';

interface GaugeTileProps {
  title?: string;
  subtitle?: string;
  value: number;
  min?: number;
  max?: number;
}

/**
 * Exact web counterpart of GaugeTile.fxml + Medusa Gauge(SkinType.SLIM)
 * verified against comp-gauge-tile.png & 02-target-graphs.png.
 */
export function GaugeTile({
  title = 'Medschecks',
  subtitle = 'As of today',
  value,
  min = 0,
  max = 5,
}: GaugeTileProps) {
  const ratio = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  const r = 82;
  const cx = 100;
  const cy = 100;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - ratio);

  return (
    <div className="fx-tile" style={{ flex: 1, height: '100%', minHeight: 280, alignItems: 'center' }}>
      <div style={{ textAlign: 'center', paddingTop: 10, flexShrink: 0 }}>
        <div style={{ fontSize: 20, fontWeight: 500, color: 'var(--alpha-text)' }}>{title}</div>
        <div style={{ fontSize: 13, color: 'var(--alpha-text)', marginTop: 2 }}>{subtitle}</div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '8px 28px 14px',
        }}
      >
        <svg
          viewBox="0 0 200 200"
          preserveAspectRatio="xMidYMid meet"
          style={{ width: '100%', height: '100%', maxWidth: 380, maxHeight: 380 }}
        >
          {/* Full #F3F2F7 track ring matching Medusa SLIM skin */}
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke="#F3F2F7"
            strokeWidth="8"
          />
          {/* Rounded #0F60FF arc starting at 12 o'clock clockwise */}
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke="#0F60FF"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform={`rotate(-90 ${cx} ${cy})`}
            style={{ transition: 'stroke-dashoffset 400ms ease' }}
          />
          <text
            x={cx}
            y={cy + 14}
            textAnchor="middle"
            fontSize="42"
            fontWeight="300"
            fill="#6e6b7b"
          >
            {value.toFixed(2)}
          </text>
        </svg>
      </div>
    </div>
  );
}
