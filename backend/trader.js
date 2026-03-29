// ================================================================
// trader.js — Moteur de trading automatique
// Gère: positions, stop-loss, take-profit, gestion du risque
// ================================================================
const binance = require('./binance');
const { analyze } = require('./strategy');
const { logger, tradeLogger } = require('./logger');

class AutoTrader {
  constructor() {
    this.pair         = process.env.TRADE_PAIR || 'BTCUSDT';
    this.amount       = parseFloat(process.env.TRADE_AMOUNT_USDT) || 10;
    this.interval     = process.env.CANDLE_INTERVAL || '1m';
    this.strategy     = process.env.STRATEGY || 'combined';
    this.stopLoss     = parseFloat(process.env.STOP_LOSS_PERCENT) || 2;
    this.takeProfit   = parseFloat(process.env.TAKE_PROFIT_PERCENT) || 3;
    this.maxHourly    = parseInt(process.env.MAX_TRADES_PER_HOUR) || 6;

    // État interne
    this.isRunning       = false;
    this.position        = null;   // Position ouverte actuelle
    this.trades          = [];     // Historique des trades
    this.candles         = [];     // Dernières bougies
    this.lastAnalysis    = null;   // Dernière analyse technique
    this.balance         = 0;      // Balance USDT
    this.startBalance    = 0;      // Balance au démarrage
    this.loopTimer       = null;   // Timer de la boucle principale
    this.hourlyTrades    = [];     // Timestamps des trades de l'heure
    this.wsListeners     = new Set(); // Clients WebSocket abonnés
    this.stats = {
      totalPnl:    0,
      wins:        0,
      losses:      0,
      bestTrade:   0,
      worstTrade:  0,
      avgDuration: 0,
      totalDuration: 0,
    };
  }

  // ================================================================
  // DÉMARRAGE / ARRÊT
  // ================================================================

  async start() {
    try {
      logger.info(`🚀 Démarrage AutoTrader | Paire: ${this.pair} | Stratégie: ${this.strategy}`);

      // Test de connexion
      const conn = await binance.testConnection();
      if (!conn.success) {
        throw new Error(`Connexion échouée: ${conn.error}`);
      }

      // Balance initiale
      const balInfo = await binance.getBalance('USDT');
      this.balance = balInfo.free;
      this.startBalance = balInfo.free;
      logger.info(`💰 Balance USDT: ${this.balance.toFixed(2)}`);

      // Charger les bougies initiales
      await this.updateCandles();

      this.isRunning = true;
      this._broadcast({ type: 'STATUS', data: { running: true, balance: this.balance } });

      // Boucle principale (toutes les 30s en 1m, ajuste selon l'intervalle)
      const loopDelay = this._getLoopDelay();
      logger.info(`⏱ Boucle de trading: toutes les ${loopDelay / 1000}s`);
      this.loopTimer = setInterval(() => this._mainLoop(), loopDelay);

      // Première exécution immédiate
      await this._mainLoop();

      return { success: true, balance: this.balance };
    } catch (err) {
      logger.error(`❌ Erreur démarrage: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  async stop() {
    this.isRunning = false;
    if (this.loopTimer) clearInterval(this.loopTimer);
    logger.info('🛑 AutoTrader arrêté');

    // Fermer la position ouverte si nécessaire (optionnel)
    if (this.position) {
      logger.warn('⚠️ Position encore ouverte lors de l\'arrêt — à surveiller manuellement');
    }

    this._broadcast({ type: 'STATUS', data: { running: false } });
    return { success: true };
  }

  // ================================================================
  // BOUCLE PRINCIPALE
  // ================================================================

  async _mainLoop() {
    if (!this.isRunning) return;

    try {
      // 1. Mettre à jour les bougies
      await this.updateCandles();

      // 2. Prix actuel
      const currentPrice = this.candles[this.candles.length - 1]?.close || 0;

      // 3. Check stop-loss / take-profit si position ouverte
      if (this.position) {
        const slTriggered = await this._checkStopLoss(currentPrice);
        if (slTriggered) return;

        const tpTriggered = await this._checkTakeProfit(currentPrice);
        if (tpTriggered) return;
      }

      // 4. Vérification minimum de bougies
      if (this.candles.length < 35) {
        logger.warn(`⚠️ Pas assez de bougies (${this.candles.length}/35) — attente de données...`);
        logger.warn(`   💡 Essaie CANDLE_INTERVAL=5m ou 15m dans .env pour plus d'historique`);
        this._broadcastState();
        return;
      }

      // 5. Analyse technique
      const analysis = analyze(this.candles, this.strategy);
      this.lastAnalysis = { ...analysis, timestamp: Date.now(), currentPrice };

      // 5. Diffuser l'analyse aux clients WebSocket
      this._broadcast({ type: 'ANALYSIS', data: this.lastAnalysis });

      // 6. Décision de trading
      await this._executeTradingDecision(analysis, currentPrice);

      // 7. Mise à jour balance
      const bal = await binance.getBalance('USDT');
      this.balance = bal.free;

      // 8. Diffuser l'état global
      this._broadcastState();

    } catch (err) {
      logger.error(`Erreur dans la boucle principale: ${err.message}`);
    }
  }

