import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import { documentAiApi, zDataApi } from '../api/services';
import {
  intervalToMinutes,
  minutesToBestInterval,
  validateScanInterval,
  type ScanIntervalUnit,
} from '../domain/reconciler';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import type {
  DriveFolder,
  DriveStatus,
  FolderKind,
  ScanSchedule,
  WatchFolder,
  WatchFolderInput,
  ZConnectionTest,
} from '../types/domain';

/**
 * Exact web counterpart of SettingsPage.fxml + SettingsController.java
 * + Google Drive watched folders browser dialog
 * (verified against web/visual-baseline/javafx/16-settings.png).
 */
export function SettingsPage() {
  const { currentStore, config } = useAuth();
  const dialogPane = useDialogPane();

  const [loading, setLoading] = useState(false);
  const [driveStatus, setDriveStatus] = useState<DriveStatus | null>(null);
  const [watchFolders, setWatchFolders] = useState<WatchFolder[]>([]);
  const [schedule, setSchedule] = useState<ScanSchedule | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);

  // Z connection test state
  const [zTesting, setZTesting] = useState(false);
  const [zResult, setZResult] = useState<ZConnectionTest | null>(null);
  const [zError, setZError] = useState<string | null>(null);

  // Schedule form state
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [intervalVal, setIntervalVal] = useState('2');
  const [intervalUnit, setIntervalUnit] = useState<ScanIntervalUnit>('HOURS');
  const [schedError, setSchedError] = useState<string | null>(null);
  const [savingSched, setSavingSched] = useState(false);

  const loadAll = useCallback(async () => {
    if (!currentStore) return;
    setLoading(true);
    try {
      const [status, folders, sched] = await Promise.all([
        documentAiApi.getDriveStatus(currentStore.storeID),
        documentAiApi.getWatchFolders(currentStore.storeID),
        documentAiApi.getSchedule(currentStore.storeID),
      ]);
      setDriveStatus(status);
      setWatchFolders(folders);
      setSchedule(sched);
      setSchedEnabled(sched.enabled);
      const best = minutesToBestInterval(sched.intervalMinutes || 120);
      setIntervalVal(String(best.value));
      setIntervalUnit(best.unit);
      if (status.connected) setAuthUrl(null);
    } catch (err) {
      await dialogPane.showError('Error loading settings', err);
    } finally {
      setLoading(false);
    }
  }, [currentStore, dialogPane]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleConnectDrive = async () => {
    if (!currentStore) return;
    try {
      const res = await documentAiApi.connectDrive(currentStore.storeID);
      setAuthUrl(res.authorizationUrl);
      window.open(res.authorizationUrl, '_blank', 'noopener,noreferrer');
      // Poll status every 2s for up to 10m (mirrors SettingsController)
      const started = Date.now();
      const poll = setInterval(async () => {
        if (Date.now() - started > 600_000) {
          clearInterval(poll);
          return;
        }
        try {
          const st = await documentAiApi.getDriveStatus(currentStore.storeID);
          if (st.connected) {
            clearInterval(poll);
            setDriveStatus(st);
            setAuthUrl(null);
            await loadAll();
          }
        } catch {
          // ignore transient poll error
        }
      }, 2000);
    } catch (err) {
      await dialogPane.showError('Failed to start Google Drive OAuth', err);
    }
  };

  const handleDisconnectDrive = async () => {
    if (!currentStore) return;
    const ok = await dialogPane.showConfirm(
      'Disconnect Google Drive',
      `Disconnect Google Drive for ${currentStore.storeName}? Automatic scanning will stop until reconnected.`,
      { confirmLabel: 'Disconnect', danger: true }
    );
    if (!ok) return;
    try {
      await documentAiApi.disconnectDrive(currentStore.storeID);
      await loadAll();
    } catch (err) {
      await dialogPane.showError('Disconnect failed', err);
    }
  };

  const handleTestZ = async () => {
    if (!currentStore) return;
    setZTesting(true);
    setZError(null);
    setZResult(null);
    try {
      const res = await zDataApi.testConnection(currentStore.storeID);
      setZResult(res);
    } catch (err) {
      setZError(err instanceof Error ? err.message : 'Unable to reach Z forwarder');
    } finally {
      setZTesting(false);
    }
  };

  const openFolderPickerDialog = () => {
    if (!currentStore) return;
    const storeId = currentStore.storeID;
    dialogPane.showBlank((close) => {
      function FolderPickerBody() {
        const [pathStack, setPathStack] = useState<Array<{ id?: string; name: string }>>([
          { name: 'My Drive' },
        ]);
        const [folders, setFolders] = useState<DriveFolder[]>([]);
        const [selectedBrowseId, setSelectedBrowseId] = useState<string | null>(null);
        const [watchKind, setWatchKind] = useState<FolderKind>('INVOICE');
        const [draftWatched, setDraftWatched] = useState<WatchFolderInput[]>(
          watchFolders.map((w) => ({ folderId: w.folderId, folderName: w.folderName, kind: w.kind }))
        );
        const [selectedWatchedIdx, setSelectedWatchedIdx] = useState<number | null>(null);
        const [busy, setBusy] = useState(false);

        const currentParentId = pathStack[pathStack.length - 1]?.id;

        useEffect(() => {
          setBusy(true);
          documentAiApi
            .listDriveFolders(storeId, currentParentId)
            .then((list) => {
              setFolders(list);
              setSelectedBrowseId(null);
            })
            .catch((err) => dialogPane.showError('Failed to list Drive folders', err))
            .finally(() => setBusy(false));
        }, [currentParentId]);

        const selectedFolder = folders.find((f) => f.id === selectedBrowseId) || null;

        return (
          <div style={{ width: 'min(650px, 100%)', display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 10 }}>
            <h3 style={{ margin: 0, fontSize: 17, color: 'var(--alpha-text-dark)' }}>Google Drive watched folders</h3>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                style={{ height: 30, padding: '0 10px' }}
                disabled={pathStack.length <= 1}
                onClick={() => setPathStack((s) => s.slice(0, -1))}
              >
                &lsaquo; Back
              </button>
              <span style={{ fontSize: 13, color: 'var(--alpha-text)' }}>
                {pathStack.map((p) => p.name).join(' / ')}
              </span>
              {busy && <span className="mfx-spinner" />}
            </div>

            <div style={{ border: '1px solid var(--alpha-border)', borderRadius: 6, height: 220, overflowY: 'auto', background: 'var(--alpha-input-bg)' }}>
              {folders.length === 0 ? (
                <div className="fx-table-empty">No subfolders found</div>
              ) : (
                folders.map((f) => (
                  <div
                    key={f.id}
                    onClick={() => setSelectedBrowseId(f.id)}
                    onDoubleClick={() => setPathStack((s) => [...s, { id: f.id, name: f.name }])}
                    style={{
                      padding: '8px 12px',
                      cursor: 'pointer',
                      fontSize: 13,
                      background: selectedBrowseId === f.id ? 'var(--alpha-primary-tint)' : 'transparent',
                      color: selectedBrowseId === f.id ? 'var(--alpha-primary-text)' : 'var(--alpha-text-dark)',
                      borderBottom: '1px solid var(--alpha-border-subtle)',
                    }}
                  >
                    &#128193; {f.name}
                  </div>
                ))
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                disabled={!selectedFolder}
                onClick={() => {
                  if (selectedFolder) setPathStack((s) => [...s, { id: selectedFolder.id, name: selectedFolder.name }]);
                }}
              >
                Open folder
              </button>
              <select
                value={watchKind}
                onChange={(e) => setWatchKind(e.target.value as FolderKind)}
                style={{ height: 36, maxWidth: '100%', borderRadius: 5, border: '1px solid var(--alpha-border)', padding: '0 10px', background: 'var(--alpha-input-bg)', color: 'var(--alpha-text-dark)' }}
              >
                <option value="INVOICE">MARKED_OFF invoice folder</option>
                <option value="STATEMENT">Statement folder</option>
              </select>
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                disabled={!selectedFolder}
                onClick={() => {
                  if (!selectedFolder) return;
                  if (draftWatched.some((w) => w.folderId === selectedFolder.id && w.kind === watchKind)) return;
                  setDraftWatched((prev) => [
                    ...prev,
                    { folderId: selectedFolder.id, folderName: selectedFolder.name, kind: watchKind },
                  ]);
                }}
              >
                Watch selected folder
              </button>
            </div>

            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>Watched folders</div>
            <div style={{ border: '1px solid var(--alpha-border)', borderRadius: 6, height: 140, overflowY: 'auto', background: 'var(--alpha-input-bg)' }}>
              {draftWatched.length === 0 ? (
                <div className="fx-table-empty">No folders selected</div>
              ) : (
                draftWatched.map((w, idx) => (
                  <div
                    key={`${w.folderId}-${w.kind}`}
                    className="fx-settings-list-row"
                    onClick={() => setSelectedWatchedIdx(idx)}
                    style={{
                      padding: '8px 12px',
                      cursor: 'pointer',
                      fontSize: 13,
                      background: selectedWatchedIdx === idx ? 'var(--alpha-primary-tint)' : 'transparent',
                      color: 'var(--alpha-text-dark)',
                    }}
                  >
                    <span>{w.folderName}</span>
                    <span style={{ fontSize: 11.5, color: 'var(--alpha-text)' }}>
                      {w.kind === 'INVOICE' ? 'MARKED_OFF invoice folder' : 'Statement folder'}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="fx-settings-modal-footer">
              <button
                type="button"
                className="mfx-btn mfx-btn-danger-outline"
                disabled={selectedWatchedIdx === null}
                onClick={() => {
                  if (selectedWatchedIdx === null) return;
                  setDraftWatched((prev) => prev.filter((_, i) => i !== selectedWatchedIdx));
                  setSelectedWatchedIdx(null);
                }}
              >
                Remove selected
              </button>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="mfx-btn mfx-btn-outline" onClick={close}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="mfx-btn mfx-btn-primary"
                  onClick={async () => {
                    try {
                      const saved = await documentAiApi.saveWatchFolders(storeId, draftWatched);
                      setWatchFolders(saved);
                      close();
                    } catch (err) {
                      await dialogPane.showError('Failed to save watched folders', err);
                    }
                  }}
                >
                  Save folders
                </button>
              </div>
            </div>
          </div>
        );
      }
      return <FolderPickerBody />;
    });
  };

  const handleSaveSchedule = async () => {
    if (!currentStore) return;
    const valNum = Number(intervalVal);
    const err = validateScanInterval(valNum, intervalUnit);
    if (err) {
      setSchedError(err);
      return;
    }
    setSchedError(null);
    setSavingSched(true);
    try {
      const updated = await documentAiApi.saveSchedule(currentStore.storeID, {
        enabled: schedEnabled,
        intervalMinutes: intervalToMinutes(valNum, intervalUnit),
      });
      setSchedule(updated);
      await dialogPane.showInfo('Schedule saved', 'Automatic scanning schedule updated.');
    } catch (e) {
      setSchedError(e instanceof Error ? e.message : 'Unable to save schedule');
    } finally {
      setSavingSched(false);
    }
  };

  return (
    <div className="fx-settings-page">
      <div className="fx-settings-inner">
        {/* Header matching 16-settings.png */}
        <div className="fx-settings-header">
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--alpha-primary-text)', letterSpacing: '0.06em' }}>
              APP SETTINGS
            </div>
            <h1 style={{ margin: '4px 0', fontSize: 26, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
              Google Drive document scanning
            </h1>
            <div style={{ fontSize: 13.5, color: 'var(--alpha-text)' }}>
              Configure the source account, watched folders, and automatic schedule for the selected store.
            </div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--alpha-primary-text)', marginTop: 10 }}>
              {currentStore ? currentStore.storeName : 'Selected store'}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {loading && <span className="mfx-spinner" />}
            <button type="button" className="mfx-btn mfx-btn-outline" onClick={loadAll}>
              Refresh
            </button>
          </div>
        </div>

        {/* Card 1: Google account */}
        <section className="fx-settings-card">
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>Google account</h2>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--alpha-text)' }}>
            Authorization is saved per store in Alpha API. It grants the background scanner permission to read, rename, move, and trash source PDFs while nobody has the app open.
          </p>
          <div style={{ fontSize: 13.5, color: 'var(--alpha-text-dark)' }}>
            Connection{' '}
            <strong style={{ color: driveStatus?.connected ? 'var(--alpha-success-text)' : 'var(--alpha-text)' }}>
              {loading && !driveStatus
                ? 'Loading...'
                : driveStatus?.connected
                  ? 'Connected'
                  : 'Not connected'}
            </strong>
          </div>
          <div style={{ fontSize: 13.5, color: 'var(--alpha-text-dark)' }}>
            Account <strong>{driveStatus?.account || '—'}</strong>
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--alpha-text)' }}>
            {driveStatus?.scannerConfigured
              ? 'Gemini document extraction is configured on Alpha API.'
              : 'Gemini document extraction is not configured on Alpha API.'}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
            <button
              type="button"
              className="mfx-btn mfx-btn-primary"
              disabled={!driveStatus?.configured}
              onClick={handleConnectDrive}
            >
              {driveStatus?.connected ? 'Reconnect account' : 'Connect Google Drive'}
            </button>
            {authUrl && (
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                onClick={() => navigator.clipboard.writeText(authUrl)}
              >
                Copy authorization link
              </button>
            )}
            <button
              type="button"
              className="mfx-btn mfx-btn-danger-outline"
              disabled={!driveStatus?.connected}
              onClick={handleDisconnectDrive}
            >
              Disconnect
            </button>
          </div>
        </section>

        {/* Card 2: Pharmacy data connection */}
        <section className="fx-settings-card">
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>Pharmacy data connection</h2>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--alpha-text)' }}>
            Run a read-only end-to-end check through Alpha API, the Z forwarder, and the pharmacy SQL Server.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="mfx-btn mfx-btn-primary"
              disabled={!config.zLiveEnabled || zTesting}
              onClick={handleTestZ}
            >
              {zTesting ? 'Testing...' : 'Test Z connection'}
            </button>
            {!config.zLiveEnabled && (
              <span style={{ fontSize: 13, color: 'var(--alpha-text)' }}>Disabled in this installation</span>
            )}
            {zResult && (
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color:
                    zResult.agentConnected && zResult.sqlQuerySucceeded
                      ? 'var(--alpha-success-text)'
                      : zResult.agentConnected
                        ? 'var(--alpha-warning-text)'
                        : 'var(--alpha-danger-text)',
                }}
              >
                {zResult.message} ({zResult.rowCount} rows in {zResult.elapsedMs}ms)
              </span>
            )}
            {zError && <span style={{ fontSize: 13, color: 'var(--alpha-danger-text)' }}>{zError}</span>}
          </div>
        </section>

        {/* Card 3: Watched folders */}
        <section className="fx-settings-card">
          <div className="fx-settings-card-header">
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>Watched folders</h2>
            <button
              type="button"
              className="mfx-btn mfx-btn-outline"
              disabled={!driveStatus?.connected}
              onClick={openFolderPickerDialog}
            >
              Configure folders
            </button>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--alpha-text)' }}>
            Invoice folders accept direct-child PDFs containing MARKED_OFF in the filename. Statement folders accept every direct-child PDF.
          </p>
          <div
            style={{
              border: '1px solid var(--alpha-border-light)',
              borderRadius: 6,
              height: 150,
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
              padding: 8,
              background: 'var(--alpha-input-bg)',
            }}
          >
            {watchFolders.length === 0 ? (
              <div className="fx-table-empty">No watched folders configured for this store.</div>
            ) : (
              watchFolders.map((wf) => (
                <div
                  key={wf.id}
                  className="fx-settings-list-row"
                >
                  <span style={{ color: 'var(--alpha-text-dark)', fontWeight: 500 }}>{wf.folderName}</span>
                  <span style={{ color: 'var(--alpha-text)', fontSize: 12.5 }}>
                    {wf.kind === 'INVOICE' ? 'MARKED_OFF invoice folder' : 'Statement folder'}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Card 4: Automatic scanning */}
        <section className="fx-settings-card" style={{ gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>Automatic scanning</h2>
          <label className="mfx-checkbox">
            <input
              type="checkbox"
              checked={schedEnabled}
              onChange={(e) => setSchedEnabled(e.target.checked)}
            />
            <span>Enable automatic scans</span>
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13.5, color: 'var(--alpha-text-dark)' }}>Every</span>
            <input
              type="number"
              min={1}
              value={intervalVal}
              onChange={(e) => setIntervalVal(e.target.value)}
              style={{
                width: 84,
                height: 36,
                border: '1px solid var(--alpha-border)',
                borderRadius: 5,
                padding: '0 10px',
                background: 'var(--alpha-input-bg)',
                color: 'var(--alpha-text-dark)',
              }}
            />
            <select
              value={intervalUnit}
              onChange={(e) => setIntervalUnit(e.target.value as ScanIntervalUnit)}
              style={{
                height: 36,
                border: '1px solid var(--alpha-border)',
                borderRadius: 5,
                padding: '0 10px',
                background: 'var(--alpha-input-bg)',
                color: 'var(--alpha-text-dark)',
              }}
            >
              <option value="MINUTES">minutes</option>
              <option value="HOURS">hours</option>
              <option value="DAYS">days</option>
            </select>
            <button
              type="button"
              className="mfx-btn mfx-btn-primary"
              disabled={savingSched}
              onClick={handleSaveSchedule}
            >
              {savingSched ? 'Saving...' : 'Save schedule'}
            </button>
          </div>
          {schedError && <div style={{ color: 'var(--alpha-danger-text)', fontSize: 13 }}>{schedError}</div>}
          {schedule && (
            <div style={{ fontSize: 12.5, color: 'var(--alpha-text)', display: 'flex', gap: 20, flexWrap: 'wrap' }}>
              <span>Next scan: {schedule.nextRunAt ? new Date(schedule.nextRunAt).toLocaleString() : 'Not scheduled'}</span>
              <span>Last scan: {schedule.lastRunAt ? new Date(schedule.lastRunAt).toLocaleString() : 'Never'}</span>
              {schedule.lastError && <span style={{ color: 'var(--alpha-danger-text)' }}>Last error: {schedule.lastError}</span>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
