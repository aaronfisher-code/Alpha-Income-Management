import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(
    () => options.find((o) => String(o.key) === String(selectedKey)) ?? null,
    [options, selectedKey]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div className={`mfx-field ${className}`} ref={rootRef}>
      {label && <label className="mfx-field-label">{label}</label>}
      <div className="fx-combo-root">
        <button
          type="button"
          className={`fx-combo-trigger${variant === 'topbar' ? ' topbar-variant' : ''}${open ? ' open' : ''}`}
          disabled={disabled}
          aria-label={ariaLabel || label || placeholder}
          onClick={() => {
            setQuery('');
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
          <FxIcon.CaretDown size={10} color="#6e6b7b" />
        </button>

        {open && (
          <div className="fx-combo-popup">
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
          </div>
        )}
      </div>
    </div>
  );
}
