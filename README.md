# ⚡ AutoTrader Bot v2 — Binance Trading Bot

Bot de trading automatique complet pour Binance avec dashboard temps réel.
Toi tu observes — le bot fait tout.

---

## 📁 Structure du projet

```
autotrader-bot/
├── backend/
│   ├── server.js          ← Serveur Express + WebSocket (point d'entrée)
│   ├── binance.js         ← Client Binance API (REST + ordres)
│   ├── strategy.js        ← Moteur d'analyse technique (RSI, MACD, BB...)
│   ├── trader.js          ← Moteur de trading automatique
│   ├── logger.js          ← Logs structurés (Winston)
│   └── test-connection.js ← Script de test de connexion
├── frontend/
│   └── index.html         ← Dashboard temps réel (WebSocket)
├── logs/                  ← Fichiers de log (créé automatiquement)
├── .env.example           ← Template de configuration
├── package.json
└── README.md
```

---

## 🚀 Installation

### 1. Prérequis

- **Node.js 18+** : https://nodejs.org/
- **Compte Binance** avec clés API

Vérifie ta version Node :
```bash
node --version   # doit être >= 18.0.0
```

### 2. Installer les dépendances

```bash
cd autotrader-bot
npm install
```

### 3. Configurer le fichier `.env`

```bash
# Copier le template
cp .env.example .env

# Éditer avec ton éditeur
nano .env       # Linux/Mac
notepad .env    # Windows
```

Remplis au minimum :
```env
BINANCE_API_KEY=ta_clé_ici
BINANCE_SECRET_KEY=ta_clé_secrète_ici
TRADE_MODE=testnet
TRADE_PAIR=BTCUSDT
TRADE_AMOUNT_USDT=10
```

---

## 🔑 Obtenir les clés API Binance

### Option A — Testnet (RECOMMANDÉ pour débuter)

1. Va sur https://testnet.binance.vision/
2. Connecte-toi avec ton compte GitHub
3. Clique **"Generate HMAC_SHA256 Key"**
4. Copie la clé API et la clé secrète dans ton `.env`
5. Tu reçois 10 000 USDT virtuels pour tester

> ✅ Mode testnet = argent fictif, zéro risque

### Option B — Live (argent réel)

1. Va sur https://www.binance.com/fr/my/settings/api-management
2. Clique **"Créer une clé API"**
3. Active les permissions :
   - ✅ **Activer la lecture** (obligatoire)
   - ✅ **Activer le trading Spot et Marge** (pour trader)
   - ❌ Ne jamais activer les retraits
4. Restreins l'IP à ton serveur pour la sécurité
5. Mets `TRADE_MODE=live` dans le `.env`

> ⚠️ En mode live, le bot utilise ton argent réel

---

## ✅ Test de connexion

Avant de lancer le bot, teste que tout fonctionne :

```bash
npm test
```

Tu dois voir :
```
✅ Test 1/5: Connexion API Binance... OK
✅ Test 2/5: Récupération des balances... Balance USDT: 10000.00
✅ Test 3/5: Prix actuel BTCUSDT... Prix: 83245.12
✅ Test 4/5: Bougies + analyse technique... Signal: HOLD
✅ Test 5/5: Carnet d'ordres... OK
✅ Tous les tests passés ! Prêt à trader.
```

---

## ▶️ Lancement

### Mode développement (avec auto-reload)

```bash
npm run dev
```

### Mode production

```bash
npm start
```

Le serveur démarre sur http://localhost:3000

**Ouvre ton navigateur sur http://localhost:3000** pour accéder au dashboard.

---

## 🎮 Utilisation du Dashboard

### 1. Connexion au bot

Dans la page d'accueil du dashboard :
- **URL du serveur** : `http://localhost:3000` (déjà rempli)
- **Paire** : La paire à trader (ex: BTC/USDT)
- **Stratégie** : Algorithme de décision
- **Mise** : Montant en USDT par trade
- Clique **CONNECTER**

### 2. Démarrer le bot

Clique le bouton **▶ DÉMARRER** en haut à droite.

