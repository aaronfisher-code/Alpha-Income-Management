import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import {
  eodApi,
  leaveApi,
  rosterApi,
  targetApi,
  tillReportApi,
} from '../api/services';
import {
  buildTargetDashboard,
  getTargetPeriodWindow,
  shiftTargetAnchor,
  type TargetPeriod,
} from '../domain/targets';
import { BootstrapColumn, BootstrapPane } from '../components/fx/BootstrapGrid';
import { GraphTile } from '../components/fx/CurvedFittedAreaChart';
import { GaugeTile } from '../components/fx/SlimGauge';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { useViewportTier } from '../components/fx/useViewport';
import type {
  DBTargetDatapoint,
  EODDataPoint,
  LeaveRequest,
  Shift,
  TillReportDataPoint,
} from '../types/domain';

const FALLBACK_STORE = { storeID: 0, storeName: '', storeHours: 8 };

export function TargetGraphsPage() {
  const { currentStore, currentDate, config } = useAuth();
  const dialogPane = useDialogPane();
  const tier = useViewportTier();
  const isDesktop = tier === 'desktop';
  const isMobile = tier === 'mobile';

  const todayDate = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [period, setPeriod] = useState<TargetPeriod>('WTD');
  const [anchorDate, setAnchorDate] = useState<string>(currentDate);
  const [loading, setLoading] = useState(false);

  const [eodPoints, setEodPoints] = useState<EODDataPoint[]>([]);
  const [tillPoints, setTillPoints] = useState<TillReportDataPoint[]>([]);
  const [dbTargets, setDbTargets] = useState<DBTargetDatapoint[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [modifications, setModifications] = useState<Shift[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);

  const periodWindow = useMemo(
    () => getTargetPeriodWindow(period, anchorDate, todayDate),
    [period, anchorDate, todayDate]
  );

  const isViewingToday = todayDate >= periodWindow.start && todayDate <= periodWindow.end;

  useEffect(() => {
    if (!currentStore) return;
    let cancelled = false;
    setLoading(true);
    const storeId = currentStore.storeID;

    Promise.all([
      eodApi.getRange(storeId, periodWindow.eodFetchStart, periodWindow.end),
      tillReportApi.getDataPoints(storeId, periodWindow.start, periodWindow.end, config.zLiveEnabled),
      Promise.all(periodWindow.months.map((ym) => targetApi.getMonth(storeId, ym))).then((lists) =>
        lists.flat()
      ),
      rosterApi.getShifts(storeId, periodWindow.rosterStart, periodWindow.rosterEnd),
      rosterApi.getModifications(storeId, periodWindow.rosterStart, periodWindow.rosterEnd),
      leaveApi.getRange(storeId, periodWindow.rosterStart, periodWindow.rosterEnd),
    ])
      .then(([eods, tills, targs, fetchedShifts, fetchedMods, fetchedLeaves]) => {
        if (cancelled) return;
        setEodPoints(eods);
        setTillPoints(tills);
        setDbTargets(targs);
        setShifts(fetchedShifts);
        setModifications(fetchedMods);
        setLeaves(fetchedLeaves);
      })
      .catch((err) => {
        if (!cancelled) dialogPane.showError('Error loading target graphs', err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentStore, periodWindow, config.zLiveEnabled, dialogPane]);

  const dashboard = useMemo(
    () =>
      buildTargetDashboard({
        period,
        anchorDate,
        todayDate,
        store: currentStore ?? FALLBACK_STORE,
        eodPoints,
        tillPoints,
        dbTargets,
        shifts,
        modifications,
        leaves,
      }),
    [
      period,
      anchorDate,
      todayDate,
      currentStore,
      eodPoints,
      tillPoints,
      dbTargets,
      shifts,
      modifications,
      leaves,
    ]
  );

  return (
    <div className="fx-page fx-page-compact" style={isDesktop ? { overflow: 'hidden' } : undefined}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            alignItems: isMobile ? 'stretch' : 'stretch',
            gap: isMobile ? 8 : 10,
            minWidth: 0,
          }}
        >
          <div
            className="fx-tab-bar"
            style={{
              gridTemplateColumns: 'repeat(3, 1fr)',
              flex: isMobile ? undefined : 1,
              minWidth: 0,
            }}
          >
            {(['WTD', 'MTD', 'YTD'] as TargetPeriod[]).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`fx-tab-item${period === tab ? ' active' : ''}`}
                onClick={() => setPeriod(tab)}
              >
                {tab}
              </button>
            ))}
          </div>

          <div
            className="fx-card"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: isMobile ? 'space-between' : 'center',
              gap: 6,
              padding: isMobile ? '6px 8px' : '0 10px',
              minHeight: isMobile ? 42 : 44,
              flexShrink: 0,
              minWidth: 0,
            }}
          >
            <button
              type="button"
              className="mfx-btn mfx-btn-subtle fx-month-nav-btn"
              aria-label="Previous period"
              onClick={() => setAnchorDate((d) => shiftTargetAnchor(period, d, -1))}
              style={{ minWidth: 32, height: 32, padding: '0 6px' }}
            >
              ‹
            </button>
            <span
              style={{
                fontSize: 13,
                fontWeight: 500,
                color: 'var(--alpha-text-dark)',
                whiteSpace: 'nowrap',
                textAlign: 'center',
                minWidth: isMobile ? 0 : 148,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {dashboard.rangeLabel}
            </span>
            <button
              type="button"
              className="mfx-btn mfx-btn-subtle fx-month-nav-btn"
              aria-label="Next period"
              onClick={() => setAnchorDate((d) => shiftTargetAnchor(period, d, 1))}
              style={{ minWidth: 32, height: 32, padding: '0 6px' }}
            >
              ›
            </button>
            {!isViewingToday && (
              <button
                type="button"
                className="mfx-btn mfx-btn-subtle"
                onClick={() => setAnchorDate(todayDate)}
                style={{
                  height: 28,
                  padding: '0 8px',
                  fontSize: 12,
                  fontWeight: 500,
                  color: 'var(--alpha-primary-text)',
                }}
              >
                Today
              </button>
            )}
          </div>
        </div>
        {loading && <div className="mfx-progress-bar" />}
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: isDesktop ? 'hidden' : 'auto',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <BootstrapPane hgap={12} vgap={12} padding={2} fillHeight={isDesktop}>
          <BootstrapColumn xs={12} sm={12} lg={9}>
            <BootstrapPane
              hgap={12}
              vgap={12}
              fillHeight={isDesktop}
              minRowHeight={isDesktop ? undefined : isMobile ? 240 : 260}
            >
              <BootstrapColumn xs={12} sm={6} md={6} lg={6}>
                <GraphTile series={dashboard.graphs.NoOfScripts} period={period} />
              </BootstrapColumn>
              <BootstrapColumn xs={12} sm={6} md={6} lg={6}>
                <GraphTile series={dashboard.graphs.OTCCustomer} period={period} />
              </BootstrapColumn>
              <BootstrapColumn xs={12} sm={6} md={6} lg={6}>
                <GraphTile series={dashboard.graphs.GPDollar} period={period} />
              </BootstrapColumn>
              <BootstrapColumn xs={12} sm={6} md={6} lg={6}>
                <GraphTile series={dashboard.graphs.ScriptsOnFile} period={period} />
              </BootstrapColumn>
            </BootstrapPane>
          </BootstrapColumn>

          <BootstrapColumn xs={12} sm={12} lg={3}>
            <BootstrapPane
              hgap={12}
              vgap={12}
              fillHeight={isDesktop}
              minRowHeight={isDesktop ? undefined : isMobile ? 195 : 240}
            >
              <BootstrapColumn
                xs={isDesktop ? 12 : 6}
                sm={isDesktop ? 12 : 6}
                md={isDesktop ? undefined : 6}
                lg={6}
              >
                <GaugeTile gauge={dashboard.gauges.medschecks} />
              </BootstrapColumn>
              <BootstrapColumn
                xs={isDesktop ? 12 : 6}
                sm={isDesktop ? 12 : 6}
                md={isDesktop ? undefined : 6}
                lg={6}
              >
                <GaugeTile gauge={dashboard.gauges.smsPatients} />
              </BootstrapColumn>
            </BootstrapPane>
          </BootstrapColumn>
        </BootstrapPane>
      </div>
    </div>
  );
}
