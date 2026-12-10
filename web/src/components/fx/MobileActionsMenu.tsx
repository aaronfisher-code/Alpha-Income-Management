import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FxIcon } from './Icons';

export interface MobileActionItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

interface MobileActionsMenuProps {
  items: MobileActionItem[];
  disabled?: boolean;
  ariaLabel?: string;
}

/**
 * Compact mobile overflow/export trigger button that keeps secondary actions
 * (Xero CSV exports, TSV clipboard exports, Roster export, etc.) tucked cleanly
 * inside a floating Liquid Glass menu instead of claiming an extra toolbar row.
 */
export function MobileActionsMenu({
  items,
  disabled,
  ariaLabel = 'Export and more actions',
}: MobileActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    if (!btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    setPopPos({
      top: rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        btnRef.current &&
        !btnRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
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

  if (items.length === 0) return null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`fx-mobile-actions-btn${open ? ' open' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="mobile-actions-btn"
        title={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (!open) updatePosition();
          setOpen((v) => !v);
        }}
      >
        <FxIcon.MoreVertical size={16} />
      </button>

      {open &&
        popPos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className="fx-popover fx-mobile-actions-menu"
            style={{
              position: 'fixed',
              top: popPos.top,
              right: popPos.right,
              zIndex: 200,
            }}
          >
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                className="fx-mobile-actions-item"
                disabled={item.disabled || disabled}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.icon && <span className="fx-mobile-actions-icon">{item.icon}</span>}
                <span>{item.label}</span>
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
}
