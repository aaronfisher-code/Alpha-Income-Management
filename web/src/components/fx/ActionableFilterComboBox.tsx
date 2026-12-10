import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FxIcon } from './Icons';

export interface FilterComboOption<T> {
  key: string | number;
  label: string;
  value: T;
}

interface ActionableFilterComboBoxProps<T> {
  label?: string;
  placeholder?: string;
  options: FilterComboOption<T>[];
  selectedKey: string | number | null;
  onSelect: (option: FilterComboOption<T>) => void;
  primaryAction?: { label: string; onClick: () => void };
  secondaryAction?: { label: string; onClick: () => void };
  disabled?: boolean;
  variant?: 'default' | 'topbar';
  className?: string;
  ariaLabel?: string;
}

/**
 * Exact web counterpart of MaterialFX MFXFilterComboBox and custom
 * components/ActionableFilterComboBoxSkin (search field + scrollable option list
 * + 0.5px #D3D3D3 divider + Create New / Manage Contacts action buttons).
 */
export function ActionableFilterComboBox<T>({
  label,
  placeholder = 'Select...',
  options,
  selectedKey,
  onSelect,
  primaryAction,
  secondaryAction,
  disabled,
  variant = 'default',
  className = '',
  ariaLabel,
}: ActionableFilterComboBoxProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [popPos, setPopPos] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(
    () => options.find((o) => String(o.key) === String(selectedKey)) ?? null,
    [options, selectedKey]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current || rootRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popW = Math.min(Math.max(Math.round(rect.width), 220), window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - 12 - popW));
    const popH = 290;
    const openUp = rect.bottom + popH > window.innerHeight - 12 && rect.top > popH + 12;
    setPopPos({
      top: openUp ? undefined : rect.bottom + 6,
      bottom: openUp ? window.innerHeight - rect.top + 6 : undefined,
      left,
      width: popW,
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popupRef.current || !popupRef.current.contains(target))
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
    <div className={`mfx-field ${className}`} ref={rootRef}>
      {label && <label className="mfx-field-label">{label}</label>}
      <div className="fx-combo-root">
        <button
          ref={triggerRef}
          type="button"
          className={`fx-combo-trigger${variant === 'topbar' ? ' topbar-variant' : ''}${open ? ' open' : ''}`}
          disabled={disabled}
          aria-label={ariaLabel || label || placeholder}
          onClick={() => {
            setQuery('');
            if (!open) updatePosition();
            setOpen((v) => !v);
          }}
        >
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: selected ? 'var(--alpha-text-dark)' : 'var(--alpha-text)',
            }}
          >
            {selected ? selected.label : placeholder}
          </span>
          <FxIcon.CaretDown size={10} color="var(--alpha-text)" />
        </button>

        {open &&
          popPos &&
          createPortal(
            <div
              ref={popupRef}
              className="fx-combo-popup"
              style={{
                position: 'fixed',
                top: popPos.top ?? 'auto',
                bottom: popPos.bottom ?? 'auto',
                left: popPos.left,
                right: 'auto',
                width: popPos.width,
                zIndex: 210,
              }}
            >
            <div className="mfx-input-wrap" style={{ minHeight: 34 }}>
              <FxIcon.Search size={13} />
              <input
                type="text"
                autoFocus
                placeholder="Search..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <div className="fx-combo-list">
              {filtered.length === 0 ? (
                <div style={{ padding: '10px', fontSize: 12, color: 'var(--alpha-text)', textAlign: 'center' }}>
                  No matches
                </div>
              ) : (
                filtered.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`fx-combo-option${String(opt.key) === String(selectedKey) ? ' selected' : ''}`}
                    onClick={() => {
                      onSelect(opt);
                      setOpen(false);
                    }}
                  >
                    {opt.label}
                  </button>
                ))
              )}
            </div>

            {(primaryAction || secondaryAction) && (
              <>
                <div className="fx-combo-divider" />
                {primaryAction && (
                  <button
                    type="button"
                    className="fx-combo-action-btn"
                    onClick={() => {
                      setOpen(false);
                      primaryAction.onClick();
                    }}
                  >
                    {primaryAction.label}
                  </button>
                )}
                {secondaryAction && (
                  <button
                    type="button"
                    className="fx-combo-action-btn"
                    onClick={() => {
                      setOpen(false);
                      secondaryAction.onClick();
                    }}
                  >
                    {secondaryAction.label}
                  </button>
                )}
              </>
            )}
          </div>,
          document.body
        )}
      </div>
    </div>
  );
}