  // ================================================================
  // DÉCISION DE TRADING
  // ================================================================

  async _executeTradingDecision(analysis, currentPrice) {
    const { action, confidence } = analysis;

    // Vérification du rate limit horaire
    this._cleanHourlyTrades();
    if (this.hourlyTrades.length >= this.maxHourly) {
      logger.warn(`⛔ Limite horaire atteinte (${this.maxHourly} trades/h) — skip`);
      return;
    }

    // Vérification du solde minimum
    if (this.balance < this.amount * 1.01) {
      logger.warn(`⛔ Solde insuffisant: ${this.balance.toFixed(2)} USDT (min: ${this.amount})`);
      return;
    }

    if (action === 'BUY' && !this.position) {
      logger.info(`📊 Signal BUY détecté | Confiance: ${confidence}% | Prix: ${currentPrice}`);
      await this._openPosition(currentPrice);

    } else if (action === 'SELL' && this.position) {
      logger.info(`📊 Signal SELL détecté | Confiance: ${confidence}% | Prix: ${currentPrice}`);
      await this._closePosition(currentPrice, 'SIGNAL');

    } else {
      const dbg = analysis.debugInfo || {};
      const votes = `BUY=${analysis.buyVotes||0}/3 SELL=${analysis.sellVotes||0}/3`;
      const rsi   = (analysis.indicators?.rsi || '?').toString().padStart(5);
      const bbB   = (analysis.indicators?.bbPercentB || 0).toFixed(3);
      const macdH = (analysis.indicators?.macdHistogram || 0).toFixed(4);
      const conf  = analysis.confidence || 0;

      if (action === 'HOLD' && !this.position) {
        // Résumé compact
        logger.info(`⏸ HOLD | ${this.pair} @ ${currentPrice} | RSI:${rsi} BB%B:${bbB} MACD:${macdH} | Votes:${votes} | Conf:${conf}%`);

        // Raison du HOLD (affichée toutes les 5 cycles pour ne pas spammer)
        this._holdLogCounter = (this._holdLogCounter || 0) + 1;
        if (this._holdLogCounter % 5 === 1 && dbg['RSI_MA']) {
          logger.info(`   ├─ RSI_MA : ${dbg['RSI_MA']}`);
          logger.info(`   ├─ MACD   : ${dbg['MACD']}`);
          logger.info(`   ├─ BB     : ${dbg['BB']}`);
          logger.info(`   ├─ ATR    : ${dbg['ATR']}`);
          logger.info(`   └─ Volume : ${dbg['Volume']}`);
          if (analysis.holdReason && analysis.holdReason.length) {
            logger.info(`   🔍 Raison HOLD: ${analysis.holdReason.join(' | ')}`);
          }
        }
      } else if (action === 'BUY' && this.position) {
        logger.info(`⏸ BUY ignoré — position déjà ouverte @ ${this.position.entryPrice}`);
      } else if (action === 'SELL' && !this.position) {
        logger.info(`⏸ SELL ignoré — aucune position ouverte`);
      }
    }
  }

