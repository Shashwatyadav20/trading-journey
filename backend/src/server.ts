import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyWebsocket from '@fastify/websocket';
import { env } from './config/env';
import healthRoutes from './routes/health';
import marketRoutes from './routes/market';
import tradingRoutes from './routes/trading';
import websocketRoutes from './websocket/market';
import { marketDataService } from './market/MarketDataService';
import { tradingStateRecovery } from './trading/TradingStateRecovery';

// Ensure trading engine singleton is created at module load time.
// This subscribes TradingEngine to priceStore BEFORE market data starts.
// (Market data only starts after recovery completes in the start() function.)
import './trading/TradingEngine';
import pineRoutes from './routes/pine';
import indianTradingRoutes from './routes/indianTrading';
import aiRoutes from './routes/ai';
import aiBreakoutRoutes from './routes/aiBreakout';
import experimentalPaperRoutes from './routes/experimentalPaper';
import strategy03DataRoutes from './routes/strategy03Data';
import { aiBreakoutLifecycleEngine } from './ai/breakout/AIBreakoutLifecycleEngine';
import { pineLevelService } from './alerts/PineLevelService';
import { scanScheduler } from './indian/swing/ScanScheduler';

const server = Fastify({
  logger: {
    transport: env.NODE_ENV === 'development' ? {
      target: 'pino-pretty',
      options: {
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    } : undefined
  }
});

// Configure CORS
//
// Production policy (NODE_ENV !== 'development'):
//   - Only explicitly configured origins in FRONTEND_URL (comma-separated) are allowed.
//   - Arbitrary *.vercel.app preview deployments are NOT permitted.
//   - localhost / 127.0.0.1 are NOT permitted.
//
// Development policy (NODE_ENV === 'development'):
//   - All requests are allowed to ease local iteration.
//
const EXPLICIT_PRODUCTION_ORIGINS = [
  'https://trading-journey-three.vercel.app',
  'https://trading-journey-ebcrt1irk-shashwat23.vercel.app',
];

server.register(cors, {
  origin: (origin, cb) => {
    // No origin header (same-origin, curl, server-to-server) → always allow
    if (!origin) return cb(null, true);

    const envOrigins = (env.FRONTEND_URL || '')
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean);

    const allowedOrigins = Array.from(
      new Set([...EXPLICIT_PRODUCTION_ORIGINS, ...envOrigins])
    );

    const cleanOrigin = origin.replace(/\/$/, '');

    // Development: allow everything (localhost, preview deploys, etc.)
    if (env.NODE_ENV === 'development') {
      return cb(null, true);
    }

    // Production: only explicitly configured origins (never wildcard *)
    if (allowedOrigins.includes(cleanOrigin)) {
      return cb(null, true);
    }

    server.log.warn(
      `[CORS] Rejected origin: ${origin} (allowed: ${allowedOrigins.join(', ')})`
    );
    return cb(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type'],
  credentials: true,
  optionsSuccessStatus: 204,
});

// Register WebSocket
server.register(fastifyWebsocket);

// Register routes
server.register(healthRoutes);
server.register(marketRoutes);
server.register(tradingRoutes);
server.register(websocketRoutes);
server.register(pineRoutes);
server.register(indianTradingRoutes);
server.register(aiRoutes);
server.register(aiBreakoutRoutes);
server.register(experimentalPaperRoutes);
server.register(strategy03DataRoutes);

// Graceful shutdown
const closeListeners = ['SIGINT', 'SIGTERM'];
let shutdownInFlight = false;
closeListeners.forEach(signal => {
  process.on(signal, async () => {
    if (shutdownInFlight) return;
    shutdownInFlight = true;
    server.log.info(`${signal} signal received: closing HTTP server`);
    marketDataService.stop();
    scanScheduler.stop();
    try {
      const { dailyScannerScheduler } = await import("./indian/swing/DailyScannerScheduler");
      dailyScannerScheduler.stop();
    } catch {}
    try {
      const { strategy03ShadowService } = await import("./indian/swing/research/strategy03/Strategy03ShadowService");
      strategy03ShadowService.stop();
    } catch {}
    try {
      const { strategy03FourHourMonitoringService } = await import(
        "./indian/swing/research/strategy03/prebreakout/Strategy03FourHourMonitoringService"
      );
      strategy03FourHourMonitoringService.stop();
    } catch {}
    try {
      const { aiUniverseProductionService } = await import(
        "./ai/breakout/AIUniverseProductionService"
      );
      aiUniverseProductionService.stopBackgroundRefreshScheduler();
    } catch {}
    try {
      const { livePaperMarketFeedService } = await import(
        "./paper/LivePaperMarketFeedService"
      );
      livePaperMarketFeedService.stopBackgroundMonitor();
    } catch {}
    try {
      const { fiveMinuteObservationScheduler } = await import(
        "./ai/breakout/FiveMinuteObservationScheduler"
      );
      fiveMinuteObservationScheduler.stop();
    } catch {}
    try {
      const { getSingletonNseMarketDataRefreshEngine } = await import(
        "./market/NseMarketDataRefreshEngine"
      );
      const stopRes = await getSingletonNseMarketDataRefreshEngine().stopSchedulerAsync(10_000);
      if (stopRes.timedOut) {
        server.log.warn("[MarketDataRefreshEngine] Shutdown drain timed out; uncommitted cursors preserved for restart recovery.");
      }
    } catch {}
    try {
      await server.close();
      server.log.info('HTTP server closed');
      process.exit(0);
    } catch (err) {
      server.log.error(err);
      process.exit(1);
    }
  });
});

const start = async () => {
  try {
    // ─── Step 1: Recover persisted state BEFORE market ticks begin ────────────
    // This is CRITICAL for ordering: market tick processing must not start
    // until all OPEN positions and PENDING orders are restored into memory.
    // If recovery fails, we treat it as a fatal startup error unless Supabase keys are missing in dev.
    server.log.info('[Recovery] Starting trading state recovery...');
    try {
      const { positions, pendingOrders } = await tradingStateRecovery.recover();
      server.log.info(
        `[Recovery] Restored ${positions} open position(s) and ${pendingOrders} pending order(s).`
      );
      const aiBreakoutRecovery = await aiBreakoutLifecycleEngine.recoverStateOnRestart();
      server.log.info(
        `[Recovery] AI Breakout Paper Ledger recovered ${aiBreakoutRecovery.recoveredSetupsCount} setup(s) and ${aiBreakoutRecovery.recoveredOpenTradesCount} open paper position(s).`
      );
    } catch (recoveryErr: any) {
      if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_URL) {
        server.log.warn(
          `[Recovery] Supabase credentials not configured — starting server with empty in-memory state.`
        );
      } else {
        server.log.error(
          `[Recovery] FATAL: Failed to recover trading state. Market tick processing will NOT start.`
        );
        server.log.error(`[Recovery] Error detail: ${recoveryErr.message}`);
        process.exit(1);
      }
    }

    // ─── Step 2: Start market data (ticks now have full state in memory) ──────
    marketDataService.start();

    // ─── Step 2b: Start Pine Level Service (subscribes to priceStore) ─────────
    pineLevelService.start();

    // ─── Step 2c: Start NSE swing scan daily scheduler (15:45 IST trigger) ─────
    // Triggers once per NSE trading day; skips weekends, holidays, and days
    // where a scan already exists. Non-fatal if Supabase is not configured.
    scanScheduler.start();

    // ─── Step 2c: Auto-connect Dhan Real-Time WebSocket Feed if configured ────
    try {
      const { dhanMarketFeedProvider } = await import("./indian/market/DhanMarketFeedProvider");
      const { dhanAuthService } = await import("./indian/broker/DhanAuthService");
      if (dhanAuthService.isConfigured()) {
        dhanMarketFeedProvider.connect().catch(() => {});
      }
    } catch {
      // Ignore startup feed connection errors
    }

    // ─── Step 2d: Start Daily Scanner Scheduler if enabled ────────────────────
    try {
      const { dailyScannerScheduler } = await import("./indian/swing/DailyScannerScheduler");
      if (env.ENABLE_AUTOMATIC_DAILY_SCAN) {
        dailyScannerScheduler.start();
      }
    } catch (schedErr) {
      server.log.warn(`[Scheduler] Failed to start Daily Scanner Scheduler: ${schedErr}`);
    }

    // ─── Step 2e: Register Strategy 03 Read-Only Shadow Scheduler (15:45 IST) ─
    try {
      const { strategy03ShadowService } = await import("./indian/swing/research/strategy03/Strategy03ShadowService");
      strategy03ShadowService.start({ logger: server.log });
    } catch (s03Err) {
      server.log.warn(`[Scheduler] Failed to register Strategy03ShadowService: ${s03Err}`);
    }

    // ─── Step 2f: Bootstrap Strategy 03 4H Session-Block Monitoring Scheduler ─
    try {
      const { strategy03FourHourMonitoringService } = await import(
        "./indian/swing/research/strategy03/prebreakout/Strategy03FourHourMonitoringService"
      );
      await strategy03FourHourMonitoringService.start({ logger: server.log });
    } catch (s034hErr) {
      server.log.warn(`[Scheduler] Failed to bootstrap Strategy03FourHourMonitoringService: ${s034hErr}`);
    }

    // ─── Step 2f: Hydrate Paper Trading Engine from Supabase ──────────────────
    let hydratedPaperAutoEnabled = false;
    let hydratedPaperEntriesPaused = false;
    try {
      const { automatedBreakoutPaperTradingEngine } = await import(
        "./paper/AutomatedBreakoutPaperTradingEngine"
      );
      await automatedBreakoutPaperTradingEngine.hydrateFromDurableStorageAsync();
      const paperSnap = automatedBreakoutPaperTradingEngine.getSnapshot();
      hydratedPaperAutoEnabled = Boolean(paperSnap.autoPaperTradingEnabled);
      hydratedPaperEntriesPaused = Boolean(paperSnap.entriesPaused);
      server.log.info(
        `[PaperEngine] Hydrated from production storage (openPositions=${paperSnap.openPaperPositions.length}, autoPaperTradingEnabled=${hydratedPaperAutoEnabled}, entriesPaused=${hydratedPaperEntriesPaused}, killSwitchActive=${paperSnap.killSwitchActive}).`
      );
    } catch (paperHydrateErr) {
      server.log.warn(`[PaperEngine] Failed to hydrate from production storage: ${paperHydrateErr}`);
    }

    // ─── Step 2g: Hydrate AI Stock Universe & Start Controlled Batch Refresh ──
    try {
      const { aiStockPatternAndPaperTradeEngine } = await import(
        "./ai/breakout/AIStockPatternAndPaperTradeEngine"
      );
      const { aiUniverseProductionService } = await import(
        "./ai/breakout/AIUniverseProductionService"
      );
      aiStockPatternAndPaperTradeEngine.updateAutomationControls({
        autoPaperTradeEnabled: hydratedPaperAutoEnabled,
        entriesPaused: hydratedPaperEntriesPaused,
        ...(hydratedPaperAutoEnabled
          ? { patternDetectionEnabled: true, breakoutMonitoringEnabled: true }
          : {}),
      });
      const telemetry = await aiStockPatternAndPaperTradeEngine.hydrateFromProductionSourcesAsync();
      server.log.info(
        `[AIUniverse] Hydrated ${telemetry.totalSymbolsEvaluated}/${telemetry.totalUniverseSize} symbols (status=${telemetry.dataStatus}, source=${telemetry.dataSource}).`
      );
      aiUniverseProductionService.startBackgroundRefreshScheduler({
        getExistingRowsBySymbol: () =>
          aiStockPatternAndPaperTradeEngine.getPersistedRowsBySymbol(),
        onPriority15mCycle: async () => {
          await aiStockPatternAndPaperTradeEngine.runBackgroundPriority15mCycleForApprovedUsersAsync();
        },
        onBatchRefreshed: async (rows, updatedTelemetry) => {
          await aiStockPatternAndPaperTradeEngine.evaluatePersistedUniverseRowsAsync(
            rows,
            updatedTelemetry
          );
        },
        intervalMs: 60_000,
        batchSize: 40,
      });
      server.log.info(
        "[AutonomousPaperLoop] Active 60s execution cycle bound to approved operator users during NSE market hours (09:15-15:30 IST), liveTrading=false, brokerExecution=false."
      );
      void aiStockPatternAndPaperTradeEngine.runBackgroundPriority15mCycleForApprovedUsersAsync().catch(() => undefined);
    } catch (aiUnivErr) {
      server.log.warn(`[AIUniverse] Failed to bootstrap production universe: ${aiUnivErr}`);
    }

    // ─── Step 2i: Initialize Singleton NSE Market Data Refresh Engine (data-only) ─
    try {
      const { getSingletonNseMarketDataRefreshEngine } = await import(
        "./market/NseMarketDataRefreshEngine"
      );
      const { aiStockPatternAndPaperTradeEngine } = await import(
        "./ai/breakout/AIStockPatternAndPaperTradeEngine"
      );
      const { paperTradingOperationsEngine } = await import(
        "./paper/PaperTradingOperationsEngine"
      );
      const refreshEngine = getSingletonNseMarketDataRefreshEngine({
        getUniverseSymbols: () =>
          Array.from(
            aiStockPatternAndPaperTradeEngine.getPersistedRowsBySymbol().keys()
          ),
        getOpenPositionSymbols: () =>
          paperTradingOperationsEngine
            .getOpenPositions()
            .map((p) => p.symbol),
        getExistingRow: (sym) =>
          aiStockPatternAndPaperTradeEngine
            .getPersistedRowsBySymbol()
            .get(sym) ?? null,
        upsertRow: (row) => {
          aiStockPatternAndPaperTradeEngine
            .getPersistedRowsBySymbol()
            .set(row.symbol, row);
        },
      });
      await refreshEngine.hydrateStateAsync();
      const schedRes = refreshEngine.startScheduler({
        intervalMs: 30_000,
        enabled: process.env.ENABLE_NSE_MARKET_DATA_SCHEDULER === "true",
      });
      server.log.info(
        `[MarketDataRefreshEngine] Initialized (schedulerStarted=${schedRes.started}, reason=${schedRes.reason}).`
      );
    } catch (mdErr) {
      server.log.warn(`[MarketDataRefreshEngine] Startup initialization failed: ${mdErr}`);
    }

    // ─── Step 2h: Start Live Open-Position Paper Trading Monitor ─────────────
    try {
      const { livePaperMarketFeedService } = await import(
        "./paper/LivePaperMarketFeedService"
      );
      livePaperMarketFeedService.startBackgroundMonitor(15_000);
    } catch (paperFeedErr) {
      server.log.warn(`[PaperLiveFeed] Failed to start monitor: ${paperFeedErr}`);
    }

    // ─── Step 2i: Start 5-Minute Observation-Only Breakout Scheduler ─────────
    try {
      const { fiveMinuteObservationScheduler } = await import(
        "./ai/breakout/FiveMinuteObservationScheduler"
      );
      fiveMinuteObservationScheduler.start();
      server.log.info(
        "[5mObservationScheduler] Started in STRICT OBSERVATION-ONLY mode (paper trade execution disabled)."
      );
    } catch (obsErr) {
      server.log.warn(`[5mObservationScheduler] Failed to start: ${obsErr}`);
    }

    // ─── Step 3: Start HTTP server ────────────────────────────────────────────
    await server.listen({ port: env.PORT, host: '0.0.0.0' });
    server.log.info(`Server is listening on port ${env.PORT}`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
};

start();
