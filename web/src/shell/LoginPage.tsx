import React, { useState } from 'react';
import { authApi, userApi } from '../api/services';
import { getBrowserPasskeyAssertion, isWebAuthnSupported } from '../api/webauthn';
import { useAuth } from './AuthContext';
import type { User } from '../types/domain';

/**
 * Exact web counterpart of LogIn.fxml + LogController.java + LogIn.css
 * verified against web/visual-baseline/javafx/01-login.png.
 *
 * Security policy:
 * - Recognized shop computer (mTLS client cert or active temporary fallback):
 *   enables direct username + password sign-in (and optional Passkey sign-in).
 * - Unrecognized / remote device:
 *   hides password login and requires Passkey (WebAuthn) sign-in.
 */
export function LoginPage() {
  const { completeLogin, config, configLoaded } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [setupUser, setSetupUser] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const allowPassword = config.mockMode ? true : Boolean(config.allowPasswordLogin);
  const showPasskeyOption = Boolean(config.passkeyEnabled) && !config.mockMode;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !allowPassword) return;
    setError('');

    const uname = username.trim();
    if (!uname) {
      setError('Please enter your username.');
      return;
    }

    setLoading(true);
    try {
      if (setupUser) {
        if (!password) {
          setError('Please enter a new password.');
          return;
        }
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          return;
        }
        await userApi.setPassword(setupUser.userID, password);
        const verified = await userApi.verifyPassword(setupUser.username, password);
        if (!verified) {
          setError('Unable to verify newly created password.');
          return;
        }
        await completeLogin(verified);
        return;
      }

      // First check if user has null password (first-time login / password reset)
      const existing = await userApi.getByUsername(uname);
      if (existing && existing.password === null) {
        setSetupUser(existing);
        setPassword('');
        setConfirmPassword('');
        return;
      }

      const verified = await userApi.verifyPassword(uname, password);
      if (!verified) {
        setError('Invalid username or password.');
        return;
      }
      if (verified.inactiveDate) {
        setError('This account is inactive. Please contact your administrator.');
        return;
      }
      await completeLogin(verified);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasskeySignIn = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;
    setError('');

    if (!isWebAuthnSupported()) {
      setError('This browser does not support Passkeys. Please use a modern Chrome, Safari, Edge, or Firefox browser.');
      return;
    }

    setLoading(true);
    try {
      const envelope = await authApi.passkeyLoginOptions(username.trim() || undefined);
      const assertion = await getBrowserPasskeyAssertion(envelope.publicKey);
      const verifiedUser = await authApi.passkeyLoginVerify(envelope.challengeId, assertion);
      if (!verifiedUser) {
        setError('Passkey verification did not return a user.');
        return;
      }
      await completeLogin(verifiedUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in with Passkey.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        background: '#ffffff',
      }}
    >
      {/* Left panel: LOGIN BG.jpg + bottom-left Alpha logo */}
      <div
        className="login-bg-panel"
        style={{
          flex: 1,
          position: 'relative',
          backgroundImage: 'url("/images/LOGIN BG.jpg")',
          backgroundSize: 'cover',
          backgroundPosition: 'left bottom',
          display: 'flex',
          alignItems: 'flex-end',
          padding: '20px',
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
          <img
            src="/images/alpha logo.png"
            alt="Alpha logo"
            style={{ width: 55, height: 'auto' }}
          />
          <span
            style={{
              fontWeight: 600,
              fontSize: 27,
              color: '#52d8ef',
              letterSpacing: '0.01em',
            }}
          >
            Alpha
          </span>
        </div>
      </div>

      {/* Right white panel: maxWidth 639px, padding 0 75px matching LogIn.fxml */}
      <div
        style={{
          width: '100%',
          maxWidth: 639,
          background: '#ffffff',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '40px 75px',
          flexShrink: 0,
        }}
      >
        {!configLoaded ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h1 style={{ margin: 0, fontSize: 27, fontWeight: 500, color: '#5e5873' }}>
              Welcome to Alpha! 👋
            </h1>
            <p style={{ margin: 0, fontSize: 15, color: '#6e6b7b' }}>Checking device authorization...</p>
            <div className="mfx-progress-bar" />
          </div>
        ) : allowPassword ? (
          <form onSubmit={handlePasswordSubmit} style={{ display: 'flex', flexDirection: 'column' }}>
            {!config.mockMode && (
              <div
                data-testid="shop-device-badge"
                style={{
                  alignSelf: 'flex-start',
                  marginBottom: 14,
                  padding: '4px 10px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 600,
                  background: config.shopAuthMethod === 'fallback' ? '#FFF4E5' : '#E8F7EE',
                  color: config.shopAuthMethod === 'fallback' ? '#9A5B00' : '#1B7A43',
                  border:
                    config.shopAuthMethod === 'fallback'
                      ? '1px solid #FFD599'
                      : '1px solid #BCE5CC',
                }}
              >
                {config.shopAuthMethod === 'fallback'
                  ? `Temporary Shop Access · ${config.shopDeviceLabel || 'Override active'}`
                  : `Authorized Shop Computer${config.shopDeviceLabel ? ` · ${config.shopDeviceLabel}` : ''}`}
              </div>
            )}

            <h1
              style={{
                margin: '0 0 15px 0',
                fontSize: 27,
                fontWeight: 500,
                color: '#5e5873',
              }}
            >
              Welcome to Alpha! 👋
            </h1>
            <p
              style={{
                margin: '0 0 25px 0',
                fontSize: 16,
                fontWeight: 400,
                color: '#6e6b7b',
              }}
            >
              {setupUser
                ? `Set a new password for ${setupUser.username}`
                : 'Enter your details below to sign in'}
            </p>

            <label
              htmlFor="login-username"
              style={{ fontSize: 14, color: '#5e5873', marginBottom: 4 }}
            >
              Username
            </label>
            <input
              id="login-username"
              type="text"
              autoFocus
              autoComplete="username"
              disabled={Boolean(setupUser) || loading}
              placeholder="Enter your username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={{
                background: '#ffffff',
                border: '1px solid #B2BAC9',
                borderRadius: 5,
                padding: '10px 12px',
                fontSize: 17,
                color: '#6e6b7b',
                marginBottom: 12,
                outline: 'none',
              }}
            />

            <label
              htmlFor="login-password"
              style={{ fontSize: 14, color: '#5e5873', marginBottom: 4 }}
            >
              {setupUser ? 'New Password' : 'Password'}
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="off"
              disabled={loading}
              placeholder={setupUser ? 'Enter your new password' : 'Enter your password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{
                background: '#ffffff',
                border: '1px solid #B2BAC9',
                borderRadius: 5,
                padding: '10px 12px',
                fontSize: 17,
                color: '#6e6b7b',
                marginBottom: 12,
                outline: 'none',
              }}
            />

            {/* Reserve matching vertical rhythm from LogIn.fxml hidden confirmPassword fields */}
            <div style={{ minHeight: 74, display: 'flex', flexDirection: 'column' }}>
              {setupUser && (
                <>
                  <label
                    htmlFor="login-confirm-password"
                    style={{ fontSize: 14, color: '#5e5873', marginBottom: 4 }}
                  >
                    Confirm Password
                  </label>
                  <input
                    id="login-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    disabled={loading}
                    placeholder="Confirm your password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    style={{
                      background: '#ffffff',
                      border: '1px solid #B2BAC9',
                      borderRadius: 5,
                      padding: '10px 12px',
                      fontSize: 17,
                      color: '#6e6b7b',
                      outline: 'none',
                    }}
                  />
                </>
              )}
            </div>

            <div
              role="alert"
              style={{
                minHeight: 20,
                marginTop: 8,
                textAlign: 'center',
                color: '#d32f2f',
                fontSize: 13,
              }}
            >
              {error}
            </div>

            <button
              type="submit"
              disabled={loading}
              style={{
                marginTop: 10,
                width: '100%',
                background: '#0F60FF',
                color: '#ffffff',
                border: 'none',
                borderRadius: 5,
                padding: '11px 16px',
                fontSize: 16,
                fontWeight: 600,
                cursor: loading ? 'wait' : 'pointer',
              }}
            >
              {setupUser ? 'Set password & Sign in' : 'Sign in'}
            </button>

            {showPasskeyOption && !setupUser && (
              <button
                type="button"
                disabled={loading}
                onClick={() => handlePasskeySignIn()}
                data-testid="passkey-signin-btn"
                style={{
                  marginTop: 10,
                  width: '100%',
                  background: '#F4F7FF',
                  color: '#0F60FF',
                  border: '1px solid #C6D8FF',
                  borderRadius: 5,
                  padding: '10px 16px',
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: loading ? 'wait' : 'pointer',
                }}
              >
                Sign in with Passkey
              </button>
            )}

            {loading && (
              <div style={{ marginTop: 10 }}>
                <div className="mfx-progress-bar" />
              </div>
            )}

            {config.mockMode && (
              <div style={{ marginTop: 18, fontSize: 12, color: '#8c8a99', textAlign: 'center' }}>
                Demo / Mock API active &middot; sign in with <strong>admin / admin</strong>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={handlePasskeySignIn} style={{ display: 'flex', flexDirection: 'column' }}>
            <div
              data-testid="remote-device-badge"
              style={{
                alignSelf: 'flex-start',
                marginBottom: 14,
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 600,
                background: '#EEF4FF',
                color: '#0F60FF',
                border: '1px solid #C6D8FF',
              }}
            >
              Remote Device &middot; Passkey Required
            </div>

            <h1
              style={{
                margin: '0 0 12px 0',
                fontSize: 27,
                fontWeight: 500,
                color: '#5e5873',
              }}
            >
              Welcome to Alpha! 👋
            </h1>
            <p
              style={{
                margin: '0 0 24px 0',
                fontSize: 15,
                lineHeight: 1.5,
                color: '#6e6b7b',
              }}
            >
              This device is not an authorized shop computer. Sign in with your registered Passkey to continue.
            </p>

            <label
              htmlFor="passkey-username"
              style={{ fontSize: 14, color: '#5e5873', marginBottom: 4 }}
            >
              Username <span style={{ color: '#9ca3af', fontWeight: 400 }}>(optional)</span>
            </label>
            <input
              id="passkey-username"
              type="text"
              autoComplete="username webauthn"
              disabled={loading}
              placeholder="Leave blank to pick any Passkey on this device"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={{
                background: '#ffffff',
                border: '1px solid #B2BAC9',
                borderRadius: 5,
                padding: '10px 12px',
                fontSize: 16,
                color: '#6e6b7b',
                marginBottom: 14,
                outline: 'none',
              }}
            />

            <div
              role="alert"
              style={{
                minHeight: 20,
                marginBottom: 8,
                textAlign: 'center',
                color: '#d32f2f',
                fontSize: 13,
              }}
            >
              {error}
            </div>

            <button
              type="submit"
              disabled={loading}
              data-testid="passkey-signin-btn"
              style={{
                width: '100%',
                background: '#0F60FF',
                color: '#ffffff',
                border: 'none',
                borderRadius: 5,
                padding: '12px 16px',
                fontSize: 16,
                fontWeight: 600,
                cursor: loading ? 'wait' : 'pointer',
              }}
            >
              {loading ? 'Waiting for Passkey...' : 'Sign in with Passkey'}
            </button>

            {loading && (
              <div style={{ marginTop: 10 }}>
                <div className="mfx-progress-bar" />
              </div>
            )}

            <div
              style={{
                marginTop: 22,
                padding: '12px 14px',
                borderRadius: 6,
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                fontSize: 13,
                lineHeight: 1.5,
                color: '#64748B',
              }}
            >
              Direct password sign-in is only enabled on mTLS-verified shop computers. Need remote access on a new
              phone or laptop? Ask an administrator for a one-time Passkey invite link.
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
