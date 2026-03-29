// ================================================================
// binance.js — Client Binance API (Spot + Testnet)
// Gère toutes les communications avec l'API Binance
// ================================================================
const axios = require('axios');
const crypto = require('crypto');
const { logger } = require('./logger');

class BinanceClient {
  constructor() {
    this.apiKey = process.env.BINANCE_API_KEY;
    this.secretKey = process.env.BINANCE_SECRET_KEY;
    this.mode = process.env.TRADE_MODE || 'testnet';
    this.timeOffset = 0; 
    // URLs selon le mode
    if (this.mode === 'testnet') {
      this.baseUrl = 'https://testnet.binance.vision/api';
      this.wsUrl   = 'wss://testnet.binance.vision/ws';
      logger.info('🟡 Mode TESTNET activé — aucun argent réel');
    } else {
      this.baseUrl = 'https://api.binance.com/api';
      this.wsUrl   = 'wss://stream.binance.com:9443/ws';
      logger.warn('🔴 Mode LIVE activé — argent réel en jeu !');
    }

    // Client HTTP avec timeout et retry
    this.http = axios.create({
      baseURL: this.baseUrl,
      timeout: 10000,
      headers: {
        'X-MBX-APIKEY': this.apiKey,
        'Content-Type': 'application/json',
      },
    });

    // Intercepteur pour logger les erreurs
    this.http.interceptors.response.use(
      (res) => res,
      (err) => {
        const msg = err.response?.data?.msg || err.message;
        logger.error(`Binance API error: ${msg}`);
        return Promise.reject(new Error(msg));
      }
    );
  }

  // --- SIGNATURE HMAC-SHA256 pour endpoints privés ---
  _sign(params) {
    const query = new URLSearchParams({
      ...params,
      timestamp: Date.now() + this.timeOffset,
      recvWindow: 5000,
    }).toString();

    const signature = crypto
      .createHmac('sha256', this.secretKey)
      .update(query)
      .digest('hex');

    return `${query}&signature=${signature}`;
  }

  // ================================================================
  // ENDPOINTS PUBLICS (ne nécessitent pas de clés API)
  // ================================================================

  // Ping serveur Binance
  async ping() {
    const res = await this.http.get('/v3/ping');
    return res.data;
  }

  // Heure du serveur (utile pour la sync)
  async getServerTime() {
    const res = await this.http.get('/v3/time');
    return res.data.serverTime;
  }

  // Prix actuel d'une paire
  async getPrice(symbol) {
    const res = await this.http.get('/v3/ticker/price', { params: { symbol } });
    return parseFloat(res.data.price);
  }

  // Statistiques 24h d'une paire
  async get24hrStats(symbol) {
    const res = await this.http.get('/v3/ticker/24hr', { params: { symbol } });
    return {
      symbol: res.data.symbol,
      priceChange: parseFloat(res.data.priceChange),
      priceChangePercent: parseFloat(res.data.priceChangePercent),
      lastPrice: parseFloat(res.data.lastPrice),
      highPrice: parseFloat(res.data.highPrice),
      lowPrice: parseFloat(res.data.lowPrice),
      volume: parseFloat(res.data.volume),
      quoteVolume: parseFloat(res.data.quoteVolume),
    };
  }

  // Bougies OHLCV (Open/High/Low/Close/Volume)
  async getKlines(symbol, interval = '1m', limit = 100) {
    const res = await this.http.get('/v3/klines', {
      params: { symbol, interval, limit },
    });

    return res.data.map(k => ({
      openTime:  k[0],
      open:      parseFloat(k[1]),
      high:      parseFloat(k[2]),
      low:       parseFloat(k[3]),
      close:     parseFloat(k[4]),
      volume:    parseFloat(k[5]),
      closeTime: k[6],
    }));
  }

  // Order book (profondeur du marché)
  async getOrderBook(symbol, limit = 10) {
    const res = await this.http.get('/v3/depth', { params: { symbol, limit } });
    return {
      bids: res.data.bids.map(b => ({ price: parseFloat(b[0]), qty: parseFloat(b[1]) })),
      asks: res.data.asks.map(a => ({ price: parseFloat(a[0]), qty: parseFloat(a[1]) })),
    };
  }

  // ================================================================
  // ENDPOINTS PRIVÉS (nécessitent signature)
  // ================================================================

