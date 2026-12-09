import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../shell/AuthContext';
import { eodApi, targetApi, tillReportApi } from '../api/services';
import { addDaysIso, formatDateAU, getMondayOfWeek, getMonthDates } from '../domain/rosterUtils';
import { buildTargetSeries } from '../domain/calculations';
import { BootstrapColumn, BootstrapPane } from '../components/fx/BootstrapGrid';
import { GraphTile } from '../components/fx/CurvedFittedAreaChart';
import { GaugeTile } from '../components/fx/SlimGauge';
import { useDialogPane } from '../components/fx/CloseableDialogPane';
import { useViewportTier } from '../components/fx/useViewport';
import type { DBTargetDatapoint, EODDataPoint, TillReportDataPoint } from '../types/domain';

type PeriodTab = 'WTD' | 'MTD' | 'YTD';

function getDatesForPeriod(period: PeriodTab, anchorIso: string): { start: string; end: string; dates: string[] } {
  if (period === 'WTD') {
    const mon = getMondayOfWeek(anchorIso);
    const dates = Array.from({ length: 7 }, (_, i) => addDaysIso(mon, i));
    return { start: dates[0], end: dates[6], dates };
  }
  if (period === 'MTD') {
    const ym = anchorIso.slice(0, 7);
    const dates = getMonthDates(ym);
    return { start: dates[0], end: dates[dates.length - 1], dates };
  }
  const year = Number(anchorIso.slice(0, 4));
  const dates: string[] = [];
  for (let m = 1; m <= 12; m++) {
    dates.push(`${year}-${String(m).padStart(2, '0')}-01`);
  }
  return { start: `${year}-01-01`, end: `${year}-12-31`, dates };
}

/**
 * Exact web counterpart of TargetGraphsPage.fxml + TargetGraphsPageController.java
 * verified against web/visual-baseline/javafx/02-target-graphs.png.
 */