Le bot va :
1. Analyser les dernières bougies
2. Calculer les indicateurs techniques
3. Attendre un signal fort (≥2 stratégies d'accord)
4. Exécuter automatiquement BUY → SELL

### 3. Observer

Tu n'as rien d'autre à faire. Le dashboard affiche :
- **Graphique live** avec prix en temps réel
- **Position ouverte** avec P&L en direct
- **Signaux techniques** (RSI, MACD, Bollinger, MA)
- **Historique des trades** avec raison de fermeture
- **Log en direct** de chaque action du bot

### 4. Modifier la config à chaud

Dans la sidebar gauche, modifie la paire/stratégie/SL/TP et clique **APPLIQUER**.

---

## 📊 Stratégies disponibles

| Stratégie | Description | Recommandé pour |
|-----------|-------------|-----------------|
| `combined` | Vote de toutes les stratégies | Débutants (le plus sûr) |
| `rsi_ma` | RSI + Moving Average | Marchés en range |
| `macd` | MACD Crossover | Marchés tendanciels |
| `bollinger` | Bollinger Bands | Marchés volatils |

### Stratégie Combined (recommandée)

Prend une décision seulement si **2 stratégies sur 3** sont d'accord.
Plus conservatrice, moins de faux signaux.

Signal BUY si :
- RSI < 35 (survente) **ET**
- Prix > MA20 (tendance haussière) **ET**
- MACD histogramme positif ou BB percentB < 0.2

---

## ⚙️ Paramètres de configuration

| Paramètre | Description | Recommandé |
|-----------|-------------|------------|
| `TRADE_AMOUNT_USDT` | Mise par trade | 10-50 USDT |
| `STOP_LOSS_PERCENT` | Coupe la perte à X% | 1.5 - 2.5% |
| `TAKE_PROFIT_PERCENT` | Encaisse le gain à X% | 2.5 - 4% |
| `CANDLE_INTERVAL` | Timeframe d'analyse | `1m` ou `5m` |
| `MAX_TRADES_PER_HOUR` | Limite anti-overtrading | 4-6 |

---

## 🛡️ Gestion du risque

Le bot inclut plusieurs protections automatiques :

1. **Stop-Loss** : Ferme la position si le prix baisse de X%
2. **Take-Profit** : Ferme la position si le prix monte de X%
3. **Limite horaire** : Pas plus de N trades/heure
4. **Vérification de solde** : Ne trade pas si solde insuffisant
5. **Filtrage de volatilité** : Ignore les signaux si le marché est trop plat

---

## 📂 Fichiers de logs

Les logs sont sauvegardés dans `logs/` :

- `bot-YYYY-MM-DD.log` : Logs généraux du bot
- `trades-YYYY-MM-DD.log` : Historique complet des trades (JSON)
- `exceptions.log` : Erreurs critiques

Consulter les trades :
```bash
cat logs/trades-$(date +%Y-%m-%d).log
```

---

## 🔌 API REST disponible

| Endpoint | Méthode | Description |
|----------|---------|-------------|
| `/api/status` | GET | Statut bot + connexion Binance |
| `/api/bot/start` | POST | Démarrer le bot |
| `/api/bot/stop` | POST | Arrêter le bot |
| `/api/bot/state` | GET | État complet |
| `/api/account` | GET | Balances du compte |
| `/api/price/:symbol` | GET | Prix + stats 24h |
| `/api/klines/:symbol` | GET | Bougies OHLCV |
| `/api/orderbook/:symbol` | GET | Carnet d'ordres |
| `/api/trades` | GET | Historique des trades |
| `/api/ticker` | GET | Prix multi-paires |
| `/api/config` | POST | Modifier la config |
| `/api/trade/manual` | POST | Trade manuel |

---

## 🐛 Dépannage

### "Impossible de contacter le serveur"

```bash
# Vérifier que le serveur tourne
curl http://localhost:3000/api/status
```

### "Connexion Binance échouée"

- Vérifie les clés dans `.env` (pas d'espaces, pas de guillemets)
- En testnet : utilise les clés de testnet.binance.vision
- Vérifie que les permissions API incluent "Enable Trading"
- Vérifie ton heure système (décalage < 1000ms requis)

```bash
# Synchroniser l'heure (Linux)
sudo ntpdate pool.ntp.org
```

### "Solde insuffisant"

- Augmente ton solde sur le testnet (génère de nouveaux fonds)
- Ou réduis `TRADE_AMOUNT_USDT` dans `.env`

---

## ⚠️ Avertissements importants

> **Le trading de cryptomonnaies comporte des risques importants.**
> Ce bot est fourni à des fins éducatives.
> Les performances passées ne garantissent pas les performances futures.
> Ne tradez jamais plus que ce que vous pouvez vous permettre de perdre.
> Commencez toujours par le testnet avant le live.

---

## 📦 Technologies utilisées

- **Node.js 18** + **Express** — Serveur backend
- **WebSocket (ws)** — Communication temps réel
- **Axios** — Requêtes HTTP vers Binance API
- **Winston** — Logs structurés avec rotation
- **HTML/CSS/JS** — Dashboard frontend (aucune dépendance)

---

*AutoTrader Bot v2.0 — Built with ⚡*
