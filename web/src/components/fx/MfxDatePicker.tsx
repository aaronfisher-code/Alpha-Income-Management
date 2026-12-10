import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDateAU, parseDateAU } from '../../domain/rosterUtils';
import { FxIcon } from './Icons';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

interface MfxDatePickerProps {
  label?: string;
  value: string | null; // YYYY-MM-DD
  onChange: (isoDate: string | null) => void;
  disabled?: boolean;
  invalid?: boolean;
  placeholder?: string;
  compact?: boolean;
}

/**
 * Exact MaterialFX MFXDatePicker + CustomDateStringConverter (dd/MM/yyyy & d/M shorthand)
 * matching application.css .mfx-date-picker rules.
 */
export function MfxDatePicker({
  label,
  value,
  onChange,
  disabled,
  invalid,
  placeholder = 'dd/MM/yyyy',
  compact,
}: MfxDatePickerProps) {
  const [text, setText] = useState(formatDateAU(value));
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const initialDate = value ? new Date(`${value}T00:00:00Z`) : new Date();
  const [viewYear, setViewYear] = useState(initialDate.getUTCFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getUTCMonth());
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputWrapRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const anchor = inputWrapRef.current || wrapRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const containerRight =
      wrapRef.current?.closest('.fx-drawer')?.getBoundingClientRect().right ?? window.innerWidth;
    const isMobile = window.innerWidth <= 767;
    const popW = isMobile
      ? Math.min(Math.max(Math.round(rect.width), 340), window.innerWidth - 24)
      : Math.min(274, window.innerWidth - 24);
    const popH = isMobile ? 350 : 270;
    const shouldAlignRight = rect.left + popW > containerRight - 18 && rect.right - popW >= 12;
    const rawLeft = shouldAlignRight ? rect.right - popW : rect.left;
    const left = Math.max(12, Math.min(rawLeft, window.innerWidth - 12 - popW));
    const openUp = rect.bottom + popH > window.innerHeight - 12 && rect.top > popH + 12;
    setPopPos({
      top: openUp ? undefined : rect.bottom + 6,
      bottom: openUp ? window.innerHeight - rect.top + 6 : undefined,
      left,
      width: popW,
    });
  }, []);

  const toggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) updatePosition();
      return next;
    });
  };

  useEffect(() => {
    setText(formatDateAU(value));
    if (value) {
      const d = new Date(`${value}T00:00:00Z`);
      if (!Number.isNaN(d.getTime())) {
        setViewYear(d.getUTCFullYear());
        setViewMonth(d.getUTCMonth());
      }
    }
  }, [value]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onDoc = (e: MouseEvent) => {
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
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  const commitText = () => {
    if (!text.trim()) {
      onChange(null);
      return;
    }
    const parsed = parseDateAU(text);
    if (parsed) {
      onChange(parsed);
      setText(formatDateAU(parsed));
    } else {
      setText(formatDateAU(value));
    }
  };

  // Build Monday-first calendar cells
  const firstDay = new Date(Date.UTC(viewYear, viewMonth, 1));
  const startOffset = (firstDay.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

  for (let i = 0; i < startOffset; i++) {
    const d = new Date(Date.UTC(viewYear, viewMonth, 1 - (startOffset - i)));
    cells.push({ iso: d.toISOString().slice(0, 10), day: d.getUTCDate(), inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ iso, day, inMonth: true });
  }
  while (cells.length % 7 !== 0) {
    const extra = cells.length - (startOffset + daysInMonth) + 1;
    const d = new Date(Date.UTC(viewYear, viewMonth + 1, extra));
    cells.push({ iso: d.toISOString().slice(0, 10), day: d.getUTCDate(), inMonth: false });
  }

  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  return (
    <div className="mfx-field" ref={wrapRef} style={{ position: 'relative', width: compact ? 155 : '100%' }}>
      {label && <label className="mfx-field-label">{label}</label>}
      <div ref={inputWrapRef} className={`mfx-input-wrap${invalid ? ' invalid' : ''}${disabled ? ' disabled' : ''}`}>
        <input
          type="text"
          value={text}
          disabled={disabled}
          placeholder={placeholder}
          aria-label={label || placeholder}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitText();
          }}
        />
        <button
          type="button"
          className="mfx-btn-subtle"
          disabled={disabled}
          aria-label={`Open calendar${label ? ` for ${label}` : ''}`}
          onClick={toggleOpen}
          style={{ padding: 2, flexShrink: 0 }}
        >
          <FxIcon.Calendar size={17} color={open ? 'var(--alpha-primary-text)' : 'var(--alpha-text)'} />
        </button>
      </div>

      {open &&
        popPos &&
        createPortal(
          <div
            ref={popoverRef}
            className="fx-popover fx-cal-popover"
            style={{
              position: 'fixed',
              maxWidth: 'calc(100vw - 24px)',
              top: popPos.top,
              bottom: popPos.bottom,
              left: popPos.left,
              width: popPos.width,
              zIndex: 200,
            }}
          >
          <div className="fx-cal-header">
            <button
              type="button"
              className="fx-cal-nav-btn"
              aria-label="Previous month"
              onClick={() => {
                if (viewMonth === 0) {
                  setViewMonth(11);
                  setViewYear((y) => y - 1);
                } else setViewMonth((m) => m - 1);
              }}
            >
              &#8249;
            </button>
            <div className="fx-cal-selects">
              <select
                className="fx-cal-select"
                aria-label="Select month"
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
              >
                {MONTHS.map((m, idx) => (
                  <option key={m} value={idx}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                className="fx-cal-select"
                aria-label="Select year"
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
              >
                {Array.from({ length: 15 }, (_, i) => viewYear - 7 + i).map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="fx-cal-nav-btn"
              aria-label="Next month"
              onClick={() => {
                if (viewMonth === 11) {
                  setViewMonth(0);
                  setViewYear((y) => y + 1);
                } else setViewMonth((m) => m + 1);
              }}
            >
              &#8250;
            </button>
          </div>

          <div className="fx-cal-weekdays">
            {WEEKDAYS.map((w) => (
              <div key={w} className="fx-cal-weekday">
                {w}
              </div>
            ))}
          </div>

          <div className="fx-cal-grid">
            {cells.map((c) => {
              const isSelected = c.iso === value;
              const isToday = c.iso === todayIso;
              const cls = [
                'fx-cal-day',
                !c.inMonth ? 'outside' : '',
                isSelected ? 'selected' : isToday ? 'today' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={c.iso}
                  type="button"
                  className={cls}
                  onClick={() => {
                    onChange(c.iso);
                    setText(formatDateAU(c.iso));
                    setOpen(false);
                  }}
                >
                  {c.day}
                </button>
              );
            })}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