  // ================================================================
  // GESTION DES POSITIONS
  // ================================================================

  async _openPosition(currentPrice) {
    try {
      logger.info(`🟢 Ouverture position LONG ${this.pair} @ ${currentPrice}`);

      // Exécuter l'ordre sur Binance
      const order = await binance.marketOrder(this.pair, 'BUY', this.amount);

      const entryPrice = order.avgPrice || currentPrice;
      const qty = order.executedQty;

      // Calculer SL/TP
      const slPrice = entryPrice * (1 - this.stopLoss / 100);
      const tpPrice = entryPrice * (1 + this.takeProfit / 100);

      this.position = {
        orderId:    order.orderId,
        side:       'LONG',
        entryPrice,
        qty,
        amount:     this.amount,
        openTime:   Date.now(),
        stopLoss:   slPrice,
        takeProfit: tpPrice,
        currentPnl: 0,
      };

      this.hourlyTrades.push(Date.now());

      logger.info(`✅ Position ouverte | Entrée: ${entryPrice} | SL: ${slPrice.toFixed(4)} | TP: ${tpPrice.toFixed(4)}`);

      tradeLogger.info({
        event: 'OPEN_POSITION',
        pair: this.pair,
        entryPrice,
        qty,
        amount: this.amount,
        stopLoss: slPrice,
        takeProfit: tpPrice,
        timestamp: new Date().toISOString(),
      });

      this._broadcast({ type: 'POSITION_OPEN', data: this.position });

    } catch (err) {
      logger.error(`❌ Erreur ouverture position: ${err.message}`);
    }
  }

  async _closePosition(currentPrice, reason = 'SIGNAL') {
    if (!this.position) return;

    try {
      logger.info(`🔴 Fermeture position | Raison: ${reason} | Prix: ${currentPrice}`);

      // Exécuter l'ordre de vente
      const order = await binance.marketOrder(this.pair, 'SELL', this.amount);
      const exitPrice = order.avgPrice || currentPrice;

      // Calculer le P&L
      const pnl = (exitPrice - this.position.entryPrice) / this.position.entryPrice * this.amount;
      const pnlPercent = (exitPrice - this.position.entryPrice) / this.position.entryPrice * 100;
      const duration = Date.now() - this.position.openTime;

      // Mettre à jour les stats
      this.stats.totalPnl += pnl;
      if (pnl > 0) {
        this.stats.wins++;
        if (pnl > this.stats.bestTrade) this.stats.bestTrade = pnl;
      } else {
        this.stats.losses++;
        if (pnl < this.stats.worstTrade) this.stats.worstTrade = pnl;
      }
      this.stats.totalDuration += duration;
      this.stats.avgDuration = this.stats.totalDuration / (this.stats.wins + this.stats.losses);

      const trade = {
        id:          `trade_${Date.now()}`,
        pair:        this.pair,
        side:        'LONG',
        entryPrice:  this.position.entryPrice,
        exitPrice,
        qty:         this.position.qty,
        amount:      this.amount,
        pnl:         parseFloat(pnl.toFixed(4)),
        pnlPercent:  parseFloat(pnlPercent.toFixed(4)),
        duration,
        reason,
        openTime:    this.position.openTime,
        closeTime:   Date.now(),
      };

      this.trades.unshift(trade);
      if (this.trades.length > 100) this.trades.pop();

      const emoji = pnl >= 0 ? '✅' : '❌';
      logger.info(`${emoji} Trade fermé | P&L: ${pnl >= 0 ? '+' : ''}${pnl.toFixed(4)} USDT (${pnlPercent.toFixed(2)}%) | Raison: ${reason}`);

      tradeLogger.info({
        event: 'CLOSE_POSITION',
        ...trade,
        timestamp: new Date().toISOString(),
      });

      this.position = null;
      this._broadcast({ type: 'POSITION_CLOSE', data: { trade, stats: this.stats } });

    } catch (err) {
      logger.error(`❌ Erreur fermeture position: ${err.message}`);
    }
  }

