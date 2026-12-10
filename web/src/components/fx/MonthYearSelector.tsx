import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FxIcon } from './Icons';
import { MobileActionsMenu, type MobileActionItem } from './MobileActionsMenu';
import { useViewportTier } from './useViewport';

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
  mobileActions?: MobileActionItem[];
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
  mobileActions,
}: MonthYearSelectorProps) {
  const isMobile = useViewportTier() === 'mobile';
  const useMobileOverflow = isMobile && Boolean(mobileActions && mobileActions.length > 0);
  const [open, setOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => Number(yearMonth.slice(0, 4)));
  const [popPos, setPopPos] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputWrapRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const selectedYear = Number(yearMonth.slice(0, 4));
  const selectedMonth = Number(yearMonth.slice(5, 7));

  const updatePosition = useCallback(() => {
    const triggerEl = inputWrapRef.current || wrapRef.current;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const isMobile = window.innerWidth <= 767;
    const popH = isMobile ? 280 : 230;
    let width = 256;
    let left = rect.left;
    if (isMobile && wrapRef.current) {
      const barRect = wrapRef.current.getBoundingClientRect();
      width = Math.min(Math.round(barRect.width), window.innerWidth - 24);
      left = Math.max(12, Math.min(barRect.left, window.innerWidth - 12 - width));
    } else {
      left = Math.max(12, Math.min(rect.left, window.innerWidth - 12 - width));
    }
    const openUp = rect.bottom + popH > window.innerHeight - 12 && rect.top > popH + 12;
    setPopPos({
      top: openUp ? undefined : rect.bottom + 6,
      bottom: openUp ? window.innerHeight - rect.top + 6 : undefined,
      left,
      width,
    });
  }, []);

  useEffect(() => {
    setPickerYear(selectedYear);
  }, [selectedYear]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  return (
    <div className="fx-filter-bar">
      <div className="fx-filter-bar-left" ref={wrapRef} style={{ position: 'relative' }}>
        <span className="fx-month-label">NOW SHOWING THE MONTH OF:</span>
        <div className="fx-date-nav-controls">
          <div
            ref={inputWrapRef}
            className="mfx-input-wrap"
            style={{ width: 196, maxWidth: '100%', cursor: disabled ? 'not-allowed' : 'pointer' }}
            onClick={() => {
              if (!disabled) {
                if (!open) updatePosition();
                setOpen((v) => !v);
              }
            }}
          >
            <input
              type="text"
              readOnly
              value={formatYearMonthDisplay(yearMonth)}
              aria-label="Selected Month"
              style={{ cursor: 'pointer', fontSize: 13.5, color: 'var(--alpha-text-dark)' }}
            />
            <FxIcon.Calendar size={18} color="var(--alpha-text)" />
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

          {useMobileOverflow && mobileActions && (
            <MobileActionsMenu items={mobileActions} disabled={disabled || loading} />
          )}

          {loading && <span className="mfx-spinner" aria-label="Loading" />}
        </div>

        {open &&
          popPos &&
          createPortal(
            <div
              ref={popoverRef}
              className="fx-popover fx-month-picker-popup"
              style={{
                position: 'fixed',
                top: popPos.top,
                bottom: popPos.bottom,
                left: popPos.left,
                width: popPos.width,
                zIndex: 200,
              }}
            >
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
            </div>,
            document.body
          )}
      </div>

      {rightSlot && !useMobileOverflow && <div className="fx-filter-bar-right">{rightSlot}</div>}
    </div>
  );
}
