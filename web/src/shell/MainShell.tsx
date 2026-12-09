import React, { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { PERMISSIONS, hasPermission } from '../domain/permissions';
import { ActionableFilterComboBox } from '../components/fx/ActionableFilterComboBox';
import { FxIcon } from '../components/fx/Icons';
import { MyPasskeysModal, ShopFallbackModal } from './SecurityDrawers';

interface NavItem {
  id: string;
  label: string;
  path: string;
  permission?: string;
  hideWithoutPermission?: boolean;
  icon: React.ReactNode;
}

/**
 * Exact web counterpart of MainMenu.fxml + MainMenuController.java + UserMenuContent.fxml
 * verified against 02-target-graphs.png & 03-sidebar-expanded.png.
 */
export function MainShell() {
  const {
    user,
    stores,
    currentStore,
    pendingStoreSelection,
    config,
    setCurrentStore,
    confirmInitialStore,
    logout,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [passkeysModalOpen, setPasskeysModalOpen] = useState(false);
  const [shopFallbackModalOpen, setShopFallbackModalOpen] = useState(false);
  const [pickerStoreId, setPickerStoreId] = useState<number>(currentStore?.storeID ?? stores[0]?.storeID ?? 0);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const canManageUsers = hasPermission(user, PERMISSIONS.USERS_EDIT);

  useEffect(() => {
    if (pendingStoreSelection && pendingStoreSelection.length > 0) {
      setPickerStoreId(pendingStoreSelection[0].storeID);
    }
  }, [pendingStoreSelection]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [userMenuOpen]);

  const navItems: NavItem[] = [
    { id: 'targetGraphButton', label: 'Staff Targets', path: '/targets', icon: <FxIcon.TargetGraph /> },
    { id: 'eodDataEntryButton', label: 'EOD Data Entry', path: '/eod', permission: PERMISSIONS.EOD_VIEW, icon: <FxIcon.EodEntry /> },
    { id: 'accountPaymentsButton', label: 'Account Payments', path: '/account-payments', permission: PERMISSIONS.ACCOUNT_PAYMENTS_VIEW, icon: <FxIcon.AccountPayments /> },
    { id: 'rosterButton', label: 'Staff Roster', path: '/roster', permission: PERMISSIONS.ROSTER_VIEW, icon: <FxIcon.Roster /> },
    { id: 'accountsButton', label: 'Manage Employees', path: '/employees', permission: PERMISSIONS.MANAGE_EMPLOYEES_VIEW, icon: <FxIcon.Employees /> },
    { id: 'invoiceTrackingButton', label: 'Invoice Tracking', path: '/invoices', permission: PERMISSIONS.INVOICING_VIEW, icon: <FxIcon.Invoices /> },
    { id: 'basCheckerButton', label: 'BAS Checker', path: '/bas', permission: PERMISSIONS.BAS_VIEW, icon: <FxIcon.BasChecker /> },
    { id: 'budgetExpensesButton', label: 'Budget and Expenses', path: '/budget', permission: PERMISSIONS.BUDGET_VIEW, icon: <FxIcon.Budget /> },
    { id: 'monthlySummaryButton', label: 'Monthly Summary', path: '/monthly-summary', permission: PERMISSIONS.MONTHLY_SUMMARY_VIEW, icon: <FxIcon.MonthlySummary /> },
    {
      id: 'settingsButton',
      label: 'Settings',
      path: '/settings',
      permission: PERMISSIONS.DOCUMENT_AI_CONFIGURE,
      hideWithoutPermission: true,
      icon: <FxIcon.Settings />,
    },
  ];

  const isRouteActive = (path: string) => {
    if (path === '/roster' && location.pathname.startsWith('/leave')) return true;
    return location.pathname === path || (path === '/targets' && location.pathname === '/');
  };

  return (
    <div className="fx-shell">
      {/* Top Bar (60px white with subtle bottom shadow) */}
      <header className="fx-topbar">
        <button
          type="button"
          className="fx-mobile-menu-btn"
          aria-label="Open navigation menu"
          onClick={() => setMobileMenuOpen((v) => !v)}
        >
          &#9776;
        </button>

        <div className="fx-store-combo">
          <ActionableFilterComboBox
            variant="topbar"
            ariaLabel="Select Store"
            placeholder="Select store"
            options={stores.map((s) => ({ key: s.storeID, label: s.storeName, value: s }))}
            selectedKey={currentStore?.storeID ?? null}
            onSelect={(opt) => setCurrentStore(opt.value)}
          />
        </div>

        <div className="fx-user-pill" ref={userMenuRef}>
          <span
            className="fx-profile-avatar"
            style={{
              backgroundColor: user?.bgColour || '#37474F',
              color: user?.textColour || '#FFFFFF',
            }}
          >
            {user?.first_name?.charAt(0)?.toUpperCase() || 'U'}
          </span>
          <span className="fx-user-name">
            {user ? `${user.first_name} ${user.last_name}` : ''}
          </span>
          <button
            type="button"
            className="fx-user-caret-btn"
            aria-label="Open user menu"
            onClick={() => setUserMenuOpen((v) => !v)}
          >
            <FxIcon.CaretDown size={10} color="#6e6b7b" />
          </button>

          {userMenuOpen && (
            <div
              className="fx-popover"
              style={{ top: 'calc(100% + 8px)', right: 0, width: 230, padding: 6 }}
            >
              {!config.mockMode && (
                <>
                  <button
                    type="button"
                    data-testid="menu-my-passkeys"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setPasskeysModalOpen(true);
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '10px 14px',
                      border: 'none',
                      borderRadius: 6,
                      background: 'transparent',
                      color: '#6e6b7b',
                      fontSize: 14.5,
                      fontWeight: 500,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = '#E5EEFF';
                      e.currentTarget.style.color = '#0F60FF';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'transparent';
                      e.currentTarget.style.color = '#6e6b7b';
                    }}
                  >
                    <span>My Passkeys</span>
                  </button>
                  {canManageUsers && (
                    <button
                      type="button"
                      data-testid="menu-shop-fallback"
                      onClick={() => {
                        setUserMenuOpen(false);
                        setShopFallbackModalOpen(true);
                      }}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '10px 14px',
                        border: 'none',
                        borderRadius: 6,
                        background: 'transparent',
                        color: '#6e6b7b',
                        fontSize: 14.5,
                        fontWeight: 500,
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = '#E5EEFF';
                        e.currentTarget.style.color = '#0F60FF';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'transparent';
                        e.currentTarget.style.color = '#6e6b7b';
                      }}
                    >
                      <span>Shop PC Overrides</span>
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setUserMenuOpen(false);
                  logout();
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '10px 14px',
                  border: 'none',
                  borderRadius: 6,
                  background: 'transparent',
                  color: '#6e6b7b',
                  fontSize: 15,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = '#E5EEFF';
                  e.currentTarget.style.color = '#0F60FF';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = '#6e6b7b';
                }}
              >
                <FxIcon.Power size={17} />
                <span>{config.isShopDevice && !config.mockMode ? 'Switch User / Logout' : 'Logout'}</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Darken backdrop when sidebar expands */}
      {(sidebarExpanded || mobileMenuOpen) && (
        <div
          className="fx-content-darken"
          style={{ pointerEvents: mobileMenuOpen ? 'auto' : 'none' }}
          onClick={() => {
            setSidebarExpanded(false);
            setMobileMenuOpen(false);
          }}
        />
      )}

      {/* Collapsible Sidebar (80px -> 260px on hover matching MainMenu.fxml) */}
      <nav
        aria-label="Main navigation"
        className={`fx-sidebar${sidebarExpanded ? ' expanded' : ''}${mobileMenuOpen ? ' mobile-open' : ''}`}
        onMouseEnter={() => setSidebarExpanded(true)}
        onMouseLeave={() => setSidebarExpanded(false)}
      >
        <div className="fx-sidebar-logo">
          <img src="/images/alpha logo.png" alt="Alpha" />
          <span className="fx-sidebar-logo-text">Alpha</span>
        </div>

        <div className="fx-sidebar-nav">
          {navItems.map((item) => {
            const allowed = !item.permission || hasPermission(user, item.permission);
            if (!allowed && item.hideWithoutPermission) return null;
            const active = isRouteActive(item.path);
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`nav-${item.id}`}
                disabled={!allowed}
                className={`fx-sidebar-btn${active ? ' active' : ''}`}
                title={item.label}
                onClick={() => {
                  navigate(item.path);
                  setSidebarExpanded(false);
                  setMobileMenuOpen(false);
                }}
              >
                {item.icon}
                <span className="fx-sidebar-btn-label">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content Canvas (#EDF0F7) */}
      <main className="fx-content-pane">
        <Outlet />
      </main>

      {/* Multi-store ChoiceDialog on initial login (mirrors MainMenuController.java:75-91) */}
      {pendingStoreSelection && pendingStoreSelection.length > 1 && (
        <div className="fx-dialog-backdrop" role="dialog" aria-modal="true">
          <div className="fx-dialog-box" style={{ width: 420 }}>
            <div className="fx-dialog-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img src="/images/alpha logo.png" alt="" style={{ width: 22 }} />
                <h3>Select Store</h3>
              </div>
            </div>
            <div className="fx-dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--alpha-text-dark)' }}>
                You have access to multiple stores
              </div>
              <div style={{ fontSize: 13 }}>Please select your store:</div>
              <select
                value={pickerStoreId}
                onChange={(e) => setPickerStoreId(Number(e.target.value))}
                style={{
                  height: 38,
                  borderRadius: 5,
                  border: '1px solid var(--alpha-border)',
                  padding: '0 10px',
                  fontSize: 14,
                }}
              >
                {pendingStoreSelection.map((s) => (
                  <option key={s.storeID} value={s.storeID}>
                    {s.storeName}
                  </option>
                ))}
              </select>
            </div>
            <div className="fx-dialog-footer">
              <button
                type="button"
                className="mfx-btn mfx-btn-primary"
                onClick={() => {
                  const chosen =
                    pendingStoreSelection.find((s) => s.storeID === pickerStoreId) ||
                    pendingStoreSelection[0];
                  confirmInitialStore(chosen);
                }}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      <MyPasskeysModal open={passkeysModalOpen} onClose={() => setPasskeysModalOpen(false)} />
      {canManageUsers && (
        <ShopFallbackModal open={shopFallbackModalOpen} onClose={() => setShopFallbackModalOpen(false)} />
      )}
    </div>
  );
}