  // Informations du compte (balances)
  async getAccount() {
    const signed = this._sign({});
    const res = await this.http.get(`/v3/account?${signed}`);

    const balances = {};
    res.data.balances.forEach(b => {
      const free = parseFloat(b.free);
      const locked = parseFloat(b.locked);
      if (free > 0 || locked > 0) {
        balances[b.asset] = { free, locked, total: free + locked };
      }
    });

    return {
      canTrade: res.data.canTrade,
      canWithdraw: res.data.canWithdraw,
      balances,
      makerCommission: res.data.makerCommission / 10000,
      takerCommission: res.data.takerCommission / 10000,
    };
  }

  // Solde d'un asset spécifique
  async getBalance(asset = 'USDT') {
    const account = await this.getAccount();
    return account.balances[asset] || { free: 0, locked: 0, total: 0 };
  }

  // Passer un ordre MARKET (achat/vente immédiat au prix du marché)
  async marketOrder(symbol, side, quantity, useQuote = true) {
  let params = {
    symbol,
    side,
    type: 'MARKET',
  };

  if (useQuote) {
    params.quoteOrderQty = quantity; // BUY
  } else {
    params.quantity = quantity; // SELL
  }

  logger.info(`📤 Ordre ${side} ${symbol} pour ${quantity}`);

  const signed = this._sign(params);
  const res = await this.http.post(`/v3/order?${signed}`);

  const order = res.data;
  const fills = order.fills || [];

  const executedQty = parseFloat(order.executedQty);
const quoteQty = parseFloat(order.cummulativeQuoteQty);

const avgPrice = executedQty > 0
  ? quoteQty / executedQty
  : 0;

  return {
    orderId: order.orderId,
    symbol: order.symbol,
    side: order.side,
    status: order.status,
    executedQty: parseFloat(order.executedQty),
    avgPrice,
    cummulativeQuoteQty: parseFloat(order.cummulativeQuoteQty),
    fills,
    transactTime: order.transactTime,
  };
}

  // Passer un ordre LIMIT (achat/vente à un prix précis)
  async limitOrder(symbol, side, quantity, price) {
    const params = {
      symbol,
      side,
      type: 'LIMIT',
      timeInForce: 'GTC',
      quantity: quantity.toFixed(6),
      price: price.toFixed(2),
    };

    const signed = this._sign(params);
    const res = await this.http.post(`/v3/order?${signed}`);
    return res.data;
  }

  // Annuler un ordre
  async cancelOrder(symbol, orderId) {
    const params = { symbol, orderId };
    const signed = this._sign(params);
    const res = await this.http.delete(`/v3/order?${signed}`);
    return res.data;
  }

  // Historique des ordres ouverts
  async getOpenOrders(symbol) {
    const params = { symbol };
    const signed = this._sign(params);
    const res = await this.http.get(`/v3/openOrders?${signed}`);
    return res.data;
  }

  // Historique des trades passés
  async getTradeHistory(symbol, limit = 50) {
    const params = { symbol, limit };
    const signed = this._sign(params);
    const res = await this.http.get(`/v3/myTrades?${signed}`);
    return res.data.map(t => ({
      id:        t.id,
      symbol:    t.symbol,
      side:      t.isBuyer ? 'BUY' : 'SELL',
      price:     parseFloat(t.price),
      qty:       parseFloat(t.qty),
      quoteQty:  parseFloat(t.quoteQty),
      commission: parseFloat(t.commission),
      time:      t.time,
    }));
  }
  async syncTime() {
  const serverTime = await this.getServerTime();
  this.timeOffset = serverTime - Date.now();
  logger.info(`⏱️ Décalage corrigé: ${this.timeOffset}ms`);
}

  // Test de connexion API complet
  async testConnection() {
    try {
      await this.ping();
      const serverTime = await this.getServerTime();
      const timeDiff = Math.abs(Date.now() - serverTime);

      if (timeDiff > 1000) {
        logger.warn(`⚠️ Décalage horloge: ${timeDiff}ms (max 1000ms recommandé)`);
      }

      const account = await this.getAccount();
      logger.info(`✅ Connexion Binance OK | canTrade: ${account.canTrade}`);

      return {
        success: true,
        serverTime,
        timeDiff,
        canTrade: account.canTrade,
        balances: account.balances,
      };
    } catch (err) {
      logger.error(`❌ Echec connexion Binance: ${err.message}`);
      return { success: false, error: err.message };
    }
  }
}

module.exports = new BinanceClient();
