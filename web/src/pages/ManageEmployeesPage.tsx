import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import { employmentApi, permissionApi, storeApi, userApi } from '../api/services';
import { PERMISSIONS, getDisplayName, hasPermission } from '../domain/permissions';
import { CompatibleFilterView } from '../components/fx/CompatibleFilterView';
import { SlideOverDrawer } from '../components/fx/SlideOverDrawer';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { FxIcon } from '../components/fx/Icons';
import { useViewportTier } from '../components/fx/useViewport';
import { UserPasskeyAdminSection } from '../shell/SecurityDrawers';
import type { Permission, Store, User } from '../types/domain';

/**
 * Exact web counterpart of AccountEdit.fxml + EditAccountController.java
 * (USERS & STORES tabs, CompatibleFilterView, 3 slide-over drawers including
 * live ShiftCard avatar preview + Active/Inactive toggle + nested Permissions checklist).
 */
export function ManageEmployeesPage() {
  const { user: currentUser, config } = useAuth();
  const dialogPane = useDialogPane();
  const tier = useViewportTier();
  const isDesktop = tier === 'desktop';
  const isTablet = tier === 'tablet';
  const isMobile = tier === 'mobile';
  const canEditUsers = hasPermission(currentUser, PERMISSIONS.USERS_EDIT);
  const canEditStores = hasPermission(currentUser, PERMISSIONS.STORES_EDIT);

  const [tab, setTab] = useState<'USERS' | 'STORES'>('USERS');
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [loadingStores, setLoadingStores] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [allPermissions, setAllPermissions] = useState<Permission[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [storeSearch, setStoreSearch] = useState('');

  // Store drawer
  const [storeDrawerOpen, setStoreDrawerOpen] = useState(false);
  const [editingStore, setEditingStore] = useState<Store | null>(null);
  const [storeForm, setStoreForm] = useState({ storeName: '', storeHours: '8.5' });

  // User & nested Permissions / Security drawers
  const [userDrawerOpen, setUserDrawerOpen] = useState(false);
  const [permDrawerOpen, setPermDrawerOpen] = useState(false);
  const [securityDrawerOpen, setSecurityDrawerOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [saving, setSaving] = useState(false);
  const [userForm, setUserForm] = useState({
    username: '',
    first_name: '',
    last_name: '',
    nickname: '',
    role: '',
    bgColour: '#37474F',
    textColour: '#FFFFFF',
    inactive: false,
    storeIds: [] as number[],
    permissionIds: [] as number[],
  });

  const loadAll = useCallback(async () => {
    setLoadingUsers(true);
    setLoadingStores(true);
    try {
      const [uList, sList, pList] = await Promise.all([
        userApi.getAll(),
        storeApi.getAll(),
        permissionApi.getAll(),
      ]);
      setUsers(uList);
      setStores(sList);
      setAllPermissions(pList);
    } catch (err) {
      await dialogPane.showError('Error loading accounts and stores', err);
    } finally {
      setLoadingUsers(false);
      setLoadingStores(false);
    }
  }, [dialogPane]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) =>
      `${u.userID} ${u.username} ${u.first_name} ${u.last_name} ${u.nickname || ''} ${u.role || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [users, userSearch]);

  const filteredStores = useMemo(() => {
    const q = storeSearch.trim().toLowerCase();
    if (!q) return stores;
    return stores.filter((s) => s.storeName.toLowerCase().includes(q));
  }, [stores, storeSearch]);

  const openAddUser = () => {
    if (!canEditUsers) return;
    setEditingUser(null);
    setUserForm({
      username: '',
      first_name: '',
      last_name: '',
      nickname: '',
      role: '',
      bgColour: '#37474F',
      textColour: '#FFFFFF',
      inactive: false,
      storeIds: stores[0] ? [stores[0].storeID] : [],
      permissionIds: [],
    });
    setPermDrawerOpen(false);
    setSecurityDrawerOpen(false);
    setUserDrawerOpen(true);
  };

  const openEditUser = async (u: User) => {
    if (!canEditUsers) return;
    setEditingUser(u);
    try {
      const [emps, perms] = await Promise.all([
        userApi.getEmployments(u.userID),
        userApi.getPermissions(u.userID),
      ]);
      setUserForm({
        username: u.username,
        first_name: u.first_name,
        last_name: u.last_name,
        nickname: u.nickname || '',
        role: u.role || '',
        bgColour: u.bgColour || '#37474F',
        textColour: u.textColour || '#FFFFFF',
        inactive: Boolean(u.inactiveDate),
        storeIds: emps.map((e) => e.storeID),
        permissionIds: perms.map((p) => p.permissionID),
      });
      setPermDrawerOpen(false);
      setSecurityDrawerOpen(false);
      setUserDrawerOpen(true);
    } catch (err) {
      await dialogPane.showError('Error loading user details', err);
    }
  };

  const handleSaveUser = async () => {
    if (!userForm.username.trim() || !userForm.first_name.trim() || !userForm.last_name.trim()) {
      await dialogPane.showWarning('Missing fields', 'Username, First Name, and Last Name are required.');
      return;
    }
    setSaving(true);
    try {
      let userId: number;
      const basePayload: Partial<User> = {
        username: userForm.username.trim(),
        first_name: userForm.first_name.trim(),
        last_name: userForm.last_name.trim(),
        nickname: userForm.nickname.trim() || null,
        role: userForm.role.trim() || null,
        bgColour: userForm.bgColour,
        textColour: userForm.textColour,
        inactiveDate: userForm.inactive
          ? editingUser?.inactiveDate || new Date().toISOString().slice(0, 10)
          : null,
      };
      if (editingUser) {
        await userApi.update(editingUser.username, { ...editingUser, ...basePayload } as User);
        userId = editingUser.userID;
      } else {
        const created = await userApi.create(basePayload);
        userId = created.userID;
      }
      await Promise.all([
        employmentApi.replaceForUser(userId, userForm.storeIds),
        permissionApi.replaceForUser(userId, userForm.permissionIds),
      ]);
      setPermDrawerOpen(false);
      setSecurityDrawerOpen(false);
      setUserDrawerOpen(false);
      await loadAll();
    } catch (err) {
      await dialogPane.showError('Failed to save user', err);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!editingUser) return;
    const ok = await dialogPane.showConfirm(
      'Delete User',
      `Delete employee "${editingUser.first_name} ${editingUser.last_name}"?`,
      { confirmLabel: 'Delete', danger: true }
    );
    if (!ok) return;
    setSaving(true);
    try {
      await userApi.delete(editingUser.userID);
      setPermDrawerOpen(false);
      setSecurityDrawerOpen(false);
      setUserDrawerOpen(false);
      await loadAll();
    } catch (err) {
      await dialogPane.showError('Failed to delete user', err);
    } finally {
      setSaving(false);
    }
  };

  const openAddStore = () => {
    if (!canEditStores) return;
    setEditingStore(null);
    setStoreForm({ storeName: '', storeHours: '8.5' });
    setStoreDrawerOpen(true);
  };

  const openEditStore = (s: Store) => {
    if (!canEditStores) return;
    setEditingStore(s);
    setStoreForm({ storeName: s.storeName, storeHours: String(s.storeHours) });
    setStoreDrawerOpen(true);
  };

  const handleSaveStore = async () => {
    const hrs = Number(storeForm.storeHours);
    if (!storeForm.storeName.trim() || !Number.isFinite(hrs) || hrs <= 0) {
      await dialogPane.showWarning('Invalid store', 'Enter a store name and positive day length.');
      return;
    }
    setSaving(true);
    try {
      if (editingStore) {
        await storeApi.update({
          storeID: editingStore.storeID,
          storeName: storeForm.storeName.trim(),
          storeHours: hrs,
        });
      } else {
        await storeApi.create({ storeName: storeForm.storeName.trim(), storeHours: hrs });
      }
      setStoreDrawerOpen(false);
      await loadAll();
    } catch (err) {
      await dialogPane.showError('Failed to save store', err);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteStore = async () => {
    if (!editingStore) return;
    const ok = await dialogPane.showConfirm(
      'Delete Store',
      `Delete store "${editingStore.storeName}"?`,
      { confirmLabel: 'Delete', danger: true }
    );
    if (!ok) return;
    setSaving(true);
    try {
      await storeApi.delete(editingStore.storeID);
      setStoreDrawerOpen(false);
      await loadAll();
    } catch (err) {
      await dialogPane.showError('Failed to delete store', err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fx-page" style={{ overflow: 'hidden' }}>
      {/* Top 2-tab bar: USERS / STORES with inline spinners */}
      <div className="fx-tab-bar" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <button
          type="button"
          className={`fx-tab-item${tab === 'USERS' ? ' active' : ''}`}
          onClick={() => setTab('USERS')}
        >
          <span>USERS</span>
          {loadingUsers && <span className="mfx-spinner" />}
        </button>
        <button
          type="button"
          className={`fx-tab-item${tab === 'STORES' ? ' active' : ''}`}
          onClick={() => setTab('STORES')}
        >
          <span>STORES</span>
          {loadingStores && <span className="mfx-spinner" />}
        </button>
      </div>

      {/* Main Table Card */}
      <div className="fx-card" style={{ flex: 1, overflow: 'hidden' }}>
        {tab === 'USERS' ? (
          <>
            <CompatibleFilterView
              title="Current Users"
              subtitle={canEditUsers ? (isDesktop ? 'Double click a user to edit' : 'Tap a user to edit') : undefined}
              filterText={userSearch}
              onFilterTextChange={setUserSearch}
              placeholder="Search users..."
            />
            {isMobile ? (
              <div className="fx-mobile-cards fx-mobile-list-pad-fab">
                {filteredUsers.length === 0 ? (
                  <div className="fx-table-empty">No users found</div>
                ) : (
                  filteredUsers.map((u) => (
                    <div
                      key={u.userID}
                      className={`fx-mobile-card${canEditUsers ? ' interactive' : ''}${u.inactiveDate ? ' inactive-user' : ''}`}
                      role={canEditUsers ? 'button' : undefined}
                      tabIndex={canEditUsers ? 0 : undefined}
                      onClick={() => openEditUser(u)}
                      onKeyDown={(e) => {
                        if (canEditUsers && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          openEditUser(u);
                        }
                      }}
                    >
                      <div className="fx-mobile-card-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <div
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: '50%',
                              background: u.bgColour || '#37474F',
                              color: u.textColour || '#FFFFFF',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontWeight: 600,
                              fontSize: 15,
                              flexShrink: 0,
                            }}
                          >
                            {(u.first_name || 'U').charAt(0).toUpperCase()}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div className="fx-mobile-card-title">
                              {u.first_name} {u.last_name}
                            </div>
                          </div>
                        </div>
                        <div className="fx-mobile-card-badges">
                          {u.role && <span className="fx-mobile-card-badge primary">{u.role}</span>}
                          {u.inactiveDate && <span className="fx-mobile-card-badge danger">Inactive</span>}
                        </div>
                      </div>
                      <div className="fx-mobile-card-grid">
                        <div className="fx-mobile-card-kv">
                          <span className="fx-mobile-card-kv-label">Staff ID</span>
                          <span className="fx-mobile-card-kv-val">{u.userID}</span>
                        </div>
                        <div className="fx-mobile-card-kv">
                          <span className="fx-mobile-card-kv-label">Nickname</span>
                          <span className="fx-mobile-card-kv-val">{u.nickname || '—'}</span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="fx-table-wrap">
                <table className={`fx-table fx-table-fill fx-table-mfx${isTablet ? ' fx-table-sticky-first' : ''}`}>
                  <thead>
                    <tr>
                      <th>STAFF ID</th>
                      <th>NICKNAME</th>
                      <th>FIRST NAME</th>
                      <th>LAST NAME</th>
                      <th className="fx-col-fill">ROLE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((u) => (
                      <tr
                        key={u.userID}
                        className={u.inactiveDate ? 'inactive-user' : undefined}
                        style={{ cursor: canEditUsers ? 'pointer' : 'default' }}
                        onClick={isTablet ? () => openEditUser(u) : undefined}
                        onDoubleClick={() => openEditUser(u)}
                      >
                        <td>{u.userID}</td>
                        <td>{u.nickname || ''}</td>
                        <td>{u.first_name}</td>
                        <td>{u.last_name}</td>
                        <td className="fx-col-fill">{u.role || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <>
            <CompatibleFilterView
              title="Current Stores"
              subtitle={canEditStores ? (isDesktop ? 'Double click a store to edit' : 'Tap a store to edit') : undefined}
              filterText={storeSearch}
              onFilterTextChange={setStoreSearch}
              placeholder="Search stores..."
            />
            {isMobile ? (
              <div className="fx-mobile-cards fx-mobile-list-pad-fab">
                {filteredStores.length === 0 ? (
                  <div className="fx-table-empty">No stores found</div>
                ) : (
                  filteredStores.map((s) => (
                    <div
                      key={s.storeID}
                      className={`fx-mobile-card${canEditStores ? ' interactive' : ''}`}
                      role={canEditStores ? 'button' : undefined}
                      tabIndex={canEditStores ? 0 : undefined}
                      onClick={() => openEditStore(s)}
                      onKeyDown={(e) => {
                        if (canEditStores && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          openEditStore(s);
                        }
                      }}
                    >
                      <div className="fx-mobile-card-head">
                        <div className="fx-mobile-card-title">{s.storeName}</div>
                        <span className="fx-mobile-card-badge primary">{s.storeHours} hrs/day</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="fx-table-wrap">
                <table className={`fx-table fx-table-fill fx-table-mfx${isTablet ? ' fx-table-sticky-first' : ''}`}>
                  <thead>
                    <tr>
                      <th className="fx-col-fill">STORE NAME</th>
                      <th>HOURS PER DAY</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStores.map((s) => (
                      <tr
                        key={s.storeID}
                        style={{ cursor: canEditStores ? 'pointer' : 'default' }}
                        onClick={isTablet ? () => openEditStore(s) : undefined}
                        onDoubleClick={() => openEditStore(s)}
                      >
                        <td className="fx-col-fill">{s.storeName}</td>
                        <td>{s.storeHours}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom-right FAB */}
      {((tab === 'USERS' && canEditUsers) || (tab === 'STORES' && canEditStores)) && (
        <button
          type="button"
          className="fx-fab"
          aria-label={tab === 'USERS' ? 'Add new user' : 'Add new store'}
          onClick={tab === 'USERS' ? openAddUser : openAddStore}
        >
          <FxIcon.Plus size={26} color="#ffffff" />
        </button>
      )}

      {/* Drawer 1: Add/Edit Store */}
      <SlideOverDrawer
        open={storeDrawerOpen}
        title={editingStore ? 'Edit store' : 'Add new store'}
        onClose={() => setStoreDrawerOpen(false)}
        onDelete={editingStore ? handleDeleteStore : undefined}
        disabled={saving}
      >
        <div className="mfx-field">
          <label className="mfx-field-label">Store Name</label>
          <div className="mfx-input-wrap">
            <input
              value={storeForm.storeName}
              onChange={(e) => setStoreForm((f) => ({ ...f, storeName: e.target.value }))}
            />
          </div>
        </div>
        <div className="mfx-field">
          <label className="mfx-field-label">Average day length (Hours)</label>
          <div className="mfx-input-wrap">
            <input
              type="number"
              step="0.5"
              value={storeForm.storeHours}
              onChange={(e) => setStoreForm((f) => ({ ...f, storeHours: e.target.value }))}
            />
          </div>
        </div>
        <button
          type="button"
          className="mfx-btn mfx-btn-primary"
          disabled={saving}
          onClick={handleSaveStore}
          style={{ height: 42, width: '100%' }}
        >
          Save
        </button>
      </SlideOverDrawer>

      {/* Drawer 2: Add/Edit User with live ShiftCard avatar preview */}
      <SlideOverDrawer
        open={userDrawerOpen}
        title={editingUser ? 'Edit user' : 'Add new user'}
        onClose={() => {
          if (permDrawerOpen || securityDrawerOpen) return;
          setPermDrawerOpen(false);
          setSecurityDrawerOpen(false);
          setUserDrawerOpen(false);
        }}
        onDelete={editingUser ? handleDeleteUser : undefined}
        disabled={saving}
      >
        {/* Live ShiftCard-style avatar preview + Active/Inactive toggle */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            padding: '10px 12px',
            border: '1px solid var(--alpha-border-light)',
            borderRadius: 8,
            background: 'var(--alpha-surface-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: '50%',
                background: userForm.bgColour,
                color: userForm.textColour,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 600,
                fontSize: 16,
                flexShrink: 0,
              }}
            >
              {(userForm.first_name || 'U').charAt(0).toUpperCase()}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--alpha-heading)' }}>
                {getDisplayName({
                  first_name: userForm.first_name || 'Employee',
                  last_name: userForm.last_name || '',
                  nickname: userForm.nickname || null,
                })}
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 300, color: 'var(--alpha-text)' }}>
                {userForm.role || 'Role'}
              </div>
            </div>
          </div>

          {editingUser && (
            <button
              type="button"
              className={`mfx-btn ${userForm.inactive ? 'mfx-btn-outline' : 'mfx-btn-primary'}`}
              style={{ height: 32, padding: '0 12px', fontSize: 12 }}
              onClick={() => setUserForm((f) => ({ ...f, inactive: !f.inactive }))}
            >
              {userForm.inactive ? 'Inactive' : 'Active'}
            </button>
          )}
        </div>

        {(
          [
            ['username', 'Username'],
            ['first_name', 'First Name'],
            ['last_name', 'Last Name'],
            ['nickname', 'Preferred Name/Nickname (Optional)'],
            ['role', 'Role'],
          ] as const
        ).map(([k, lbl]) => (
          <div key={k} className="mfx-field">
            <label className="mfx-field-label">{lbl}</label>
            <div className="mfx-input-wrap">
              <input
                value={userForm[k]}
                onChange={(e) => setUserForm((f) => ({ ...f, [k]: e.target.value }))}
              />
            </div>
          </div>
        ))}

        {/* Side-by-side color pickers */}
        <div className="fx-drawer-grid-2" style={{ gap: 12 }}>
          <div className="mfx-field">
            <label className="mfx-field-label">Profile text colour</label>
            <input
              type="color"
              value={userForm.textColour}
              onChange={(e) => setUserForm((f) => ({ ...f, textColour: e.target.value }))}
              style={{ width: '100%', height: 36, border: '1px solid var(--alpha-border)', borderRadius: 5, cursor: 'pointer', background: 'var(--alpha-input-bg)' }}
            />
          </div>
          <div className="mfx-field">
            <label className="mfx-field-label">Profile background colour</label>
            <input
              type="color"
              value={userForm.bgColour}
              onChange={(e) => setUserForm((f) => ({ ...f, bgColour: e.target.value }))}
              style={{ width: '100%', height: 36, border: '1px solid var(--alpha-border)', borderRadius: 5, cursor: 'pointer', background: 'var(--alpha-input-bg)' }}
            />
          </div>
        </div>

        {/* Store Checklist (135px MFXCheckListView) */}
        <div className="mfx-field">
          <label className="mfx-field-label">Select Stores</label>
          <div style={{ border: '1px solid var(--alpha-border)', borderRadius: 5, height: 135, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {stores.map((s) => {
              const checked = userForm.storeIds.includes(s.storeID);
              return (
                <label key={s.storeID} className="mfx-checkbox">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setUserForm((f) => ({
                        ...f,
                        storeIds: e.target.checked
                          ? [...f.storeIds, s.storeID]
                          : f.storeIds.filter((id) => id !== s.storeID),
                      }))
                    }
                  />
                  <span>{s.storeName}</span>
                </label>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          className="mfx-btn mfx-btn-outline-primary"
          onClick={() => setPermDrawerOpen(true)}
        >
          Modify Staff Permissions ({userForm.permissionIds.length})
        </button>

        {editingUser && (
          <button
            type="button"
            className="mfx-btn mfx-btn-outline-primary"
            onClick={() => setSecurityDrawerOpen(true)}
          >
            Security Settings
          </button>
        )}

        <button
          type="button"
          className="mfx-btn mfx-btn-primary"
          disabled={saving}
          onClick={handleSaveUser}
          style={{ height: 42, width: '100%' }}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </SlideOverDrawer>

      {/* Drawer 3: Nested Edit Permissions Checklist */}
      <SlideOverDrawer
        open={permDrawerOpen}
        title="Edit permissions"
        onClose={() => setPermDrawerOpen(false)}
        zIndexOffset={10}
        leftAction={
          <button
            type="button"
            className="mfx-btn-subtle"
            aria-label="Back to user"
            onClick={() => setPermDrawerOpen(false)}
            style={{ fontSize: 18, fontWeight: 700 }}
          >
            &lsaquo;
          </button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {allPermissions.map((p) => {
            const checked = userForm.permissionIds.includes(p.permissionID);
            return (
              <label key={p.permissionID} className="mfx-checkbox">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    setUserForm((f) => ({
                      ...f,
                      permissionIds: e.target.checked
                        ? [...f.permissionIds, p.permissionID]
                        : f.permissionIds.filter((id) => id !== p.permissionID),
                    }))
                  }
                />
                <span>{p.permissionName}</span>
              </label>
            );
          })}
        </div>
      </SlideOverDrawer>

      {/* Drawer 4: Nested Security Settings (Password Reset + Passkeys) */}
      <SlideOverDrawer
        open={securityDrawerOpen && Boolean(editingUser)}
        title="Security settings"
        onClose={() => setSecurityDrawerOpen(false)}
        zIndexOffset={10}
        leftAction={
          <button
            type="button"
            className="mfx-btn-subtle"
            aria-label="Back to user"
            onClick={() => setSecurityDrawerOpen(false)}
            style={{ fontSize: 18, fontWeight: 700 }}
          >
            &lsaquo;
          </button>
        }
      >
        {editingUser && (
          <>
            <div
              style={{
                border: '1px solid var(--alpha-border-light)',
                borderRadius: 8,
                padding: 12,
                background: 'var(--alpha-surface-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--alpha-text-dark)' }}>
                Password Reset
              </div>
              <div style={{ fontSize: 12, color: 'var(--alpha-text)', lineHeight: 1.4 }}>
                Prompt <strong>{editingUser.username}</strong> to choose a new password on their next sign-in.
              </div>
              <button
                type="button"
                className="mfx-btn mfx-btn-outline"
                onClick={async () => {
                  const ok = await dialogPane.showConfirm(
                    'Reset Password',
                    `Reset password for ${editingUser.username}? They will be prompted to choose a new password on next sign-in.`
                  );
                  if (!ok) return;
                  try {
                    await userApi.resetPassword(editingUser.userID);
                    await dialogPane.showInfo('Password Reset', 'Password has been reset.');
                  } catch (err) {
                    await dialogPane.showError('Failed to reset password', err);
                  }
                }}
              >
                Request Password Reset
              </button>
            </div>

            {!config.mockMode && (
              <UserPasskeyAdminSection userId={editingUser.userID} username={editingUser.username} />
            )}
          </>
        )}
      </SlideOverDrawer>
    </div>
  );
}
