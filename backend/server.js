// ================================================================
// server.js — Serveur principal Express + WebSocket
// Routes REST API + diffusion temps réel vers le frontend
// ================================================================
require('dotenv').config();
const express = require('express');
const http    = require('http');
const WebSocket = require('ws');
const cors    = require('cors');
const path    = require('path');
const { logger } = require('./logger');
const binance = require('./binance');

const trader  = require('./trader');

const app    = express();
const server = http.createServer(app);
const wss    = new WebSocket.Server({ server, path: '/ws' });
const PORT   = process.env.PORT || 3000;

// ================================================================
// MIDDLEWARE
// ================================================================
app.use(cors({ origin: '*' }));
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));

// Logger des requêtes HTTP
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) {
    logger.info(`${req.method} ${req.path}`);
  }
  next();
});

// ================================================================
// ROUTES API REST
// ================================================================

/**
 * GET /api/status — Statut général du bot et de la connexion
 */
app.get('/api/status', async (req, res) => {
  try {
    const conn = await binance.testConnection();
    res.json({
      bot:     trader.getState(),
      binance: conn,
      mode:    process.env.TRADE_MODE || 'testnet',
      version: '2.0.0',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/bot/start — Démarrer le bot
 */
app.post('/api/bot/start', async (req, res) => {
  if (trader.isRunning) {
    return res.json({ success: false, message: 'Bot déjà en cours' });
  }
  const result = await trader.start();
  res.json(result);
});

/**
 * POST /api/bot/stop — Arrêter le bot
 */
app.post('/api/bot/stop', async (req, res) => {
  const result = await trader.stop();
  res.json(result);
});

/**
 * GET /api/bot/state — État complet du bot
 */
app.get('/api/bot/state', (req, res) => {
  res.json(trader.getState());
});

/**
 * GET /api/account — Informations du compte Binance
 */
app.get('/api/account', async (req, res) => {
  try {
    const account = await binance.getAccount();
    res.json(account);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/price/:symbol — Prix actuel d'une paire
 */
app.get('/api/price/:symbol', async (req, res) => {
  try {
    const price = await binance.getPrice(req.params.symbol.toUpperCase());
    const stats = await binance.get24hrStats(req.params.symbol.toUpperCase());
    res.json({ price, ...stats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/klines/:symbol — Données OHLCV (bougies)
 */
app.get('/api/klines/:symbol', async (req, res) => {
  try {
    const { interval = '1m', limit = 100 } = req.query;
    const klines = await binance.getKlines(req.params.symbol.toUpperCase(), interval, parseInt(limit));
    res.json(klines);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/orderbook/:symbol — Carnet d'ordres
 */
app.get('/api/orderbook/:symbol', async (req, res) => {
  try {
    const book = await binance.getOrderBook(req.params.symbol.toUpperCase(), 10);
    res.json(book);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/trades — Historique des trades du bot
 */
app.get('/api/trades', (req, res) => {
  res.json({
    trades: trader.trades,
    stats:  trader.stats,
    total:  trader.trades.length,
  });
});

/**
 * GET /api/ticker — Prix de plusieurs paires en même temps
 */
app.get('/api/ticker', async (req, res) => {
  try {
    const pairs = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT'];
    const results = await Promise.allSettled(
      pairs.map(p => binance.get24hrStats(p))
    );

    const ticker = {};
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') ticker[pairs[i]] = r.value;
    });

    res.json(ticker);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/trade/manual — Exécuter un trade manuel (BUY/SELL)
 */
app.post('/api/trade/manual', async (req, res) => {
  try {
    const { side, amount } = req.body;
    if (!['BUY', 'SELL'].includes(side)) {
      return res.status(400).json({ error: 'side doit être BUY ou SELL' });
    }

    const price = await binance.getPrice(trader.pair);
    const amountUsdt = parseFloat(amount) || trader.amount;

    const order = await binance.marketOrder(trader.pair, side, amountUsdt);
    logger.info(`🖱 Trade manuel: ${side} ${trader.pair} @ ${price}`);
    res.json({ success: true, order, price });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/config — Modifier la configuration du bot à chaud
 */
app.post('/api/config', (req, res) => {
  const { pair, amount, strategy, stopLoss, takeProfit } = req.body;

  if (pair)       trader.pair = pair;
  if (amount)     trader.amount = parseFloat(amount);
  if (strategy)   trader.strategy = strategy;
  if (stopLoss)   trader.stopLoss = parseFloat(stopLoss);
  if (takeProfit) trader.takeProfit = parseFloat(takeProfit);

  logger.info(`⚙️ Config mise à jour: ${JSON.stringify(req.body)}`);
  res.json({ success: true, config: { pair: trader.pair, amount: trader.amount, strategy: trader.strategy } });
});

// ================================================================
// WEBSOCKET — Temps réel pour le dashboard
// ================================================================
wss.on('connection', (ws, req) => {
  logger.info(`🔌 Nouveau client WebSocket connecté (${req.socket.remoteAddress})`);
  trader.addListener(ws);

  // Ping pour garder la connexion vivante
  const pingInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    }
  }, 30000);

  ws.on('message', async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      logger.info(`WS message: ${msg.type}`);

      // Commandes depuis le frontend
      switch (msg.type) {
        case 'START_BOT':
          if (!trader.isRunning) await trader.start();
          break;
        case 'STOP_BOT':
          if (trader.isRunning) await trader.stop();
          break;
        case 'GET_STATE':
          ws.send(JSON.stringify({ type: 'STATE', data: trader.getState() }));
          break;
        case 'UPDATE_CONFIG':
          if (msg.data.pair)       trader.pair = msg.data.pair;
          if (msg.data.amount)     trader.amount = parseFloat(msg.data.amount);
          if (msg.data.strategy)   trader.strategy = msg.data.strategy;
          if (msg.data.stopLoss)   trader.stopLoss = parseFloat(msg.data.stopLoss);
          if (msg.data.takeProfit) trader.takeProfit = parseFloat(msg.data.takeProfit);
          ws.send(JSON.stringify({ type: 'CONFIG_UPDATED', data: msg.data }));
          break;
      }
    } catch (err) {
      logger.error(`WS message error: ${err.message}`);
    }
  });

  ws.on('close', () => {
    clearInterval(pingInterval);
    trader.removeListener(ws);
    logger.info('🔌 Client WebSocket déconnecté');
  });

  ws.on('error', (err) => {
    logger.error(`WS error: ${err.message}`);
  });
});

// Broadcast du prix en temps réel toutes les 2s
setInterval(async () => {
  if (wss.clients.size === 0 || !trader.isRunning) return;
  try {
    const price = await binance.getPrice(trader.pair);
    if (trader.position) {
      trader.position.currentPnl =
        (price - trader.position.entryPrice) / trader.position.entryPrice * trader.amount;
    }
    wss.clients.forEach(ws => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'PRICE_UPDATE', data: { price, pair: trader.pair, timestamp: Date.now() } }));
      }
    });
  } catch { /* ignore */ }
}, 2000);

// ================================================================
// DÉMARRAGE
// ================================================================
server.listen(PORT, async () => {
    await binance.syncTime();
  logger.info(`\n${'='.repeat(60)}`);
  logger.info(`  🤖 AutoTrader Bot v2.0 — Démarré`);
  logger.info(`  🌐 Dashboard: http://localhost:${PORT}`);
  logger.info(`  🔌 WebSocket: ws://localhost:${PORT}/ws`);
  logger.info(`  💹 Mode: ${(process.env.TRADE_MODE || 'testnet').toUpperCase()}`);
  logger.info(`  📊 Paire: ${process.env.TRADE_PAIR || 'BTCUSDT'}`);
  logger.info(`${'='.repeat(60)}\n`);
});

// Gestion des erreurs non catchées
process.on('unhandledRejection', (err) => {
  logger.error(`Unhandled rejection: ${err.message}`);
});

process.on('SIGTERM', async () => {
  logger.info('SIGTERM reçu — Arrêt propre...');
  if (trader.isRunning) await trader.stop();
  server.close(() => process.exit(0));
});
