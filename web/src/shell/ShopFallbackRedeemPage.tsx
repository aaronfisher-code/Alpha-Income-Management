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
    <div
      style={{
        display: 'flex',
        minHeight: '100vh',
        width: '100vw',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#EDF0F7',
        padding: 20,
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 440,
          background: '#ffffff',
          borderRadius: 10,
          boxShadow: '0 8px 30px rgba(15, 23, 42, 0.08)',
          padding: '32px 34px',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <img src="/images/alpha logo.png" alt="Alpha" style={{ width: 38 }} />
          <span style={{ fontSize: 20, fontWeight: 600, color: '#5e5873' }}>Shop Computer Access</span>
        </div>

        <div
          style={{
            padding: '12px 14px',
            borderRadius: 6,
            fontSize: 14,
            lineHeight: 1.5,
            background: status === 'error' ? '#FEF2F2' : status === 'success' ? '#E8F7EE' : '#F8FAFC',
            border:
              status === 'error'
                ? '1px solid #FECACA'
                : status === 'success'
                  ? '1px solid #BCE5CC'
                  : '1px solid #E2E8F0',
            color: status === 'error' ? '#B91C1C' : status === 'success' ? '#1B7A43' : '#475569',
          }}
        >
          {message}
        </div>

        {status !== 'loading' && (
          <button
            type="button"
            onClick={() => navigate('/', { replace: true })}
            style={{
              background: '#0F60FF',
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
