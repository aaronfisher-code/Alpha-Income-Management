import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/services';
import { useAuth } from './AuthContext';

export function ShopFallbackRedeemPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { refreshConfig } = useAuth();
  const token = searchParams.get('token') || '';

  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('Authorizing temporary shop computer access...');

  useEffect(() => {
    let active = true;
    (async () => {
      if (!token) {
        setStatus('error');
        setMessage('Missing shop fallback authorization token.');
        return;
      }
      try {
        const res = await authApi.redeemShopFallback(token);
        await refreshConfig();
        if (!active) return;
        setStatus('success');
        setMessage(
          `Temporary shop computer access enabled (${res.label}). Password sign-in is now unlocked on this browser.`
        );
      } catch (err) {
        if (!active) return;
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Unable to redeem shop fallback link.');
      }
    })();
    return () => {
      active = false;
    };
  }, [token, refreshConfig]);

  return (
    <div className="fx-auth-card-page">
      <div
        className="fx-auth-card"
        style={{
          maxWidth: 440,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <img src="/images/alpha logo.png" alt="Alpha" style={{ width: 38 }} />
          <span style={{ fontSize: 20, fontWeight: 600, color: 'var(--alpha-heading)' }}>Shop Computer Access</span>
        </div>

        <div
          style={{
            padding: '12px 14px',
            borderRadius: 6,
            fontSize: 14,
            lineHeight: 1.5,
            background:
              status === 'error'
                ? 'var(--alpha-danger-bg)'
                : status === 'success'
                  ? 'var(--alpha-success-bg)'
                  : 'var(--alpha-surface-subtle)',
            border:
              status === 'error'
                ? '1px solid var(--alpha-danger-border)'
                : status === 'success'
                  ? '1px solid var(--alpha-success-border)'
                  : '1px solid var(--alpha-border-light)',
            color:
              status === 'error'
                ? 'var(--alpha-danger-dark)'
                : status === 'success'
                  ? 'var(--alpha-success-text)'
                  : 'var(--alpha-text)',
          }}
        >
          {message}
        </div>

        {status !== 'loading' && (
          <button
            type="button"
            onClick={() => navigate('/', { replace: true })}
            style={{
              background: 'var(--alpha-primary)',
              color: '#ffffff',
              border: 'none',
              borderRadius: 5,
              padding: '11px 16px',
              fontSize: 15,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Continue to Alpha Sign In
          </button>
        )}
      </div>
    </div>
  );
}
