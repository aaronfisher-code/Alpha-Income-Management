import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/services';
import { createBrowserPasskey, isWebAuthnSupported } from '../api/webauthn';
import { useAuth } from './AuthContext';
import type { PasskeyInvitePreview } from '../types/domain';

export function PasskeyEnrollPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { completeLogin } = useAuth();
  const token = searchParams.get('token') || '';

  const [preview, setPreview] = useState<PasskeyInvitePreview | null>(null);
  const [deviceName, setDeviceName] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [doneMessage, setDoneMessage] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      if (!token) {
        setPreview({
          valid: false,
          reason: 'No invite token was provided in this link.',
          userId: null,
          username: null,
          displayName: null,
          deviceLabel: null,
          expiresAt: null,
        });
        setLoading(false);
        return;
      }
      try {
        const res = await authApi.previewInvite(token);
        if (!active) return;
        setPreview(res);
        setDeviceName(res.deviceLabel || 'My Device');
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to validate invite link.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const handleEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !preview?.valid) return;
    setError('');

    if (!isWebAuthnSupported()) {
      setError('This browser does not support Passkeys (WebAuthn).');
      return;
    }

    setSubmitting(true);
    try {
      const label = deviceName.trim() || preview.deviceLabel || 'My Device';
      const opts = await authApi.passkeyRegisterOptions({
        inviteToken: token,
        deviceName: label,
      });
      const cred = await createBrowserPasskey(opts.publicKey);
      const result = await authApi.passkeyRegisterVerify({
        challengeId: opts.challengeId,
        credential: cred,
        deviceName: label,
        inviteToken: token,
      });
      setDoneMessage(`Passkey "${result.passkey.deviceName}" registered! Signing you in...`);
      await completeLogin(result.user);
      navigate('/targets', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fx-auth-card-page">
      <div className="fx-auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
          <img src="/images/alpha logo.png" alt="Alpha" style={{ width: 38 }} />
          <span style={{ fontSize: 21, fontWeight: 600, color: 'var(--alpha-heading)' }}>Alpha Passkey Setup</span>
        </div>

        {loading ? (
          <div style={{ color: 'var(--alpha-text)', fontSize: 14 }}>Checking your invite link...</div>
        ) : !preview?.valid ? (
          <div>
            <div
              role="alert"
              style={{
                padding: '12px 14px',
                borderRadius: 6,
                background: 'var(--alpha-danger-bg)',
                border: '1px solid var(--alpha-danger-border)',
                color: 'var(--alpha-danger-dark)',
                fontSize: 14,
                marginBottom: 18,
              }}
            >
              {error || preview?.reason || 'This invite link is no longer valid.'}
            </div>
            <button
              type="button"
              onClick={() => navigate('/', { replace: true })}
              className="mfx-btn mfx-btn-primary"
              style={{ width: '100%' }}
            >
              Back to Sign In
            </button>
          </div>
        ) : (
          <form onSubmit={handleEnroll} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 15, color: 'var(--alpha-heading)', lineHeight: 1.5 }}>
              Welcome, <strong>{preview.displayName}</strong> (<code>{preview.username}</code>). Create a Passkey on
              this device using Face ID, Touch ID, Windows Hello, or a security key.
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="enroll-device-name" style={{ fontSize: 13, fontWeight: 600, color: 'var(--alpha-heading)' }}>
                Device Name
              </label>
              <input
                id="enroll-device-name"
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                disabled={submitting}
                placeholder="e.g. Owner iPhone or Home Laptop"
                style={{
                  border: '1px solid var(--alpha-border-input)',
                  borderRadius: 5,
                  padding: '10px 12px',
                  fontSize: 15,
                  background: 'var(--alpha-input-bg)',
                  color: 'var(--alpha-text-dark)',
                }}
              />
            </div>

            {error && (
              <div role="alert" style={{ color: 'var(--alpha-danger-text)', fontSize: 13 }}>
                {error}
              </div>
            )}
            {doneMessage && (
              <div style={{ color: 'var(--alpha-success-text)', fontSize: 13, fontWeight: 600 }}>{doneMessage}</div>
            )}

            <button
              type="submit"
              disabled={submitting}
              data-testid="enroll-passkey-btn"
              style={{
                background: 'var(--alpha-primary)',
                color: '#ffffff',
                border: 'none',
                borderRadius: 5,
                padding: '12px 16px',
                fontSize: 15,
                fontWeight: 600,
                cursor: submitting ? 'wait' : 'pointer',
              }}
            >
              {submitting ? 'Creating Passkey...' : 'Create Passkey on this device'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
