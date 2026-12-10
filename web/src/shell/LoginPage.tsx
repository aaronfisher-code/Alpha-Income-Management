import React, { useState } from 'react';
import { authApi, userApi } from '../api/services';
import { getBrowserPasskeyAssertion, isWebAuthnSupported } from '../api/webauthn';
import { useAuth } from './AuthContext';
import { useTheme } from './ThemeContext';
import { FxIcon } from '../components/fx/Icons';
import type { User } from '../types/domain';

/**
 * Modern Liquid Glass sign-in experience for Alpha Income Management.
 *
 * Security policy:
 * - Recognized shop computer (mTLS client cert or active temporary fallback):
 *   enables direct username + password sign-in (and optional Passkey sign-in).
 * - Unrecognized / remote device:
 *   hides password login and requires Passkey (WebAuthn) sign-in.
 */
export function LoginPage() {
  const { completeLogin, config, configLoaded } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
      const envelope = await authApi.passkeyLoginOptions(
        allowPassword ? username.trim() || undefined : undefined
      );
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
    <div className="fx-login-shell">
      {/* Subtle ambient light orbs behind the frosted glass card */}
      <div className="fx-login-orb fx-login-orb-1" aria-hidden="true" />
      <div className="fx-login-orb fx-login-orb-2" aria-hidden="true" />

      {/* Top-right floating theme toggle pill */}
      <button
        type="button"
        className="fx-login-theme-btn"
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        onClick={toggleTheme}
      >
        {isDark ? <FxIcon.Sun size={15} /> : <FxIcon.Moon size={15} />}
        <span>{isDark ? 'Light' : 'Dark'}</span>
      </button>

      {/* Centered Liquid Glass split card (desktop) / floating card (tablet & mobile) */}
      <div className="fx-login-card">
        {/* Brand showcase panel (left column on desktop, integrated banner on tablet/mobile) */}
        <div className="login-bg-panel fx-login-brand">
          <div className="fx-login-brand-scrim" aria-hidden="true" />

          <div className="fx-login-brand-top">
            <div className="fx-login-logo-badge">
              <img src="/images/alpha logo.png" alt="Alpha logo" className="fx-login-logo-img" />
            </div>
            <div className="fx-login-brand-wordmark">
              <span className="fx-login-brand-name">Alpha</span>
              <span className="fx-login-brand-sub">Income Management</span>
            </div>
          </div>

          <div className="fx-login-brand-hero">
            <p className="fx-login-brand-tagline">
              Pharmacy operations, unified in one workspace.
            </p>
            <div className="fx-login-feature-pills">
              <span className="fx-login-feature-pill">Live Z-Office Sync</span>
              <span className="fx-login-feature-pill">Document AI Review</span>
              <span className="fx-login-feature-pill">Rostering &amp; Targets</span>
            </div>
          </div>

          <div className="fx-login-brand-footer">
            <span>
              Alpha Web
              {config.version
                ? ` · ${/^\d/.test(config.version) ? `v${config.version}` : config.version}`
                : ''}
            </span>
          </div>
        </div>

        {/* Frosted glass sign-in form panel */}
        <div className="fx-login-form-pane">
          {!configLoaded ? (
            <div className="fx-login-loading-state">
              <h1 className="fx-login-heading">Welcome to Alpha!</h1>
              <p className="fx-login-subtitle">Checking device authorization...</p>
              <div className="mfx-progress-bar" />
            </div>
          ) : allowPassword ? (
            <form onSubmit={handlePasswordSubmit} className="fx-login-form">
              {!config.mockMode && config.isShopDevice && (
                <div
                  data-testid="shop-device-badge"
                  className={`fx-login-status-pill${config.shopAuthMethod === 'fallback' ? ' warning' : ' success'}`}
                >
                  <span className="fx-login-status-dot" aria-hidden="true" />
                  <span>
                    {config.shopAuthMethod === 'fallback'
                      ? `Temporary Shop Access · ${config.shopDeviceLabel || 'Override active'}`
                      : `Authorized Shop Computer${config.shopDeviceLabel ? ` · ${config.shopDeviceLabel}` : ''}`}
                  </span>
                </div>
              )}

              <div className="fx-login-header">
                <h1 className="fx-login-heading">
                  {setupUser ? 'Set your password' : 'Welcome to Alpha!'}
                </h1>
                <p className="fx-login-subtitle">
                  {setupUser
                    ? `Create a password for ${setupUser.username} to continue`
                    : 'Sign in with your account details to continue'}
                </p>
              </div>

              <div className="fx-login-field">
                <label htmlFor="login-username" className="fx-login-label">
                  Username
                </label>
                <div className={`fx-login-input-wrap${Boolean(setupUser) || loading ? ' disabled' : ''}`}>
                  <span className="fx-login-input-icon" aria-hidden="true">
                    <FxIcon.User size={16} />
                  </span>
                  <input
                    id="login-username"
                    type="text"
                    autoFocus
                    autoComplete="username"
                    disabled={Boolean(setupUser) || loading}
                    placeholder="Enter your username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
              </div>

              <div className="fx-login-field">
                <label htmlFor="login-password" className="fx-login-label">
                  {setupUser ? 'New Password' : 'Password'}
                </label>
                <div className={`fx-login-input-wrap${loading ? ' disabled' : ''}`}>
                  <span className="fx-login-input-icon" aria-hidden="true">
                    <FxIcon.Lock size={15} />
                  </span>
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={setupUser ? 'new-password' : 'current-password'}
                    disabled={loading}
                    placeholder={setupUser ? 'Enter your new password' : 'Enter your password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="fx-login-eye-btn"
                    aria-label={showPassword ? 'Hide characters' : 'Reveal characters'}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    tabIndex={-1}
                  >
                    {showPassword ? <FxIcon.EyeOff size={16} /> : <FxIcon.Eye size={16} />}
                  </button>
                </div>
              </div>

              {setupUser && (
                <div className="fx-login-field fx-login-setup-reveal">
                  <label htmlFor="login-confirm-password" className="fx-login-label">
                    Confirm Password
                  </label>
                  <div className={`fx-login-input-wrap${loading ? ' disabled' : ''}`}>
                    <span className="fx-login-input-icon" aria-hidden="true">
                      <FxIcon.Lock size={15} />
                    </span>
                    <input
                      id="login-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      disabled={loading}
                      placeholder="Confirm your password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {error ? (
                <div role="alert" className="fx-login-error">
                  {error}
                </div>
              ) : (
                <div role="alert" className="fx-login-error-empty" />
              )}

              <button
                type="submit"
                className="mfx-btn mfx-btn-primary fx-login-submit"
                disabled={loading}
              >
                {loading && <span className="mfx-spinner" style={{ width: 15, height: 15, borderWidth: 2 }} />}
                <span>{setupUser ? 'Set password & Sign in' : 'Sign in'}</span>
              </button>

              {showPasskeyOption && !setupUser && (
                <>
                  <div className="fx-login-divider">
                    <span>or</span>
                  </div>
                  <button
                    type="button"
                    className="mfx-btn mfx-btn-outline-primary fx-login-passkey-btn"
                    disabled={loading}
                    onClick={() => handlePasskeySignIn()}
                    data-testid="passkey-signin-btn"
                  >
                    <FxIcon.Key size={15} />
                    <span>Sign in with Passkey</span>
                  </button>
                </>
              )}

              {loading && (
                <div style={{ marginTop: 8 }}>
                  <div className="mfx-progress-bar" />
                </div>
              )}

              {config.mockMode && (
                <div className="fx-login-demo-hint">
                  Demo / Mock API active &middot; sign in with <strong>admin / admin</strong>
                </div>
              )}
            </form>
          ) : (
            <form onSubmit={handlePasskeySignIn} className="fx-login-form">
              <div data-testid="remote-device-badge" className="fx-login-status-pill primary">
                <span className="fx-login-status-dot" aria-hidden="true" />
                <span>Remote Device &middot; Passkey Required</span>
              </div>

              <div className="fx-login-header">
                <h1 className="fx-login-heading">Welcome to Alpha!</h1>
                <p className="fx-login-subtitle">
                  This device is not an authorized shop computer. Sign in with your registered Passkey to continue.
                </p>
              </div>

              {error ? (
                <div role="alert" className="fx-login-error">
                  {error}
                </div>
              ) : (
                <div role="alert" className="fx-login-error-empty" />
              )}

              <button
                type="submit"
                className="mfx-btn mfx-btn-primary fx-login-submit"
                disabled={loading}
                data-testid="passkey-signin-btn"
              >
                <FxIcon.Key size={16} />
                <span>{loading ? 'Waiting for Passkey...' : 'Sign in with Passkey'}</span>
              </button>

              {loading && (
                <div style={{ marginTop: 8 }}>
                  <div className="mfx-progress-bar" />
                </div>
              )}

              <div className="fx-login-remote-note">
                Need remote access on a new phone or laptop? Ask an administrator for a one-time Passkey invite link.
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
