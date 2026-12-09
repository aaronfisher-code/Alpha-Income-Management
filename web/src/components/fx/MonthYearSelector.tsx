import React, { useEffect, useRef, useState } from 'react';
import { FxIcon } from './Icons';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatYearMonthDisplay(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  return `${MONTHS_FULL[(m || 1) - 1]} ${y}`;
}

export function stepYearMonth(yearMonth: string, deltaMonths: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const d = new Date(Date.UTC(y, (m || 1) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

interface MonthYearSelectorProps {
  yearMonth: string; // YYYY-MM
  onChange: (nextYearMonth: string) => void;
  loading?: boolean;
  disabled?: boolean;
  rightSlot?: React.ReactNode;
}

/**
 * Exact DateSelectController top bar + MonthYearSelectorContent popover
 * matching JavaFX baseline PNGs (04-eod-data-entry.png, comp-month-picker.png).
 */
export function MonthYearSelector({
  yearMonth,
  onChange,
  loading,
  disabled,
  rightSlot,
}: MonthYearSelectorProps) {
  const [open, setOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => Number(yearMonth.slice(0, 4)));
  const wrapRef = useRef<HTMLDivElement>(null);

  const selectedYear = Number(yearMonth.slice(0, 4));
  const selectedMonth = Number(yearMonth.slice(5, 7));

  useEffect(() => {
    setPickerYear(selectedYear);
  }, [selectedYear]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div className="fx-filter-bar">
      <div className="fx-filter-bar-left" ref={wrapRef} style={{ position: 'relative' }}>
        <span className="fx-month-label">NOW SHOWING THE MONTH OF:</span>
        <div className="fx-date-nav-controls">
          <div
            className="mfx-input-wrap"
            style={{ width: 196, maxWidth: '100%', cursor: disabled ? 'not-allowed' : 'pointer', background: '#fff' }}
            onClick={() => {
              if (!disabled) setOpen((v) => !v);
            }}
          >
            <input
              type="text"
              readOnly
              value={formatYearMonthDisplay(yearMonth)}
              aria-label="Selected Month"
              style={{ cursor: 'pointer', fontSize: 13.5, color: 'var(--alpha-text)' }}
            />
            <FxIcon.Calendar size={18} color="#6e6b7b" />
          </div>

          <button
            type="button"
            className="mfx-btn-subtle fx-month-nav-btn"
            aria-label="Previous month"
            disabled={disabled}
            onClick={() => onChange(stepYearMonth(yearMonth, -1))}
          >
            &lt;
          </button>
          <button
            type="button"
            className="mfx-btn-subtle fx-month-nav-btn"
            aria-label="Next month"
            disabled={disabled}
            onClick={() => onChange(stepYearMonth(yearMonth, 1))}
          >
            &gt;
          </button>

          {loading && <span className="mfx-spinner" aria-label="Loading" />}
        </div>

        {open && (
          <div className="fx-popover fx-month-picker-popup" style={{ top: 'calc(100% + 6px)', left: 190 }}>
            <div className="fx-month-picker-header">
              <button
                type="button"
                className="mfx-btn-subtle"
                aria-label="Previous year"
                onClick={() => setPickerYear((y) => y - 1)}
              >
                &#9664;
              </button>
              <span>{pickerYear}</span>
              <button
                type="button"
                className="mfx-btn-subtle"
                aria-label="Next year"
                onClick={() => setPickerYear((y) => y + 1)}
              >
                &#9654;
              </button>
            </div>
            <div className="fx-month-picker-grid">
              {MONTHS_SHORT.map((label, idx) => {
                const mNum = idx + 1;
                const isSelected = pickerYear === selectedYear && mNum === selectedMonth;
                return (
                  <button
                    key={label}
                    type="button"
                    className={`fx-month-pill${isSelected ? ' selected' : ''}`}
                    onClick={() => {
                      onChange(`${pickerYear}-${String(mNum).padStart(2, '0')}`);
                      setOpen(false);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {rightSlot && <div className="fx-filter-bar-right">{rightSlot}</div>}
    </div>
  );
}
