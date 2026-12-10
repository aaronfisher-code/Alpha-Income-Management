import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { format12HourParts, parse12HourToTimeStr } from '../../domain/rosterUtils';
import { FxIcon } from './Icons';

interface TimePickerInputProps {
  label: string;
  value: string; // HH:mm:ss
  onChange: (nextTimeStr: string) => void;
  disabled?: boolean;
}

/**
 * Exact TimePickerContent.fxml + timePicker.css ControlsFX PopOver
 * (verified against comp-time-picker.png).
 */
export function TimePickerInput({ label, value, onChange, disabled }: TimePickerInputProps) {
  const parts = format12HourParts(value || '09:00:00');
  const [text, setText] = useState(`${parts.time} ${parts.ampm}`);
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const [hour, setHour] = useState(parts.time.split(':')[0]);
  const [minute, setMinute] = useState(parts.time.split(':')[1]);
  const [ampm, setAmpm] = useState<'AM' | 'PM'>(parts.ampm);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputWrapRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const anchor = inputWrapRef.current || wrapRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const containerRight =
      wrapRef.current?.closest('.fx-drawer')?.getBoundingClientRect().right ?? window.innerWidth;
    const popW = Math.min(196, window.innerWidth - 24);
    const popH = 84;
    const shouldAlignRight = rect.left + popW > containerRight - 18 && rect.right - popW >= 12;
    const rawLeft = shouldAlignRight ? rect.right - popW : rect.left;
    const left = Math.max(12, Math.min(rawLeft, window.innerWidth - 12 - popW));
    const openUp = rect.bottom + popH > window.innerHeight - 12 && rect.top > popH + 12;
    setPopPos({
      top: openUp ? undefined : rect.bottom + 6,
      bottom: openUp ? window.innerHeight - rect.top + 6 : undefined,
      left,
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
    const p = format12HourParts(value || '09:00:00');
    setText(`${p.time} ${p.ampm}`);
    const [h, m] = p.time.split(':');
    setHour(h);
    setMinute(m);
    setAmpm(p.ampm);
  }, [value]);

  const applyPopover = (hStr: string, mStr: string, mer: 'AM' | 'PM') => {
    const hNum = Math.min(12, Math.max(1, Number(hStr) || 12));
    const mNum = Math.min(59, Math.max(0, Number(mStr) || 0));
    const formatted = `${String(hNum).padStart(2, '0')}:${String(mNum).padStart(2, '0')} ${mer}`;
    const parsed = parse12HourToTimeStr(formatted);
    if (parsed) onChange(parsed);
  };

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
        applyPopover(hour, minute, ampm);
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.stopImmediatePropagation();
        applyPopover(hour, minute, ampm);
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
  }, [open, hour, minute, ampm, updatePosition]);

  return (
    <div className="mfx-field" ref={wrapRef} style={{ position: 'relative' }}>
      <label className="mfx-field-label">{label}</label>
      <div ref={inputWrapRef} className={`mfx-input-wrap${disabled ? ' disabled' : ''}`}>
        <input
          type="text"
          value={text}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const parsed = parse12HourToTimeStr(text);
            if (parsed) onChange(parsed);
            else {
              const p = format12HourParts(value || '09:00:00');
              setText(`${p.time} ${p.ampm}`);
            }
          }}
        />
        <button
          type="button"
          className="mfx-btn-subtle"
          disabled={disabled}
          aria-label={`Open time picker for ${label}`}
          onClick={toggleOpen}
          style={{ padding: 2, flexShrink: 0 }}
        >
          <FxIcon.Roster size={16} color={open ? 'var(--alpha-primary-text)' : 'var(--alpha-text)'} />
        </button>
      </div>

      {open &&
        popPos &&
        createPortal(
          <div
            ref={popoverRef}
            className="fx-popover fx-time-picker"
            style={{
              position: 'fixed',
              maxWidth: 'calc(100vw - 24px)',
              top: popPos.top,
              bottom: popPos.bottom,
              left: popPos.left,
              zIndex: 200,
            }}
          >
          <input
            type="text"
            className="fx-time-box"
            maxLength={2}
            aria-label="Hour"
            value={hour}
            onChange={(e) => setHour(e.target.value.replace(/\D/g, ''))}
            onBlur={() => applyPopover(hour, minute, ampm)}
          />
          <span className="fx-time-colon">:</span>
          <input
            type="text"
            className="fx-time-box"
            maxLength={2}
            aria-label="Minute"
            value={minute}
            onChange={(e) => setMinute(e.target.value.replace(/\D/g, ''))}
            onBlur={() => applyPopover(hour, minute, ampm)}
          />
          <div className="fx-ampm-stack">
            <button
              type="button"
              className={`fx-ampm-btn${ampm === 'AM' ? ' active' : ''}`}
              onClick={() => {
                setAmpm('AM');
                applyPopover(hour, minute, 'AM');
              }}
            >
              AM
            </button>
            <button
              type="button"
              className={`fx-ampm-btn${ampm === 'PM' ? ' active' : ''}`}
              onClick={() => {
                setAmpm('PM');
                applyPopover(hour, minute, 'PM');
              }}
            >
              PM
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
