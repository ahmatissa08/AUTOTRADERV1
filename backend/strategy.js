// ================================================================
// strategy.js — Moteur d'analyse technique et de stratégie
// v2.1 — Seuils assouplis, debug détaillé, filtre ATR corrigé
// ================================================================

// ----------------------------------------------------------------
// INDICATEURS TECHNIQUES
// ----------------------------------------------------------------

function calcRSI(closes, period = 14) {
  if (closes.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff; else losses += Math.abs(diff);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return parseFloat((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
}

function calcEMA(closes, period) {
  if (closes.length < period) return closes[closes.length - 1];
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < closes.length; i++) ema = closes[i] * k + ema * (1 - k);
  return parseFloat(ema.toFixed(8));
}

function calcSMA(closes, period) {
  if (closes.length < period) return closes[closes.length - 1];
  const slice = closes.slice(-period);
  return parseFloat((slice.reduce((a, b) => a + b, 0) / period).toFixed(8));
}

function calcMACD(closes, fast = 12, slow = 26, signal = 9) {
  if (closes.length < slow + signal) return { macd: 0, signal: 0, histogram: 0, bullishCross: false, bearishCross: false };
  const macdLine = [];
  for (let i = slow - 1; i < closes.length; i++) {
    const slice = closes.slice(0, i + 1);
    macdLine.push(calcEMA(slice, fast) - calcEMA(slice, slow));
  }
  const macdValue = macdLine[macdLine.length - 1];
  const signalValue = calcEMA(macdLine, signal);
  const prevSignal = calcEMA(macdLine.slice(0, -1), signal);
  const prevMacd = macdLine[macdLine.length - 2] || 0;
  return {
    macd: parseFloat(macdValue.toFixed(6)),
    signal: parseFloat(signalValue.toFixed(6)),
    histogram: parseFloat((macdValue - signalValue).toFixed(6)),
    bullishCross: prevMacd < prevSignal && macdValue > signalValue,
    bearishCross: prevMacd > prevSignal && macdValue < signalValue,
  };
}

function calcBollingerBands(closes, period = 20, mult = 2) {
  if (closes.length < period) {
    const last = closes[closes.length - 1];
    return { upper: last, middle: last, lower: last, bandwidth: 0, percentB: 0.5 };
  }
  const slice = closes.slice(-period);
  const middle = slice.reduce((a, b) => a + b, 0) / period;
  const stdDev = Math.sqrt(slice.reduce((sum, v) => sum + Math.pow(v - middle, 2), 0) / period);
  const upper = middle + mult * stdDev;
  const lower = middle - mult * stdDev;
  const current = closes[closes.length - 1];
  return {
    upper: parseFloat(upper.toFixed(6)),
    middle: parseFloat(middle.toFixed(6)),
    lower: parseFloat(lower.toFixed(6)),
    bandwidth: parseFloat(((upper - lower) / middle * 100).toFixed(4)),
    percentB: parseFloat(((current - lower) / (upper - lower || 1)).toFixed(4)),
  };
}

function calcATR(candles, period = 14) {
  if (candles.length < period + 1) return 0;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high, l = candles[i].low, pc = candles[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  return parseFloat(calcSMA(trs, period).toFixed(6));
}

function calcAvgVolume(candles, period = 20) {
  const vols = candles.slice(-period).map(c => c.volume);
  return vols.reduce((a, b) => a + b, 0) / vols.length;
}

// ----------------------------------------------------------------
// STRATÉGIE RSI + MA — Seuils assouplis pour marchés en range
// ----------------------------------------------------------------
function strategyRSI_MA(candles) {
  const closes = candles.map(c => c.close);
  const rsi = calcRSI(closes, 14);
  const ma20 = calcSMA(closes, 20);
  const ma50 = calcSMA(closes, 50);
  const current = closes[closes.length - 1];
  // Comparer RSI actuel vs 5 bougies en arrière pour détecter la direction
  const prevRsi = closes.length > 5 ? calcRSI(closes.slice(0, -5), 14) : rsi;

  const signals = [];
  let confidence = 0;

  // ---- SIGNAUX BUY ----
  if (rsi < 35) {
    signals.push({ name: 'RSI Survente Forte (<35)', value: rsi, signal: 'BUY', weight: 50 });
    confidence += 50;
  } else if (rsi < 42) {
    // RSI < 42 = zone de survente modérée, signal BUY direct
    signals.push({ name: 'RSI Survente (<42)', value: rsi, signal: 'BUY', weight: 40 });
    confidence += 40;
  } else if (rsi < 48) {
    signals.push({ name: 'RSI Bas (<48)', value: rsi, signal: 'BUY', weight: 20 });
    confidence += 20;
  }

  // ---- SIGNAUX SELL ----
  if (rsi > 65) {
    signals.push({ name: 'RSI Surachat Fort (>65)', value: rsi, signal: 'SELL', weight: 50 });
    confidence -= 50;
  } else if (rsi > 55 && rsi > prevRsi + 1) {
    signals.push({ name: 'RSI Surachat + en hausse', value: rsi, signal: 'SELL', weight: 30 });
    confidence -= 30;
  } else if (rsi > 52) {
    signals.push({ name: 'RSI au-dessus de 52', value: rsi, signal: 'WEAK_SELL', weight: 15 });
    confidence -= 15;
  }

  // ---- MOVING AVERAGE ----
  if (current > ma20 && ma20 > ma50) {
    signals.push({ name: 'MA Trend Haussier (20>50)', value: `+${((current/ma20-1)*100).toFixed(3)}%`, signal: 'BUY', weight: 35 });
    confidence += 35;
  } else if (current < ma20 && ma20 < ma50) {
    signals.push({ name: 'MA Trend Baissier (20<50)', value: `${((current/ma20-1)*100).toFixed(3)}%`, signal: 'SELL', weight: 35 });
    confidence -= 35;
  } else if (current > ma20) {
    signals.push({ name: 'Prix > MA20', value: `+${((current/ma20-1)*100).toFixed(3)}%`, signal: 'WEAK_BUY', weight: 15 });
    confidence += 15;
  } else {
    signals.push({ name: 'Prix < MA20', value: `${((current/ma20-1)*100).toFixed(3)}%`, signal: 'WEAK_SELL', weight: 15 });
    confidence -= 15;
  }

  // Seuil abaissé à 35 pour plus de réactivité
  const action = confidence >= 35 ? 'BUY' : confidence <= -35 ? 'SELL' : 'HOLD';
  return { action, confidence: Math.abs(confidence), signals, indicators: { rsi, ma20, ma50 } };
}

// ----------------------------------------------------------------
// STRATÉGIE MACD
// ----------------------------------------------------------------
function strategyMACD(candles) {
  const closes = candles.map(c => c.close);
  const macd = calcMACD(closes);
  const rsi = calcRSI(closes, 14);

  const signals = [];
  let confidence = 0;

  if (macd.bullishCross) {
    signals.push({ name: 'MACD Bullish Cross ✓', value: macd.macd.toFixed(4), signal: 'BUY', weight: 60 });
    confidence += 60;
  } else if (macd.histogram > 0 && macd.macd > 0) {
    signals.push({ name: 'MACD Momentum Positif', value: macd.histogram.toFixed(4), signal: 'WEAK_BUY', weight: 25 });
    confidence += 25;
  } else if (macd.histogram > 0) {
    signals.push({ name: 'MACD Histogram Positif', value: macd.histogram.toFixed(4), signal: 'WEAK_BUY', weight: 20 });
    confidence += 20;
  } else if (macd.histogram < 0 && macd.histogram > calcSMA(closes.slice(-5).map((_,i) => i), 3)) {
    // Histogram négatif mais en amélioration (divergence haussière)
    signals.push({ name: 'MACD Divergence Haussière', value: macd.histogram.toFixed(4), signal: 'WEAK_BUY', weight: 15 });
    confidence += 15;
  }

  if (macd.bearishCross) {
    signals.push({ name: 'MACD Bearish Cross ✓', value: macd.macd.toFixed(4), signal: 'SELL', weight: 60 });
    confidence -= 60;
  } else if (macd.histogram < 0 && macd.macd < 0) {
    signals.push({ name: 'MACD Momentum Négatif', value: macd.histogram.toFixed(4), signal: 'WEAK_SELL', weight: 25 });
    confidence -= 25;
  } else if (macd.histogram < 0) {
    signals.push({ name: 'MACD Histogram Négatif', value: macd.histogram.toFixed(4), signal: 'WEAK_SELL', weight: 12 });
    confidence -= 12;
  }

  // Confirmation RSI (bonus de 15 pts si RSI confirme)
  if (confidence > 0 && rsi < 50) confidence += 15;
  if (confidence < 0 && rsi > 50) confidence -= 15;

  const action = confidence >= 35 ? 'BUY' : confidence <= -35 ? 'SELL' : 'HOLD';
  return { action, confidence: Math.abs(confidence), signals, indicators: { ...macd, rsi } };
}

// ----------------------------------------------------------------
// STRATÉGIE BOLLINGER BANDS
// ----------------------------------------------------------------
function strategyBollinger(candles) {
  const closes = candles.map(c => c.close);
  const bb = calcBollingerBands(closes);
  const rsi = calcRSI(closes, 14);
  const current = closes[closes.length - 1];

  const signals = [];
  let confidence = 0;

  // Niveaux assouplis: 0.25 et 0.75 au lieu de 0.2 et 0.8
  if (bb.percentB < 0.1 && rsi < 40) {
    signals.push({ name: 'BB Lower Extrême + RSI bas', value: `%B: ${bb.percentB}`, signal: 'BUY', weight: 70 });
    confidence += 70;
  } else if (bb.percentB < 0.25) {
    signals.push({ name: 'BB Lower Zone (<0.25)', value: `%B: ${bb.percentB}`, signal: 'BUY', weight: 40 });
    confidence += 40;
  } else if (bb.percentB < 0.35) {
    signals.push({ name: 'BB Bas (<0.35)', value: `%B: ${bb.percentB}`, signal: 'WEAK_BUY', weight: 20 });
    confidence += 20;
  }

  if (bb.percentB > 0.9 && rsi > 60) {
    signals.push({ name: 'BB Upper Extrême + RSI haut', value: `%B: ${bb.percentB}`, signal: 'SELL', weight: 70 });
    confidence -= 70;
  } else if (bb.percentB > 0.75) {
    signals.push({ name: 'BB Upper Zone (>0.75)', value: `%B: ${bb.percentB}`, signal: 'SELL', weight: 40 });
    confidence -= 40;
  } else if (bb.percentB > 0.65) {
    signals.push({ name: 'BB Haut (>0.65)', value: `%B: ${bb.percentB}`, signal: 'WEAK_SELL', weight: 20 });
    confidence -= 20;
  }

  const action = confidence >= 35 ? 'BUY' : confidence <= -35 ? 'SELL' : 'HOLD';
  return { action, confidence: Math.abs(confidence), signals, indicators: { ...bb, rsi, currentPrice: current } };
}

// ----------------------------------------------------------------
// STRATÉGIE COMBINÉE — Vote majoritaire avec debug détaillé
// ----------------------------------------------------------------
function strategyCombined(candles) {
  const closes = candles.map(c => c.close);
  const rsi_ma = strategyRSI_MA(candles);
  const macd   = strategyMACD(candles);
  const bb     = strategyBollinger(candles);

  let buyVotes = 0, sellVotes = 0, totalConf = 0;

  if (rsi_ma.action === 'BUY')  { buyVotes++;  totalConf += rsi_ma.confidence; }
  if (rsi_ma.action === 'SELL') { sellVotes++; totalConf += rsi_ma.confidence; }
  if (macd.action === 'BUY')    { buyVotes++;  totalConf += macd.confidence; }
  if (macd.action === 'SELL')   { sellVotes++; totalConf += macd.confidence; }
  if (bb.action === 'BUY')      { buyVotes++;  totalConf += bb.confidence; }
  if (bb.action === 'SELL')     { sellVotes++; totalConf += bb.confidence; }

  const atr = calcATR(candles, 14);
  const currentPrice = closes[closes.length - 1];
  const atrRatio = atr / currentPrice;
  const volatilityOk = atrRatio > 0.00005; // Seuil minimal, bloque uniquement si le marché est mort

  const avgVol = calcAvgVolume(candles, 20);
  const lastVol = candles[candles.length - 1].volume;
  const volumeOk = lastVol > avgVol * 0.3; // Volume > 30% de la moyenne (très assoupli)

  // LOGIQUE DE DÉCISION AMÉLIORÉE
  // Règle 1: 2 votes sur 3 → action directe (signal fort)
  // Règle 2: 1 vote avec confiance > 55 → action (signal modéré)
  // Règle 3: HOLD sinon
  let action = 'HOLD';

  if (buyVotes >= 2) {
    action = 'BUY';
  } else if (sellVotes >= 2) {
    action = 'SELL';
  } else if (buyVotes === 1 && totalConf >= 50) {
    // 1 seule stratégie BUY mais signal fort (ex: BB conf=70) → on trade
    action = 'BUY';
  } else if (sellVotes === 1 && totalConf >= 50) {
    action = 'SELL';
  }

  // Bloquer uniquement si volatilité vraiment nulle
  if (!volatilityOk && action !== 'HOLD') {
    action = 'HOLD';
  }

  const macdData = calcMACD(closes);
  const bbData   = calcBollingerBands(closes);
  const rsiVal   = calcRSI(closes);

  // Debug détaillé dans le résultat
  const debugInfo = {
    'RSI_MA': `${rsi_ma.action} (conf: ${rsi_ma.confidence})`,
    'MACD':   `${macd.action} (conf: ${macd.confidence})`,
    'BB':     `${bb.action} (conf: ${bb.confidence})`,
    'ATR':    `${atr.toFixed(2)} (ratio: ${(atrRatio * 100).toFixed(4)}% — ok: ${volatilityOk})`,
    'Volume': `${(lastVol/1000).toFixed(1)}k vs avg ${(avgVol/1000).toFixed(1)}k — ok: ${volumeOk}`,
    'RSI':    rsiVal,
    'Votes':  `BUY=${buyVotes} SELL=${sellVotes}`,
  };

  return {
    action,
    // Confiance = moyenne des stratégies qui ont voté (pas divisé par 3 fixe)
    confidence:   buyVotes + sellVotes > 0
                    ? Math.round(totalConf / (buyVotes + sellVotes))
                    : 0,
    buyVotes,
    sellVotes,
    volumeOk,
    volatilityOk,
    debugInfo,
    strategies: { rsi_ma, macd, bb },
    indicators: {
      rsi:          rsiVal,
      ma20:         calcSMA(closes, 20),
      ma50:         calcSMA(closes, 50),
      macd:         macdData.macd,
      macdSignal:   macdData.signal,
      macdHistogram:macdData.histogram,
      bbUpper:      bbData.upper,
      bbMiddle:     bbData.middle,
      bbLower:      bbData.lower,
      bbPercentB:   bbData.percentB,
      bbBandwidth:  bbData.bandwidth,
      atr,
      atrRatio,
      volume:       lastVol,
      avgVolume:    avgVol,
      currentPrice,
    },
  };
}

// ----------------------------------------------------------------
// EXPORT
// ----------------------------------------------------------------
const STRATEGIES = {
  rsi_ma:    strategyRSI_MA,
  macd:      strategyMACD,
  bollinger: strategyBollinger,
  combined:  strategyCombined,
};

function analyze(candles, strategyName = 'combined') {
  const fn = STRATEGIES[strategyName] || strategyCombined;
  const result = fn(candles);

  // Diagnostic: pourquoi HOLD ?
  if (result.action === 'HOLD' && result.debugInfo) {
    const d = result.debugInfo;
    result.holdReason = [];
    if (result.buyVotes < 2 && result.sellVotes < 2) {
      result.holdReason.push(`Votes insuffisants (BUY=${result.buyVotes}, SELL=${result.sellVotes} — besoin de 2/3)`);
    }
    if (!result.volatilityOk) {
      result.holdReason.push(`Volatilité trop faible (ATR ratio: ${(result.indicators?.atrRatio*100 || 0).toFixed(4)}%)`);
    }
    if (!result.volumeOk) {
      result.holdReason.push(`Volume insuffisant vs moyenne`);
    }
  }

  return result;
}

module.exports = { analyze, calcRSI, calcEMA, calcSMA, calcMACD, calcBollingerBands, calcATR, STRATEGIES };
