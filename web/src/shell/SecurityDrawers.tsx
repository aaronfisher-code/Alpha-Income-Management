import React, { useCallback, useEffect, useState } from 'react';
import { authApi } from '../api/services';
import { createBrowserPasskey, isWebAuthnSupported } from '../api/webauthn';
import { useAuth } from './AuthContext';
import type {
  PasskeyInviteCreated,
  PasskeySummary,
  ShopFallbackCreated,
  ShopFallbackSummary,
  UserPasskeyAdminInfo,
} from '../types/domain';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function MyPasskeysModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { config } = useAuth();
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await authApi.getMyPasskeys();
      setPasskeys(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load passkeys.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setStatus('');
      load();
    }
  }, [open, load]);

  if (!open) return null;

  const handleAddPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adding) return;
    setError('');
    setStatus('');

    if (!isWebAuthnSupported()) {
      setError('This browser does not support Passkeys.');
      return;
    }

    setAdding(true);
    try {
      const label = deviceName.trim() || 'My Device';
      const opts = await authApi.passkeyRegisterOptions({ deviceName: label });
      const cred = await createBrowserPasskey(opts.publicKey);
      const res = await authApi.passkeyRegisterVerify({
        challengeId: opts.challengeId,
        credential: cred,
        deviceName: label,
      });
      setDeviceName('');
      setStatus(`Added Passkey "${res.passkey.deviceName}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add passkey.');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (pk: PasskeySummary) => {
    setError('');
    setStatus('');
    try {
      await authApi.deletePasskey(pk.id);
      setStatus(`Removed Passkey "${pk.deviceName}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove passkey.');
    }
  };

  return (
    <div className="fx-dialog-backdrop" role="dialog" aria-modal="true" aria-label="My Passkeys">
      <div className="fx-dialog-box" style={{ width: 'min(520px, 100%)' }}>
        <div className="fx-dialog-header">
          <h3>My Passkeys</h3>
          <button type="button" className="mfx-btn-subtle" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </div>
        <div className="fx-dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {config.isShopDevice && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 6,
                background: 'var(--alpha-warning-bg)',
                border: '1px solid var(--alpha-warning-border)',
                color: 'var(--alpha-warning-text)',
                fontSize: 12.5,
                lineHeight: 1.45,
              }}
            >
              You are on a shared shop computer. Avoid saving a local Windows Hello Passkey on a counter PC — enroll
              Passkeys on your personal phone/laptop or a removable USB security key instead.
            </div>
          )}

          <form onSubmit={handleAddPasskey} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              placeholder="New device name (e.g. Owner iPhone)"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              disabled={adding}
              style={{
                flex: '1 1 180px',
                minWidth: 0,
                border: '1px solid var(--alpha-border)',
                borderRadius: 5,
                padding: '8px 10px',
                fontSize: 13.5,
                background: 'var(--alpha-input-bg)',
                color: 'var(--alpha-text-dark)',
              }}
            />
            <button
              type="submit"
              className="mfx-btn mfx-btn-primary"
              disabled={adding}
              style={{ whiteSpace: 'nowrap' }}
            >
              {adding ? 'Adding...' : 'Add Passkey'}
            </button>
          </form>

          {error && <div style={{ color: 'var(--alpha-danger-text)', fontSize: 13 }}>{error}</div>}
          {status && <div style={{ color: 'var(--alpha-success-text)', fontSize: 13, fontWeight: 500 }}>{status}</div>}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 260, overflowY: 'auto' }}>
            {loading ? (
              <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>Loading passkeys...</div>
            ) : passkeys.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>
                No passkeys registered on your account yet.
              </div>
            ) : (
              passkeys.map((pk) => (
                <div
                  key={pk.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 6,
                    border: '1px solid var(--alpha-border-light)',
                    background: 'var(--alpha-surface-subtle)',
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--alpha-text-dark)', wordBreak: 'break-word' }}>{pk.deviceName}</div>
                    <div style={{ fontSize: 12, color: 'var(--alpha-text)' }}>
                      Added {formatDateTime(pk.createdAt)} &middot; Last used {formatDateTime(pk.lastUsedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="mfx-btn mfx-btn-danger-outline"
                    style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                    onClick={() => handleDelete(pk)}
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
        <div className="fx-dialog-footer">
          <button type="button" className="mfx-btn mfx-btn-outline" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export function ShopFallbackModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [fallbacks, setFallbacks] = useState<ShopFallbackSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState('Front Counter PC Emergency');
  const [durationHours, setDurationHours] = useState('24');
  const [created, setCreated] = useState<ShopFallbackCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await authApi.listShopFallbacks();
      setFallbacks(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load temporary shop overrides.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setCreated(null);
      setCopied(false);
      load();
    }
  }, [open, load]);

  if (!open) return null;

  const fallbackUrl = created
    ? `${window.location.origin}/shop-fallback?token=${encodeURIComponent(created.token)}`
    : '';

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setError('');
    setCreating(true);
    setCopied(false);
    try {
      const res = await authApi.createShopFallback({
        label: label.trim() || 'Temporary Shop PC Override',
        durationHours: Math.max(1, Math.min(72, Number(durationHours) || 24)),
      });
      setCreated(res);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create temporary override.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenHash: string) => {
    setError('');
    try {
      await authApi.revokeShopFallback(tokenHash);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke override.');
    }
  };

  return (
    <div className="fx-dialog-backdrop" role="dialog" aria-modal="true" aria-label="Temporary Shop PC Override">
      <div className="fx-dialog-box" style={{ width: 'min(560px, 100%)' }}>
        <div className="fx-dialog-header">
          <h3>Temporary Shop PC Override (Remote Triage)</h3>
          <button type="button" className="mfx-btn-subtle" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </div>
        <div className="fx-dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 13, color: 'var(--alpha-text)', lineHeight: 1.5 }}>
            If a counter PC&apos;s mTLS client certificate fails mid-shift, create a short-lived authorization link from
            home. Opening the link on that shop PC unlocks password login for the chosen duration.
          </div>

          <form onSubmit={handleCreate} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Label (e.g. Counter PC 2)"
              style={{
                flex: '1 1 180px',
                minWidth: 0,
                border: '1px solid var(--alpha-border)',
                borderRadius: 5,
                padding: '8px 10px',
                fontSize: 13.5,
                background: 'var(--alpha-input-bg)',
                color: 'var(--alpha-text-dark)',
              }}
            />
            <select
              value={durationHours}
              onChange={(e) => setDurationHours(e.target.value)}
              style={{
                height: 36,
                borderRadius: 5,
                border: '1px solid var(--alpha-border)',
                padding: '0 8px',
                fontSize: 13,
                background: 'var(--alpha-input-bg)',
                color: 'var(--alpha-text-dark)',
              }}
            >
              <option value="2">2 hours</option>
              <option value="8">8 hours</option>
              <option value="24">24 hours</option>
              <option value="72">72 hours</option>
            </select>
            <button type="submit" className="mfx-btn mfx-btn-primary" disabled={creating}>
              {creating ? 'Creating...' : 'Create Link'}
            </button>
          </form>

          {created && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 6,
                background: 'var(--alpha-success-bg)',
                border: '1px solid var(--alpha-success-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--alpha-success-text)' }}>
                Shop authorization link created (expires {formatDateTime(created.expiresAt)}):
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  readOnly
                  value={fallbackUrl}
                  data-testid="shop-fallback-url"
                  style={{
                    flex: '1 1 180px',
                    minWidth: 0,
                    fontSize: 12,
                    padding: '6px 8px',
                    borderRadius: 4,
                    border: '1px solid var(--alpha-primary-border)',
                    background: 'var(--alpha-input-bg)',
                    color: 'var(--alpha-text-dark)',
                  }}
                />
                <button
                  type="button"
                  className="mfx-btn mfx-btn-outline-primary"
                  style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                  onClick={async () => {
                    const ok = await copyText(fallbackUrl);
                    setCopied(ok);
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          {error && <div style={{ color: 'var(--alpha-danger-text)', fontSize: 13 }}>{error}</div>}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 220, overflowY: 'auto' }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--alpha-heading)' }}>Active Overrides</div>
            {loading ? (
              <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>Loading...</div>
            ) : fallbacks.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--alpha-text)' }}>No active temporary overrides.</div>
            ) : (
              fallbacks.map((fb) => (
                <div
                  key={fb.tokenHash}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 10,
                    padding: '9px 12px',
                    borderRadius: 6,
                    border: '1px solid var(--alpha-border-light)',
                    background: 'var(--alpha-surface-subtle)',
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                    <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--alpha-text-dark)', wordBreak: 'break-word' }}>{fb.label}</div>
                    <div style={{ fontSize: 12, color: 'var(--alpha-text)' }}>
                      Expires {formatDateTime(fb.expiresAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="mfx-btn mfx-btn-danger-outline"
                    style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                    onClick={() => handleRevoke(fb.tokenHash)}
                  >
                    Revoke
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
        <div className="fx-dialog-footer">
          <button type="button" className="mfx-btn mfx-btn-outline" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export function UserPasskeyAdminSection({
  userId,
  username,
}: {
  userId: number;
  username: string;
}) {
  const [info, setInfo] = useState<UserPasskeyAdminInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [deviceLabel, setDeviceLabel] = useState(`${username}'s Device`);
  const [expiresInMinutes, setExpiresInMinutes] = useState('30');
  const [createdInvite, setCreatedInvite] = useState<PasskeyInviteCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await authApi.getUserPasskeys(userId);
      setInfo(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load passkey info.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    setCreatedInvite(null);
    setMessage('');
    setDeviceLabel(`${username}'s Device`);
    load();
  }, [userId, username, load]);

  const inviteUrl = createdInvite
    ? `${window.location.origin}/enroll?token=${encodeURIComponent(createdInvite.token)}`
    : '';

  const handleCreateInvite = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    setCopied(false);
    try {
      const res = await authApi.createInvite({
        userId,
        deviceLabel: deviceLabel.trim() || `${username}'s Device`,
        expiresInMinutes: Number(expiresInMinutes) || 30,
      });
      setCreatedInvite(res);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRequirePasskey = async (checked: boolean) => {
    setBusy(true);
    setError('');
    try {
      await authApi.updateUserAuthSettings(userId, checked);
      setInfo((prev) => (prev ? { ...prev, requirePasskeyAlways: checked } : prev));
      setMessage(
        checked
          ? 'Passkey is now required for this account even on shop computers.'
          : 'Password sign-in is allowed on authorized shop computers.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update security setting.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePasskey = async (id: number) => {
    setBusy(true);
    setError('');
    try {
      await authApi.deletePasskey(id);
      setMessage('Passkey revoked.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke passkey.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSessions = async () => {
    setBusy(true);
    setError('');
    try {
      await authApi.revokeUserSessions(userId);
      setMessage(`Signed out all active web sessions for ${username}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke sessions.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        border: '1px solid var(--alpha-primary-border)',
        borderRadius: 8,
        padding: 12,
        background: 'var(--alpha-surface-subtle)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
        Web Security &amp; Passkeys ({info?.passkeys.length ?? 0})
      </div>

      {loading && <div style={{ fontSize: 12, color: 'var(--alpha-text)' }}>Loading passkeys...</div>}

      {info && (
        <>
          <label className="mfx-checkbox" style={{ fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={info.requirePasskeyAlways}
              disabled={busy}
              onChange={(e) => handleToggleRequirePasskey(e.target.checked)}
            />
            <span>Require Passkey even on authorized shop PCs</span>
          </label>

          {info.passkeys.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {info.passkeys.map((pk) => (
                <div
                  key={pk.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                    background: 'var(--alpha-surface)',
                    border: '1px solid var(--alpha-border-light)',
                    borderRadius: 5,
                    padding: '6px 8px',
                    fontSize: 12,
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 160px' }}>
                    <div style={{ fontWeight: 600, color: 'var(--alpha-text-dark)', wordBreak: 'break-word' }}>{pk.deviceName}</div>
                    <div style={{ color: 'var(--alpha-text)', fontSize: 11 }}>
                      Last used: {formatDateTime(pk.lastUsedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="mfx-btn mfx-btn-danger-outline"
                    style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                    disabled={busy}
                    onClick={() => handleDeletePasskey(pk.id)}
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--alpha-text)' }}>
              No remote Passkeys registered yet. Create an invite link below for remote access.
            </div>
          )}

          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="text"
              value={deviceLabel}
              onChange={(e) => setDeviceLabel(e.target.value)}
              placeholder="Device label"
              style={{
                flex: '1 1 140px',
                minWidth: 0,
                border: '1px solid var(--alpha-border)',
                borderRadius: 5,
                padding: '6px 8px',
                fontSize: 12.5,
                background: 'var(--alpha-input-bg)',
                color: 'var(--alpha-text-dark)',
              }}
            />
            <select
              value={expiresInMinutes}
              onChange={(e) => setExpiresInMinutes(e.target.value)}
              style={{
                height: 31,
                borderRadius: 5,
                border: '1px solid var(--alpha-border)',
                fontSize: 12,
                padding: '0 6px',
                background: 'var(--alpha-input-bg)',
                color: 'var(--alpha-text-dark)',
              }}
            >
              <option value="15">15m</option>
              <option value="30">30m</option>
              <option value="120">2h</option>
              <option value="1440">24h</option>
            </select>
          </div>

          <button
            type="button"
            className="mfx-btn mfx-btn-outline-primary"
            disabled={busy}
            data-testid="create-passkey-invite-btn"
            style={{ height: 34, fontSize: 12.5 }}
            onClick={handleCreateInvite}
          >
            Generate One-Time Passkey Invite Link
          </button>

          {createdInvite && (
            <div
              style={{
                padding: 8,
                borderRadius: 5,
                background: 'var(--alpha-success-bg)',
                border: '1px solid var(--alpha-success-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--alpha-success-text)' }}>
                Send this one-time link to enroll {createdInvite.displayName}:
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  readOnly
                  value={inviteUrl}
                  data-testid="passkey-invite-url"
                  style={{
                    flex: '1 1 140px',
                    minWidth: 0,
                    fontSize: 11.5,
                    padding: '5px 7px',
                    borderRadius: 4,
                    border: '1px solid var(--alpha-success-border)',
                    background: 'var(--alpha-input-bg)',
                    color: 'var(--alpha-text-dark)',
                  }}
                />
                <button
                  type="button"
                  className="mfx-btn mfx-btn-outline"
                  style={{ height: 28, padding: '0 8px', fontSize: 11.5 }}
                  onClick={async () => {
                    const ok = await copyText(inviteUrl);
                    setCopied(ok);
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            className="mfx-btn mfx-btn-danger-outline"
            disabled={busy}
            style={{ height: 32, fontSize: 12 }}
            onClick={handleRevokeSessions}
          >
            Sign Out All Active Web Sessions
          </button>
        </>
      )}

      {message && <div style={{ fontSize: 12, color: 'var(--alpha-success-text)' }}>{message}</div>}
      {error && <div style={{ fontSize: 12, color: 'var(--alpha-danger-text)' }}>{error}</div>}
    </div>
  );
}
