import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { FxIcon } from './Icons';
import { useIsCompact } from './useViewport';

interface SlideOverDrawerProps {
  open: boolean;
  title: string;
  onClose: () => void;
  onDelete?: () => void;
  deleteDisabled?: boolean;
  leftAction?: React.ReactNode;
  disabled?: boolean;
  zIndexOffset?: number;
  children: React.ReactNode;
}

/**
 * Exact 425px right-side slide-over drawer matching editDayPopover,
 * addPaymentPopover, editShiftPopover, editLeavePopover, editUserPopover,
 * editPermissionsPopover, addInvoicePopover, addCreditPopover.
 */
export function SlideOverDrawer({
  open,
  title,
  onClose,
  onDelete,
  deleteDisabled,
  leftAction,
  disabled,
  zIndexOffset = 0,
  children,
}: SlideOverDrawerProps) {
  const isCompact = useIsCompact();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disabled) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, disabled, onClose]);

  if (!open) return null;

  const content = (
    <>
      <div
        className="fx-drawer-backdrop"
        style={{ zIndex: 70 + zIndexOffset }}
        onClick={() => {
          if (!disabled) onClose();
        }}
      />
      <aside
        className="fx-drawer"
        style={{ zIndex: 75 + zIndexOffset, pointerEvents: disabled ? 'none' : 'auto', opacity: disabled ? 0.85 : 1 }}
        aria-label={title}
      >
        <div className="fx-drawer-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            {leftAction}
            <h2 className="fx-drawer-title">{title}</h2>
          </div>
          <div className="fx-drawer-actions">
            {onDelete && (
              <button
                type="button"
                className="mfx-btn-subtle"
                title="Delete"
                aria-label="Delete"
                disabled={deleteDisabled || disabled}
                onClick={onDelete}
                style={{ color: 'var(--alpha-danger)' }}
              >
                <FxIcon.Trash size={17} />
              </button>
            )}
            <button
              type="button"
              className="mfx-btn-subtle"
              title="Close"
              aria-label="Close"
              disabled={disabled}
              onClick={onClose}
            >
              <FxIcon.Close size={15} />
            </button>
          </div>
        </div>
        <div className="fx-drawer-body">{children}</div>
      </aside>
    </>
  );

  if (isCompact && typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
}