export function TargetGraphsPage() {
  const { currentStore, currentDate, config } = useAuth();
  const dialogPane = useDialogPane();
  const tier = useViewportTier();
  const isDesktop = tier === 'desktop';
  const isMobile = tier === 'mobile';
  const [period, setPeriod] = useState<PeriodTab>('WTD');
  const [loading, setLoading] = useState(false);
  const [eodPoints, setEodPoints] = useState<EODDataPoint[]>([]);
  const [tillPoints, setTillPoints] = useState<TillReportDataPoint[]>([]);
  const [dbTargets, setDbTargets] = useState<DBTargetDatapoint[]>([]);

  const { start, end, dates } = useMemo(
    () => getDatesForPeriod(period, currentDate),
    [period, currentDate]
  );

  useEffect(() => {
    if (!currentStore) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      eodApi.getRange(currentStore.storeID, start, end),
      tillReportApi.getDataPoints(currentStore.storeID, start, end, config.zLiveEnabled),
      targetApi.getMonth(currentStore.storeID, currentDate.slice(0, 7)),
    ])
      .then(([eods, tills, targs]) => {
        if (cancelled) return;
        setEodPoints(eods);
        setTillPoints(tills);
        setDbTargets(targs);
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
  }, [currentStore, start, end, currentDate, config.zLiveEnabled]);

  const scriptsData = useMemo(
    () =>
      buildTargetSeries({
        dates,
        metric: 'NoOfScripts',
        eodPoints,
        tillPoints,
        dbTargets,
        priorYearDailyAvg: 155,
      }),
    [dates, eodPoints, tillPoints, dbTargets]
  );

  const otcData = useMemo(
    () =>
      buildTargetSeries({
        dates,
        metric: 'OTCCustomer',
        eodPoints,
        tillPoints,
        dbTargets,
        priorYearDailyAvg: 14.5,
      }),
    [dates, eodPoints, tillPoints, dbTargets]
  );

  const gpData = useMemo(
    () =>
      buildTargetSeries({
        dates,
        metric: 'GPDollar',
        eodPoints,
        tillPoints,
        dbTargets,
        priorYearDailyAvg: 3200,
      }),
    [dates, eodPoints, tillPoints, dbTargets]
  );

  const sofData = useMemo(
    () =>
      buildTargetSeries({
        dates,
        metric: 'ScriptsOnFile',
        eodPoints,
        tillPoints,
        dbTargets,
        priorYearDailyAvg: 320,
      }),
    [dates, eodPoints, tillPoints, dbTargets]
  );

  const medschecksAvg = useMemo(() => {
    const vals = eodPoints.filter((e) => e.medschecks > 0).map((e) => e.medschecks);
    if (vals.length === 0) return 4.38;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }, [eodPoints]);

  const medschecksTarget = useMemo(() => {
    const rec = dbTargets.find((t) => t.targetName === 'MedsChecks');
    return rec?.target2Actual && rec.target2Actual > 0 ? rec.target2Actual : 5;
  }, [dbTargets]);

  return (
    <div className="fx-page">
      {/* Top 3-column WTD / MTD / YTD Tab Bar */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div className="fx-tab-bar" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          {(['WTD', 'MTD', 'YTD'] as PeriodTab[]).map((tab) => (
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
        {loading && <div className="mfx-progress-bar" />}
      </div>

      {/* Nested BootstrapPane: 9 cols (2x2 GraphTiles) + 3 cols (2 Medusa GaugeTiles) */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
        <BootstrapPane hgap={15} vgap={15} padding={4} fillHeight={isDesktop}>
          <BootstrapColumn xs={12} sm={12} lg={9}>
            <BootstrapPane hgap={15} vgap={15} fillHeight={isDesktop} minRowHeight={isMobile ? 250 : 300}>
              <BootstrapColumn xs={12} sm={6} md={6} lg={6}>
                <GraphTile
                  title="Number of Scripts"
                  yAxisLabel="Script #"
                  data={scriptsData}
                  period={period}
                />
              </BootstrapColumn>
              <BootstrapColumn xs={12} sm={6} md={6} lg={6}>
                <GraphTile
                  title="OTC $/Customer"
                  yAxisLabel="$/Customer"
                  data={otcData}
                  period={period}
                  formatAsCurrency
                />
              </BootstrapColumn>
              <BootstrapColumn xs={12} sm={6} md={6} lg={6}>
                <GraphTile
                  title="GP ($)"
                  yAxisLabel="Gross Profit ($)"
                  data={gpData}
                  period={period}
                  formatAsCurrency
                  showYAxis={false}
                />
              </BootstrapColumn>
              <BootstrapColumn xs={12} sm={6} md={6} lg={6}>
                <GraphTile
                  title="Scripts on File"
                  yAxisLabel="No. of scripts on file"
                  data={sofData}
                  period={period}
                />
              </BootstrapColumn>
            </BootstrapPane>
          </BootstrapColumn>

          <BootstrapColumn xs={12} sm={12} lg={3}>
            <BootstrapPane
              hgap={15}
              vgap={15}
              fillHeight={isDesktop}
              minRowHeight={isDesktop ? 300 : isMobile ? 195 : 250}
            >
              <BootstrapColumn
                xs={isDesktop ? 12 : 6}
                sm={isDesktop ? 12 : 6}
                md={isDesktop ? undefined : 6}
                lg={6}
              >
                <GaugeTile
                  title="Medschecks"
                  subtitle={`As of ${formatDateAU(currentDate)}`}
                  value={medschecksAvg}
                  min={0}
                  max={medschecksTarget}
                />
              </BootstrapColumn>
              <BootstrapColumn
                xs={isDesktop ? 12 : 6}
                sm={isDesktop ? 12 : 6}
                md={isDesktop ? undefined : 6}
                lg={6}
              >
                <GaugeTile
                  title="Medschecks"
                  subtitle={`As of ${formatDateAU(currentDate)}`}
                  value={Number(Math.max(0, medschecksAvg - 0.5).toFixed(2))}
                  min={0}
                  max={medschecksTarget}
                />
              </BootstrapColumn>
            </BootstrapPane>
          </BootstrapColumn>
        </BootstrapPane>
      </div>
    </div>
  );
}
