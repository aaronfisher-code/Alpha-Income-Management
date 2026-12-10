import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { FxIcon } from './Icons';

export interface DialogSpec {
  id: string;
  kind: 'info' | 'warning' | 'error' | 'confirm' | 'blank';
  title?: string;
  message?: string;
  confirmLabel?: string;
  confirmDanger?: boolean;
  maximized?: boolean;
  width?: number;
  renderContent?: (close: () => void) => React.ReactNode;
  resolve?: (confirmed: boolean) => void;
}

interface DialogContextValue {
  showInfo: (title: string, message: string) => Promise<void>;
  showWarning: (title: string, message: string) => Promise<void>;
  showError: (title: string, error: unknown) => Promise<void>;
  showConfirm: (
    title: string,
    message: string,
    opts?: { confirmLabel?: string; danger?: boolean }
  ) => Promise<boolean>;
  showBlank: (
    renderContent: (close: () => void) => React.ReactNode,
    opts?: { maximized?: boolean; width?: number }
  ) => () => void;
}

const DialogContext = createContext<DialogContextValue | null>(null);

export function useDialogPane(): DialogContextValue {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useDialogPane must be used inside DialogPaneProvider');
  return ctx;
}

export function DialogPaneProvider({ children }: { children: React.ReactNode }) {
  const [dialogs, setDialogs] = useState<DialogSpec[]>([]);

  const dismiss = useCallback((id: string, confirmed = false) => {
    setDialogs((prev) => {
      const target = prev.find((d) => d.id === id);
      target?.resolve?.(confirmed);
      return prev.filter((d) => d.id !== id);
    });
  }, []);

  const pushSimple = useCallback(
    (spec: Omit<DialogSpec, 'id' | 'resolve'>) =>
      new Promise<boolean>((resolve) => {
        const id = `${Date.now()}-${Math.random()}`;
        setDialogs((prev) => [...prev, { ...spec, id, resolve }]);
      }),
    []
  );

  const showInfo = useCallback(
    async (title: string, message: string) => {
      await pushSimple({ kind: 'info', title, message });
    },
    [pushSimple]
  );

  const showWarning = useCallback(
    async (title: string, message: string) => {
      await pushSimple({ kind: 'warning', title, message });
    },
    [pushSimple]
  );

  const showError = useCallback(
    async (title: string, error: unknown) => {
      const msg = error instanceof Error ? error.message : String(error ?? 'Unexpected error');
      await pushSimple({ kind: 'error', title, message: msg });
    },
    [pushSimple]
  );

  const showConfirm = useCallback(
    (title: string, message: string, opts?: { confirmLabel?: string; danger?: boolean }) =>
      pushSimple({
        kind: 'confirm',
        title,
        message,
        confirmLabel: opts?.confirmLabel || 'OK',
        confirmDanger: opts?.danger,
      }),
    [pushSimple]
  );

  const showBlank = useCallback(
    (
      renderContent: (close: () => void) => React.ReactNode,
      opts?: { maximized?: boolean; width?: number }
    ) => {
      const id = `${Date.now()}-${Math.random()}`;
      setDialogs((prev) => [
        ...prev,
        {
          id,
          kind: 'blank',
          maximized: opts?.maximized,
          width: opts?.width,
          renderContent,
        },
      ]);
      return () => dismiss(id, false);
    },
    [dismiss]
  );

  const contextValue = useMemo(
    () => ({ showInfo, showWarning, showError, showConfirm, showBlank }),
    [showInfo, showWarning, showError, showConfirm, showBlank]
  );

  return (
    <DialogContext.Provider value={contextValue}>
      {children}
      {dialogs.map((dlg) => (
        <div
          key={dlg.id}
          className="fx-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onKeyDown={(e) => {
            if (e.key === 'Escape') dismiss(dlg.id, false);
          }}
        >
          <div
            className={`fx-dialog-box${dlg.maximized ? ' maximized' : ''}`}
            style={dlg.width && !dlg.maximized ? { width: `min(${dlg.width}px, 100%)` } : undefined}
          >
            {dlg.kind === 'blank' ? (
              <>
                <button
                  type="button"
                  className="fx-dialog-close-btn floating"
                  aria-label="Close dialog"
                  onClick={() => dismiss(dlg.id, false)}
                >
                  <FxIcon.Close size={12} />
                </button>
                <div className="fx-dialog-body" style={{ padding: dlg.maximized ? 0 : 20 }}>
                  {dlg.renderContent?.(() => dismiss(dlg.id, true))}
                </div>
              </>
            ) : (
              <>
                <div className="fx-dialog-header">
                  <h3
                    style={{
                      color:
                        dlg.kind === 'error'
                          ? 'var(--alpha-danger-dark)'
                          : dlg.kind === 'warning'
                            ? 'var(--alpha-warning-text)'
                            : 'var(--alpha-text-dark)',
                    }}
                  >
                    {dlg.title}
                  </h3>
                  <button
                    type="button"
                    className="fx-dialog-close-btn"
                    aria-label="Close dialog"
                    onClick={() => dismiss(dlg.id, false)}
                  >
                    <FxIcon.Close size={12} />
                  </button>
                </div>
                <div className="fx-dialog-body" style={{ maxWidth: 520, whiteSpace: 'pre-wrap', fontSize: 13.5 }}>
                  {dlg.message}
                </div>
                <div className="fx-dialog-footer">
                  {dlg.kind === 'confirm' && (
                    <button
                      type="button"
                      className="mfx-btn mfx-btn-outline"
                      onClick={() => dismiss(dlg.id, false)}
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    className={`mfx-btn ${dlg.confirmDanger ? 'mfx-btn-danger' : 'mfx-btn-primary'}`}
                    onClick={() => dismiss(dlg.id, true)}
                  >
                    {dlg.confirmLabel || 'OK'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ))}
    </DialogContext.Provider>
  );
}
