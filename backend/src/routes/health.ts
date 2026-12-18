import { FastifyPluginAsync } from 'fastify';
import { dailyScanPersistenceService } from '../db/DailyScanPersistenceService';

const healthRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/health', async (_request, reply) => {
    const persistenceHealth = await dailyScanPersistenceService.checkPersistenceHealth();
    return reply.send({
      status: 'ok',
      service: 'trading-backend',
      timestamp: new Date().toISOString(),
      persistence: {
        configured: persistenceHealth.configured,
        reachable: persistenceHealth.reachable,
        mode: persistenceHealth.mode,
      },
    });
  });

  /**
   * Dedicated persistence health check endpoint.
   * Safe for monitoring: never leaks database passwords, keys, or JWT tokens.
   */
  fastify.get('/health/persistence', async (_request, reply) => {
    const health = await dailyScanPersistenceService.checkPersistenceHealth();
    const statusCode = health.configured && !health.reachable ? 503 : 200;
    return reply.status(statusCode).send(health);
  });

  /**
   * Strategy 03 4H Monitoring Runtime & Deployment Verification Endpoint (Read-Only).
   * Safe for monitoring: returns scheduler bootstrap status, execution environment,
   * active scheduler instance count, session cycle timestamps, and persistence status
   * without leaking any credentials or secrets.
   */
  fastify.get('/health/strategy03-4h-runtime', async (_request, reply) => {
    const { strategy03FourHourMonitoringService } = await import(
      '../indian/swing/research/strategy03/prebreakout/Strategy03FourHourMonitoringService'
    );
    const runtimeHealth = strategy03FourHourMonitoringService.getDeploymentHealth();
    return reply.send({
      status: 'ok',
      service: 'trading-backend',
      phase: '6.10.19.17',
      researchOnly: true,
      strategy03Active: false,
      executionEnabled: false,
      gitCommitSha: process.env.RENDER_GIT_COMMIT ?? process.env.GIT_COMMIT_SHA ?? null,
      renderServiceId: process.env.RENDER_SERVICE_ID ? 'CONFIGURED' : null,
      runtimeHealth,
    });
  });

  /**
   * Read-only AI Stock Swing Paper Trading & Background Worker Health Endpoint.
   * Safe for monitoring: never exposes Telegram tokens, chat IDs, or DB keys.
   */
  fastify.get('/health/paper-trading', async (_request, reply) => {
    const [
      { automatedBreakoutPaperTradingEngine },
      { aiUniverseProductionService },
      { livePaperMarketFeedService },
      { isTelegramConfigured },
    ] = await Promise.all([
      import('../paper/AutomatedBreakoutPaperTradingEngine'),
      import('../ai/breakout/AIUniverseProductionService'),
      import('../paper/LivePaperMarketFeedService'),
      import('../alerts/telegram/TelegramClient'),
    ]);

    await automatedBreakoutPaperTradingEngine.syncPersistedControlStateAsync({
      force: true,
    });
    const snap = automatedBreakoutPaperTradingEngine.getSnapshot();
    const universeTelemetry = aiUniverseProductionService.getRefreshCursorState();

    return reply.send({
      status: 'ok',
      service: 'trading-backend',
      timestamp: new Date().toISOString(),
      gitCommitSha: process.env.RENDER_GIT_COMMIT ?? process.env.GIT_COMMIT_SHA ?? null,
      renderServiceId: process.env.RENDER_SERVICE_ID ? 'CONFIGURED' : null,
      hydrated: snap.persistenceHealthy,
      persistenceStatus: snap.persistenceStatus,
      persistenceError: snap.persistenceError ?? null,
      openPositionsCount: snap.openPaperPositions.length,
      autoPaperTradingEnabled: snap.autoPaperTradingEnabled,
      entriesPaused: snap.entriesPaused,
      scannerStatus: snap.scannerStatus,
      killSwitchActive: snap.killSwitchActive,
      killSwitchState: snap.killSwitchState,
      telegramConfigured: isTelegramConfigured(),
      telegramStatus: {
        configured: snap.telegramStatus?.configured ?? isTelegramConfigured(),
        lastAlertDeliveredAtIso: snap.telegramStatus?.lastAlertDeliveredAtIso ?? null,
        lastDeliveryError: snap.telegramStatus?.lastDeliveryError ?? null,
        totalSentCount: snap.telegramStatus?.totalSentCount ?? 0,
        totalFailedCount: snap.telegramStatus?.totalFailedCount ?? 0,
      },
      schedulerRunning: universeTelemetry.schedulerRunning,
      liveFeedRunning: livePaperMarketFeedService.isBackgroundMonitorRunning(),
      autonomousExecution: {
        enabled: snap.autoPaperTradingEnabled && !snap.entriesPaused && !snap.killSwitchActive,
        mode:
          snap.autoPaperTradingEnabled && !snap.entriesPaused && !snap.killSwitchActive
            ? 'AUTONOMOUS_PAPER_EXECUTION'
            : snap.entriesPaused
              ? 'PAUSED_NEW_ENTRIES'
              : 'STOPPED',
        cycleIntervalMs: 60_000,
        marketHoursIst: '09:15-15:30',
        schedulerRunning: universeTelemetry.schedulerRunning,
        liveFeedRunning: livePaperMarketFeedService.isBackgroundMonitorRunning(),
      },
      safetyInvariants: snap.safetyInvariants,
    });
  });

  /**
   * Read-only Telegram notification status endpoint on Render.
   * Never exposes bot tokens, chat IDs, or DB credentials.
   */
  fastify.get('/api/notifications/telegram/status', async (_request, reply) => {
    const [
      { automatedBreakoutPaperTradingEngine },
      { mergeTelegramStatusSummary, telegramScannerAlertService },
      { isTelegramConfigured },
    ] = await Promise.all([
      import('../paper/AutomatedBreakoutPaperTradingEngine'),
      import('../notifications/TelegramScannerAlertService'),
      import('../alerts/telegram/TelegramClient'),
    ]);

    await automatedBreakoutPaperTradingEngine.syncPersistedControlStateAsync({
      force: true,
    });
    const snap = automatedBreakoutPaperTradingEngine.getSnapshot();
    const scannerStatus = telegramScannerAlertService.getStatus();
    const mergedStatus = mergeTelegramStatusSummary(
      snap.telegramStatus,
      scannerStatus
    );

    return reply.send({
      ok: true,
      telegramConfigured: mergedStatus.configured,
      configured: mergedStatus.configured,
      totalSentCount: mergedStatus.totalSentCount,
      totalFailedCount: mergedStatus.totalFailedCount,
      lastAlertDeliveredAtIso: mergedStatus.lastAlertDeliveredAtIso,
      lastAttemptAtIso: mergedStatus.lastAttemptAtIso,
      lastDeliveryError: mergedStatus.lastDeliveryError,
      telegramStatus: mergedStatus,
      scannerTelegram: scannerStatus,
    });
  });
};

export default healthRoutes;
