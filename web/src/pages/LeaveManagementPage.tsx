import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../shell/AuthContext';
import { leaveApi, userApi } from '../api/services';
import { formatDateAU, getMonthDates } from '../domain/rosterUtils';
import { MonthYearSelector } from '../components/fx/MonthYearSelector';
import { CompatibleFilterView } from '../components/fx/CompatibleFilterView';
import { SlideOverDrawer } from '../components/fx/SlideOverDrawer';
import { ActionableFilterComboBox } from '../components/fx/ActionableFilterComboBox';
import { MfxDatePicker } from '../components/fx/MfxDatePicker';
import { TimePickerInput } from '../components/fx/TimePickerPopover';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { FxIcon } from '../components/fx/Icons';
import { useViewportTier } from '../components/fx/useViewport';
import type { LeaveRequest, User } from '../types/domain';

const LEAVE_TYPES = [
  'Sick Leave',
  'Annual Leave',
  'Unpaid Leave',
  'Maternity Leave',
  'Paternity Leave',
  'Bereavement Leave',
  'Public holiday not worked',
  'Other',
];

/**
 * Exact web counterpart of LeaveManagementPage.fxml + LeaveManagementController.java.
 */
export function LeaveManagementPage() {
  const { currentStore, currentDate, setCurrentDate } = useAuth();
  const navigate = useNavigate();
  const dialogPane = useDialogPane();
  const tier = useViewportTier();
  const isDesktop = tier === 'desktop';
  const isTablet = tier === 'tablet';
  const isMobile = tier === 'mobile';
  const yearMonth = currentDate.slice(0, 7);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [employees, setEmployees] = useState<User[]>([]);
  const [search, setSearch] = useState('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<LeaveRequest | null>(null);
  const [form, setForm] = useState({
    userID: null as number | null,
    leaveType: LEAVE_TYPES[1],
    startDate: currentDate,
    startTime: '09:00:00',
    endDate: currentDate,
    endTime: '17:00:00',
    reason: '',
  });

  const loadMonth = useCallback(async () => {
    if (!currentStore) return;
    setLoading(true);
    const dates = getMonthDates(yearMonth);
    try {
      const [lvs, emps] = await Promise.all([
        leaveApi.getRange(currentStore.storeID, dates[0], dates[dates.length - 1]),
        userApi.getByStore(currentStore.storeID),
      ]);
      setLeaves(lvs);
      setEmployees(emps);
    } catch (err) {
      await dialogPane.showError('Error loading leave requests', err);
    } finally {
      setLoading(false);
    }
  }, [currentStore, yearMonth, dialogPane]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return leaves;
    return leaves.filter((l) =>
      `${l.employeeFirstName} ${l.employeeLastName} ${l.leaveType} ${l.leaveReason}`
        .toLowerCase()
        .includes(q)
    );
  }, [leaves, search]);

  const handleSave = async () => {
    if (!currentStore || !form.userID || saving) return;
    const emp = employees.find((e) => e.userID === form.userID);
    const payload: Partial<LeaveRequest> = {
      leaveID: editing?.leaveID,
      storeID: currentStore.storeID,
      userID: form.userID,
      employeeFirstName: emp?.first_name || editing?.employeeFirstName || '',
      employeeLastName: emp?.last_name || editing?.employeeLastName || '',
      employeeRole: emp?.role || editing?.employeeRole || '',
      fromDate: `${form.startDate} ${form.startTime}`,
      toDate: `${form.endDate} ${form.endTime}`,
      leaveType: form.leaveType,
      leaveReason: form.reason.trim(),
    };
    setSaving(true);
    try {
      if (editing) await leaveApi.update(payload as LeaveRequest);
      else await leaveApi.create(payload);
      setDrawerOpen(false);
      await loadMonth();
    } catch (err) {
      await dialogPane.showError('Failed to save leave request', err);
    } finally {
      setSaving(false);
    }
  };

  const openEditLeave = (l: LeaveRequest) => {
    setEditing(l);
    setForm({
      userID: l.userID,
      leaveType: l.leaveType,
      startDate: l.fromDate.slice(0, 10),
      startTime: l.fromDate.slice(11, 19) || '09:00:00',
      endDate: l.toDate.slice(0, 10),
      endTime: l.toDate.slice(11, 19) || '17:00:00',
      reason: l.leaveReason || '',
    });
    setDrawerOpen(true);
  };

  return (
    <div className="fx-page" style={{ overflow: 'hidden' }}>
      <MonthYearSelector
        yearMonth={yearMonth}
        onChange={(ym) => setCurrentDate(`${ym}-01`)}
        loading={loading}
        rightSlot={
          <button type="button" className="mfx-btn mfx-btn-primary" onClick={() => navigate('/roster')}>
            Return to Roster
          </button>
        }
      />

      <div className="fx-card" style={{ flex: 1, overflow: 'hidden' }}>
        <CompatibleFilterView
          title="Leave Requests this month"
          subtitle={isDesktop ? 'Double click a leave request to edit' : 'Tap a leave request to edit'}
          filterText={search}
          onFilterTextChange={setSearch}
          placeholder="Search employee or leave type..."
        />
        {isMobile ? (
          <div className="fx-mobile-cards fx-mobile-list-pad-fab">
            {filtered.length === 0 ? (
              <div className="fx-table-empty">No leave requests for this month</div>
            ) : (
              filtered.map((l) => (
                <div
                  key={l.leaveID}
                  className="fx-mobile-card interactive"
                  role="button"
                  tabIndex={0}
                  onClick={() => openEditLeave(l)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openEditLeave(l);
                    }
                  }}
                >
                  <div className="fx-mobile-card-head">
                    <div style={{ minWidth: 0 }}>
                      <div className="fx-mobile-card-title">
                        {l.employeeFirstName} {l.employeeLastName}
                      </div>
                      {l.employeeRole && <div className="fx-mobile-card-subtitle">{l.employeeRole}</div>}
                    </div>
                    <span className="fx-mobile-card-badge primary">{l.leaveType}</span>
                  </div>
                  <div className="fx-mobile-card-grid">
                    <div className="fx-mobile-card-kv">
                      <span className="fx-mobile-card-kv-label">Start</span>
                      <span className="fx-mobile-card-kv-val">
                        {formatDateAU(l.fromDate.slice(0, 10))} {l.fromDate.slice(11, 16)}
                      </span>
                    </div>
                    <div className="fx-mobile-card-kv">
                      <span className="fx-mobile-card-kv-label">End</span>
                      <span className="fx-mobile-card-kv-val">
                        {formatDateAU(l.toDate.slice(0, 10))} {l.toDate.slice(11, 16)}
                      </span>
                    </div>
                  </div>
                  {l.leaveReason && <div className="fx-mobile-card-note">{l.leaveReason}</div>}
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="fx-table-wrap">
            <table className={`fx-table fx-table-fill${isTablet ? ' fx-table-sticky-first' : ''}`}>
              <thead>
                <tr>
                  <th>Employee name</th>
                  <th>Employee Role</th>
                  <th>Leave Type</th>
                  <th>Leave Start</th>
                  <th>Leave End</th>
                  <th className="fx-col-fill">Reason</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="fx-table-empty">
                      No leave requests for this month
                    </td>
                  </tr>
                ) : (
                  filtered.map((l) => (
                    <tr
                      key={l.leaveID}
                      style={{ cursor: 'pointer' }}
                      onClick={isTablet ? () => openEditLeave(l) : undefined}
                      onDoubleClick={() => openEditLeave(l)}
                    >
                      <td className="left">
                        {l.employeeFirstName} {l.employeeLastName}
                      </td>
                      <td>{l.employeeRole}</td>
                      <td>{l.leaveType}</td>
                      <td>
                        {formatDateAU(l.fromDate.slice(0, 10))} {l.fromDate.slice(11, 16)}
                      </td>
                      <td>
                        {formatDateAU(l.toDate.slice(0, 10))} {l.toDate.slice(11, 16)}
                      </td>
                      <td className="fx-col-fill">{l.leaveReason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <button
        type="button"
        className="fx-fab"
        aria-label="Add leave request"
        onClick={() => {
          setEditing(null);
          setForm({
            userID: employees[0]?.userID ?? null,
            leaveType: LEAVE_TYPES[1],
            startDate: currentDate,
            startTime: '09:00:00',
            endDate: currentDate,
            endTime: '17:00:00',
            reason: '',
          });
          setDrawerOpen(true);
        }}
      >
        <FxIcon.Plus size={26} color="#ffffff" />
      </button>

      <SlideOverDrawer
        open={drawerOpen}
        title={editing ? 'Edit Leave Request' : 'Add Leave Request'}
        onClose={() => setDrawerOpen(false)}
        onDelete={
          editing
            ? async () => {
                const ok = await dialogPane.showConfirm('Delete Leave Request', 'Delete this leave request?', {
                  confirmLabel: 'Delete',
                  danger: true,
                });
                if (!ok) return;
                await leaveApi.delete(editing.leaveID);
                setDrawerOpen(false);
                await loadMonth();
              }
            : undefined
        }
        disabled={saving}
      >
        <ActionableFilterComboBox
          label="Employee"
          options={employees.map((e) => ({
            key: e.userID,
            label: `${e.first_name} ${e.last_name}`,
            value: e,
          }))}
          selectedKey={form.userID}
          onSelect={(opt) => setForm((f) => ({ ...f, userID: opt.value.userID }))}
        />

        <div className="mfx-field">
          <label className="mfx-field-label">Leave Type</label>
          <div className="mfx-input-wrap">
            <select
              value={form.leaveType}
              onChange={(e) => setForm((f) => ({ ...f, leaveType: e.target.value }))}
            >
              {LEAVE_TYPES.map((lt) => (
                <option key={lt} value={lt}>
                  {lt}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="fx-drawer-grid-2">
          <MfxDatePicker
            label="Start Date"
            value={form.startDate}
            onChange={(d) => setForm((f) => ({ ...f, startDate: d || f.startDate }))}
          />
          <TimePickerInput
            label="Start Time"
            value={form.startTime}
            onChange={(t) => setForm((f) => ({ ...f, startTime: t }))}
          />
        </div>

        <div className="fx-drawer-grid-2">
          <MfxDatePicker
            label="End Date"
            value={form.endDate}
            onChange={(d) => setForm((f) => ({ ...f, endDate: d || f.endDate }))}
          />
          <TimePickerInput
            label="End Time"
            value={form.endTime}
            onChange={(t) => setForm((f) => ({ ...f, endTime: t }))}
          />
        </div>

        <div className="mfx-field">
          <label className="mfx-field-label">Reason</label>
          <div className="mfx-input-wrap" style={{ padding: '6px 10px' }}>
            <textarea
              rows={6}
              value={form.reason}
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
            />
          </div>
        </div>

        <button
          type="button"
          className="mfx-btn mfx-btn-primary"
          disabled={saving}
          onClick={handleSave}
          style={{ height: 42, width: '100%' }}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </SlideOverDrawer>
    </div>
  );
}
