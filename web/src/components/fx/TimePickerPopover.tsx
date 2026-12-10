import React, { useEffect, useRef, useState } from 'react';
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
  const [alignRight, setAlignRight] = useState(false);
  const [shiftX, setShiftX] = useState(0);
  const [openUp, setOpenUp] = useState(false);
  const [hour, setHour] = useState(parts.time.split(':')[0]);
  const [minute, setMinute] = useState(parts.time.split(':')[1]);
  const [ampm, setAmpm] = useState<'AM' | 'PM'>(parts.ampm);
  const wrapRef = useRef<HTMLDivElement>(null);

  const toggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next && wrapRef.current) {
        const rect = wrapRef.current.getBoundingClientRect();
        const containerRight =
          wrapRef.current.closest('.fx-drawer')?.getBoundingClientRect().right ?? window.innerWidth;
        const popW = Math.min(196, window.innerWidth - 24);
        const popH = 84;
        const shouldAlignRight = rect.left + popW > containerRight - 18 && rect.right - popW >= 12;
        setAlignRight(shouldAlignRight);
        if (!shouldAlignRight && rect.left + popW > window.innerWidth - 12) {
          const clampedLeft = Math.max(12, window.innerWidth - 12 - popW);
          setShiftX(clampedLeft - rect.left);
        } else {
          setShiftX(0);
        }
        setOpenUp(rect.bottom + popH > window.innerHeight - 12 && rect.top > popH + 12);
      }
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
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        applyPopover(hour, minute, ampm);
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open, hour, minute, ampm]);

  return (
    <div className="mfx-field" ref={wrapRef} style={{ position: 'relative' }}>
      <label className="mfx-field-label">{label}</label>
      <div className={`mfx-input-wrap${disabled ? ' disabled' : ''}`}>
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
          <FxIcon.Roster size={16} color={open ? '#0F60FF' : '#6e6b7b'} />
        </button>
      </div>

      {open && (
        <div
          className="fx-popover fx-time-picker"
          style={{
            maxWidth: 'calc(100vw - 24px)',
            ...(openUp ? { bottom: 'calc(100% + 6px)', top: 'auto' } : { top: 'calc(100% + 6px)', bottom: 'auto' }),
            ...(alignRight ? { right: 0, left: 'auto' } : { left: shiftX, right: 'auto' }),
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
        </div>
      )}
    </div>
  );
}