  // ================================================================
  // STOP-LOSS / TAKE-PROFIT
  // ================================================================

  async _checkStopLoss(currentPrice) {
    if (!this.position) return false;

    if (currentPrice <= this.position.stopLoss) {
      logger.warn(`⚠️ STOP-LOSS déclenché! Prix: ${currentPrice} <= SL: ${this.position.stopLoss}`);
      await this._closePosition(currentPrice, 'STOP_LOSS');
      return true;
    }
    return false;
  }

  async _checkTakeProfit(currentPrice) {
    if (!this.position) return false;

    if (currentPrice >= this.position.takeProfit) {
      logger.info(`🎯 TAKE-PROFIT atteint! Prix: ${currentPrice} >= TP: ${this.position.takeProfit}`);
      await this._closePosition(currentPrice, 'TAKE_PROFIT');
      return true;
    }

    // Mettre à jour le P&L en temps réel
    this.position.currentPnl = (currentPrice - this.position.entryPrice) / this.position.entryPrice * this.amount;
    return false;
  }

  // ================================================================
  // UTILITAIRES
  // ================================================================

  async updateCandles() {
    // Demander 200 bougies pour s'assurer d'en avoir assez (RSI besoin de 30+, MACD de 35+)
    const klines = await binance.getKlines(this.pair, this.interval, 200);
    
    if (klines.length < 35) {
      logger.warn(`⚠️ Seulement ${klines.length} bougies disponibles (minimum 35 requis pour MACD)`);
      logger.warn(`   💡 Conseil: Change CANDLE_INTERVAL pour 5m ou 15m dans .env — plus d'historique disponible`);
      // On garde quand même les bougies pour ne pas bloquer
    }
    
    logger.info(`📊 Bougies chargées: ${klines.length} | Paire: ${this.pair} | Interval: ${this.interval}`);
    this.candles = klines;
    return klines;
  }

  _cleanHourlyTrades() {
    const oneHourAgo = Date.now() - 3600000;
    this.hourlyTrades = this.hourlyTrades.filter(t => t > oneHourAgo);
  }

  _getLoopDelay() {
    // 1m → analyse toutes les 20s | 5m → toutes les 60s | etc.
    const map = { '1m': 20000, '3m': 45000, '5m': 60000, '15m': 180000, '1h': 600000 };
    return map[this.interval] || 20000;
  }

  // ================================================================
  // WEBSOCKET BROADCAST
  // ================================================================

  addListener(ws) {
    this.wsListeners.add(ws);
    // Envoyer l'état actuel immédiatement
    this._sendToClient(ws, { type: 'INIT', data: this.getState() });
  }

  removeListener(ws) {
    this.wsListeners.delete(ws);
  }

  _broadcast(message) {
    const data = JSON.stringify(message);
    this.wsListeners.forEach(ws => {
      try {
        if (ws.readyState === 1) ws.send(data);
      } catch {
        this.wsListeners.delete(ws);
      }
    });
  }

  _sendToClient(ws, message) {
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify(message));
    } catch { /* ignore */ }
  }

  _broadcastState() {
    this._broadcast({ type: 'STATE', data: this.getState() });
  }

  // ================================================================
  // ÉTAT COMPLET (pour l'API et le frontend)
  // ================================================================

  getState() {
    return {
      running:      this.isRunning,
      pair:         this.pair,
      strategy:     this.strategy,
      interval:     this.interval,
      balance:      this.balance,
      startBalance: this.startBalance,
      position:     this.position,
      trades:       this.trades.slice(0, 20),
      stats:        this.stats,
      analysis:     this.lastAnalysis,
      candles:      this.candles.slice(-60).map(c => ({
        t: c.closeTime, o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume
      })),
      timestamp:    Date.now(),
    };
  }
}

module.exports = new AutoTrader();
