// ================================================================
// test-connection.js — Script de test de connexion Binance
// Exécuter avec: node backend/test-connection.js
// ================================================================
require('dotenv').config();
const binance = require('./binance');
const { analyze } = require('./strategy');

async function runTests() {
  console.log('\n' + '='.repeat(60));
  console.log('  AutoTrader Bot — Test de connexion');
  console.log('='.repeat(60) + '\n');

  const mode = process.env.TRADE_MODE || 'testnet';
  const pair = process.env.TRADE_PAIR || 'BTCUSDT';

  console.log(`Mode: ${mode.toUpperCase()}`);
  console.log(`Paire: ${pair}\n`);

  // Test 1: Connexion
  console.log('🔌 Test 1/5: Connexion API Binance...');
  const conn = await binance.testConnection();
  if (conn.success) {
    console.log(`  ✅ Connexion OK | canTrade: ${conn.canTrade}`);
    console.log(`  ⏱ Décalage horloge: ${conn.timeDiff}ms`);
  } else {
    console.log(`  ❌ ÉCHEC: ${conn.error}`);
    console.log('\n💡 Vérifications:');
    console.log('   - Tes clés API sont dans le fichier .env ?');
    console.log('   - En testnet: utilise les clés de https://testnet.binance.vision');
    console.log('   - Les permissions API sont activées (Enable Trading) ?');
    process.exit(1);
  }

  // Test 2: Balances
  console.log('\n💰 Test 2/5: Récupération des balances...');
  const bal = await binance.getBalance('USDT');
  console.log(`  ✅ Balance USDT: ${bal.free.toFixed(2)} (libre) | ${bal.locked.toFixed(2)} (en ordre)`);

  // Test 3: Prix
  console.log(`\n📈 Test 3/5: Prix actuel ${pair}...`);
  const price = await binance.getPrice(pair);
  const stats = await binance.get24hrStats(pair);
  console.log(`  ✅ Prix: ${price}`);
  console.log(`  📊 24h: ${stats.priceChangePercent > 0 ? '+' : ''}${stats.priceChangePercent.toFixed(2)}% | High: ${stats.highPrice} | Low: ${stats.lowPrice}`);
  console.log(`  📦 Volume 24h: ${(stats.quoteVolume / 1000000).toFixed(2)}M USDT`);

  // Test 4: Bougies et analyse technique
  console.log('\n🕯 Test 4/5: Récupération bougies + analyse technique...');
  const klines = await binance.getKlines(pair, '1m', 50);
  console.log(`  ✅ ${klines.length} bougies récupérées`);

  const analysis = analyze(klines, 'combined');
  console.log(`  📊 RSI(14): ${analysis.indicators.rsi}`);
  console.log(`  📊 MA(20): ${analysis.indicators.ma20?.toFixed(2)}`);
  console.log(`  📊 MACD: ${analysis.indicators.macd?.toFixed(4)}`);
  console.log(`  🎯 Signal: ${analysis.action} (confiance: ${analysis.confidence}%)`);
  console.log(`  🗳 Votes: BUY=${analysis.buyVotes} | SELL=${analysis.sellVotes}`);

  // Test 5: Order book
  console.log('\n📖 Test 5/5: Carnet d\'ordres...');
  const book = await binance.getOrderBook(pair, 5);
  console.log(`  ✅ ${book.bids.length} bids | ${book.asks.length} asks`);
  console.log(`  💚 Meilleur bid: ${book.bids[0].price} (${book.bids[0].qty})`);
  console.log(`  ❤️ Meilleur ask: ${book.asks[0].price} (${book.asks[0].qty})`);
  console.log(`  📏 Spread: ${(book.asks[0].price - book.bids[0].price).toFixed(4)}`);

  console.log('\n' + '='.repeat(60));
  console.log('  ✅ Tous les tests passés ! Prêt à trader.');
  console.log('  🚀 Lance le bot avec: npm start');
  console.log('='.repeat(60) + '\n');
}

runTests().catch(err => {
  console.error('\n❌ Erreur inattendue:', err.message);
  process.exit(1);
});
