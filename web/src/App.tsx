import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './shell/AuthContext';
import { ThemeProvider } from './shell/ThemeContext';
import { DialogPaneProvider } from './components/fx/CloseableDialogPane';
import { LoginPage } from './shell/LoginPage';
import { PasskeyEnrollPage } from './shell/PasskeyEnrollPage';
import { ShopFallbackRedeemPage } from './shell/ShopFallbackRedeemPage';
import { MainShell } from './shell/MainShell';
import { TargetGraphsPage } from './pages/TargetGraphsPage';
import { EodDataEntryPage } from './pages/EodDataEntryPage';
import { AccountPaymentsPage } from './pages/AccountPaymentsPage';
import { RosterPage } from './pages/RosterPage';
import { LeaveManagementPage } from './pages/LeaveManagementPage';
import { ManageEmployeesPage } from './pages/ManageEmployeesPage';
import { InvoiceTrackingPage } from './pages/InvoiceTrackingPage';
import { BasCheckerPage } from './pages/BasCheckerPage';
import { BudgetExpensesPage } from './pages/BudgetExpensesPage';
import { MonthlySummaryPage } from './pages/MonthlySummaryPage';
import { SettingsPage } from './pages/SettingsPage';
import { PERMISSIONS, hasPermission } from './domain/permissions';

function PermissionGate({
  permission,
  children,
}: {
  permission?: string;
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  if (permission && !hasPermission(user, permission)) {
    return <Navigate to="/targets" replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  const { user, hydrating } = useAuth();

  if (hydrating) {
    return (
      <div
        style={{
          display: 'flex',
          height: '100vh',
          width: '100vw',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--alpha-canvas)',
          color: 'var(--alpha-heading)',
          fontSize: 15,
        }}
      >
        Loading Alpha...
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/enroll" element={<PasskeyEnrollPage />} />
        <Route path="/shop-fallback" element={<ShopFallbackRedeemPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/enroll" element={<PasskeyEnrollPage />} />
      <Route path="/shop-fallback" element={<ShopFallbackRedeemPage />} />
      <Route element={<MainShell />}>
        <Route path="/" element={<Navigate to="/targets" replace />} />
        <Route path="/targets" element={<TargetGraphsPage />} />
        <Route
          path="/eod"
          element={
            <PermissionGate permission={PERMISSIONS.EOD_VIEW}>
              <EodDataEntryPage />
            </PermissionGate>
          }
        />
        <Route
          path="/account-payments"
          element={
            <PermissionGate permission={PERMISSIONS.ACCOUNT_PAYMENTS_VIEW}>
              <AccountPaymentsPage />
            </PermissionGate>
          }
        />
        <Route
          path="/roster"
          element={
            <PermissionGate permission={PERMISSIONS.ROSTER_VIEW}>
              <RosterPage />
            </PermissionGate>
          }
        />
        <Route
          path="/leave"
          element={
            <PermissionGate permission={PERMISSIONS.ROSTER_MANAGE_LEAVE}>
              <LeaveManagementPage />
            </PermissionGate>
          }
        />
        <Route
          path="/employees"
          element={
            <PermissionGate permission={PERMISSIONS.MANAGE_EMPLOYEES_VIEW}>
              <ManageEmployeesPage />
            </PermissionGate>
          }
        />
        <Route
          path="/invoices"
          element={
            <PermissionGate permission={PERMISSIONS.INVOICING_VIEW}>
              <InvoiceTrackingPage />
            </PermissionGate>
          }
        />
        <Route
          path="/bas"
          element={
            <PermissionGate permission={PERMISSIONS.BAS_VIEW}>
              <BasCheckerPage />
            </PermissionGate>
          }
        />
        <Route
          path="/budget"
          element={
            <PermissionGate permission={PERMISSIONS.BUDGET_VIEW}>
              <BudgetExpensesPage />
            </PermissionGate>
          }
        />
        <Route
          path="/monthly-summary"
          element={
            <PermissionGate permission={PERMISSIONS.MONTHLY_SUMMARY_VIEW}>
              <MonthlySummaryPage />
            </PermissionGate>
          }
        />
        <Route
          path="/settings"
          element={
            <PermissionGate permission={PERMISSIONS.DOCUMENT_AI_CONFIGURE}>
              <SettingsPage />
            </PermissionGate>
          }
        />
        <Route path="*" element={<Navigate to="/targets" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <DialogPaneProvider>
          <AuthProvider>
            <AppRoutes />
          </AuthProvider>
        </DialogPaneProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}
