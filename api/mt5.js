const DEFAULT_BASE = "http://142.93.68.250";

export function brokerBase() {
  return String(process.env.mt5_url || process.env.MT5_URL || DEFAULT_BASE).replace(/\/$/, "");
}

function cleanLogin(value) {
  const login = String(value || "").trim();
  return /^\d{3,20}$/.test(login) ? login : "";
}

function cleanServer(value) {
  const server = String(value || "").trim();
  return /^[A-Za-z0-9 ._+()-]{1,80}$/.test(server) ? server : "";
}

export function cleanSession(value) {
  const id = String(value ?? "").trim();
  return /^[A-Za-z0-9_-]{8,80}$/.test(id) ? id : "";
}

export function cleanSymbol(value) {
  const symbol = String(value || "").trim().toUpperCase();
  return /^[A-Z0-9._+#-]{3,24}$/.test(symbol) ? symbol : "";
}

function brokerSymbol(value) {
  const symbol = String(value || "").trim();
  return /^[A-Za-z0-9._+#-]{3,24}$/.test(symbol) ? symbol : "";
}

function compactSymbol(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function goldRequest(symbol) {
  const name = compactSymbol(symbol);
  return name === "GOLD" || name.startsWith("GOLD") || name.includes("XAU");
}

export function matchBrokerSymbol(requested, symbols) {
  const wanted = cleanSymbol(requested);
  if (!wanted) return "";
  const list = (Array.isArray(symbols) ? symbols : []).map((item) => brokerSymbol(item)).filter(Boolean);
  const exact = list.find((item) => item.toUpperCase() === wanted);
  if (exact) return exact;
  const compact = compactSymbol(wanted);
  const aliases = goldRequest(wanted) ? ["XAUUSD", "GOLD"] : [compact];
  const matches = list.filter((item) => {
    const name = compactSymbol(item);
    return aliases.some((alias) => name === alias || name.startsWith(alias));
  });
  matches.sort((left, right) => left.length - right.length || left.localeCompare(right));
  return matches[0] || "";
}

function lostSession(data) {
  const code = String(data?.code || "").toUpperCase();
  return code === "INVALID_TOKEN" || code === "65536";
}

function quotePrices(data) {
  const bid = Number(data?.bid ?? data?.Bid);
  const ask = Number(data?.ask ?? data?.Ask);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) return null;
  return { bid, ask };
}

async function brokerGet(root, path, params, fetchImpl) {
  const url = new URL(path, `${root}/`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetchImpl(url, { method: "GET", headers: { accept: "application/json" } });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { response, data };
}

async function readQuote(root, id, symbol, fetchImpl) {
  const { response, data } = await brokerGet(
    root,
    "/GetQuote",
    { id, symbol, msNotOlder: 5000 },
    fetchImpl,
  );
  if (lostSession(data)) return { lost: true };
  const prices = !response.ok || data?.code ? null : quotePrices(data);
  return prices ? { ok: true, symbol, ...prices } : { ok: false };
}

async function subscribeSymbol(root, id, symbol, fetchImpl) {
  const { data } = await brokerGet(root, "/Subscribe", { id, symbol, interval: 0 }, fetchImpl);
  return !lostSession(data);
}

async function brokerSymbols(root, id, fetchImpl) {
  const { data } = await brokerGet(root, "/SymbolList", { id }, fetchImpl);
  if (lostSession(data)) return { lost: true, symbols: [] };
  if (Array.isArray(data)) return { symbols: data };
  if (Array.isArray(data?.symbols)) return { symbols: data.symbols };
  return { symbols: [] };
}

function readBar(row) {
  const open = Number(row?.openPrice ?? row?.OpenPrice ?? row?.open);
  const high = Number(row?.highPrice ?? row?.HighPrice ?? row?.high);
  const low = Number(row?.lowPrice ?? row?.LowPrice ?? row?.low);
  const close = Number(row?.closePrice ?? row?.ClosePrice ?? row?.close);
  if (![open, high, low, close].every((value) => Number.isFinite(value) && value > 0)) return null;
  return {
    time: String(row?.time ?? row?.Time ?? ""),
    open,
    high,
    low,
    close,
  };
}

function readBars(data) {
  const rows = Array.isArray(data) ? data : Array.isArray(data?.bars) ? data.bars : [];
  return rows.map(readBar).filter(Boolean);
}

export async function liveBars({
  sessionId,
  symbol,
  bars = 80,
  timeFrame = 15,
  base,
  fetchImpl = fetch,
}) {
  const quote = await liveQuote({ sessionId, symbol, base, fetchImpl });
  if (!quote.ok) return quote;
  const id = cleanSession(sessionId);
  const count = Math.round(Number(bars));
  const frame = Math.round(Number(timeFrame));
  if (!id || !(count >= 20) || !(frame > 0)) {
    return { ok: false, reason: "The live chart did not come back." };
  }
  const root = String(base || brokerBase()).replace(/\/$/, "");
  const from = new Date().toISOString().slice(0, 19);
  try {
    const { response, data } = await brokerGet(
      root,
      "/PriceHistoryEx",
      { id, symbol: quote.symbol, from, numBars: count, timeFrame: frame, timeoutSeconds: 20 },
      fetchImpl,
    );
    if (lostSession(data)) return { ok: false, reason: "Connect MetaTrader before reading a chart." };
    const history = !response.ok || data?.code ? [] : readBars(data);
    if (history.length < 20) return { ok: false, reason: "The live chart did not come back." };
    return { ok: true, symbol: quote.symbol, bid: quote.bid, ask: quote.ask, bars: history };
  } catch {
    return { ok: false, reason: "The live chart did not come back." };
  }
}

export async function liveQuote({ sessionId, symbol, base, fetchImpl = fetch }) {
  const id = cleanSession(sessionId);
  const name = cleanSymbol(symbol);
  if (!id || !name) return { ok: false, reason: "Connect MetaTrader before reading a chart." };
  const root = String(base || brokerBase()).replace(/\/$/, "");
  try {
    const first = await readQuote(root, id, name, fetchImpl);
    if (first.lost) return { ok: false, reason: "Connect MetaTrader before reading a chart." };
    if (first.ok) return first;

    if (!(await subscribeSymbol(root, id, name, fetchImpl))) {
      return { ok: false, reason: "Connect MetaTrader before reading a chart." };
    }
    const subscribed = await readQuote(root, id, name, fetchImpl);
    if (subscribed.lost) return { ok: false, reason: "Connect MetaTrader before reading a chart." };
    if (subscribed.ok) return subscribed;

    const listed = await brokerSymbols(root, id, fetchImpl);
    if (listed.lost) return { ok: false, reason: "Connect MetaTrader before reading a chart." };
    const resolved = matchBrokerSymbol(name, listed.symbols);
    if (resolved && resolved.toUpperCase() !== name) {
      if (!(await subscribeSymbol(root, id, resolved, fetchImpl))) {
        return { ok: false, reason: "Connect MetaTrader before reading a chart." };
      }
      const matched = await readQuote(root, id, resolved, fetchImpl);
      if (matched.lost) return { ok: false, reason: "Connect MetaTrader before reading a chart." };
      if (matched.ok) return matched;
    }
    return { ok: false, reason: "The live price did not come back." };
  } catch {
    return { ok: false, reason: "The live price did not come back." };
  }
}

function orderFailure(data) {
  const code = String(data?.code || "").toUpperCase();
  if (code === "INVALID_TOKEN" || code === "65536") {
    return "Connect MetaTrader before sending a trade.";
  }
  if (code === "MARKET_CLOSED" || code === "10018") return "The market is closed for that symbol.";
  if (code === "NOT_MONEY" || code === "10019") return "The account does not have enough margin.";
  if (code === "INVALID_VOLUME" || code === "10014") return "That lot size is not allowed on this account.";
  if (code === "INVALID_STOPS" || code === "10016") return "The stop and target do not fit that entry zone.";
  if (code === "TRADE_DISABLED" || code === "10027") return "Algo trading is disabled on this MetaTrader account.";
  return "The broker did not open that trade.";
}

function readOpenedOrder(data) {
  const ticket = Number(data?.ticket ?? data?.Ticket);
  if (!Number.isFinite(ticket) || ticket <= 0) return null;
  const price = Number(data?.openPrice ?? data?.OpenPrice);
  return {
    ticket,
    price: Number.isFinite(price) && price > 0 ? price : null,
    symbol: String(data?.symbol || data?.Symbol || ""),
  };
}

const HOST_COMMENT = "EA Host Hub";
const COMMENT_MAX = 31;

export function tradeComment(eaName) {
  const name = String(eaName || "").replace(/\s+/g, " ").trim();
  if (!name) return HOST_COMMENT;
  const suffix = ` - ${HOST_COMMENT}`;
  const room = Math.max(0, COMMENT_MAX - suffix.length);
  const clipped = name.length > room ? name.slice(0, room).trim() : name;
  return clipped ? `${clipped}${suffix}` : HOST_COMMENT;
}

export function isHostComment(comment) {
  return String(comment || "").toUpperCase().includes(HOST_COMMENT.toUpperCase());
}

function marketSide(value) {
  if (value === 0) return "buy";
  if (value === 1) return "sell";
  const type = String(value ?? "").trim().toLowerCase();
  if (type === "buy" || type === "ordertype_buy" || type === "0") return "buy";
  if (type === "sell" || type === "ordertype_sell" || type === "1") return "sell";
  return "";
}

function money(row, ...keys) {
  for (const key of keys) {
    const value = Number(row?.[key]);
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

export function readOpenTrades(payload) {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.orders)
      ? payload.orders
      : Array.isArray(payload?.result)
        ? payload.result
        : [];
  const trades = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const side = marketSide(row.orderType ?? row.OrderType ?? row.type ?? row.Type);
    if (!side) continue;
    const comment = String(row.comment ?? row.Comment ?? "");
    if (!isHostComment(comment)) continue;
    const ticket = Number(row.ticket ?? row.Ticket);
    const rawSymbol = row.symbol ?? row.Symbol;
    const symbol = brokerSymbol(rawSymbol) || cleanSymbol(rawSymbol);
    if (!Number.isFinite(ticket) || ticket <= 0 || !symbol) continue;
    const lotsRaw = Number(row.lots ?? row.Lots);
    const volume = Number(row.volume ?? row.Volume);
    const lots =
      Number.isFinite(lotsRaw) && lotsRaw > 0
        ? lotsRaw
        : Number.isFinite(volume) && volume > 0 && volume < 100
          ? volume
          : 0;
    const profit = money(row, "profit", "Profit");
    const swap = money(row, "swap", "Swap");
    const commission = money(row, "commission", "Commission");
    const fee = money(row, "fee", "Fee");
    const openPrice = money(row, "openPrice", "OpenPrice");
    const stopLoss = money(row, "stopLoss", "StopLoss");
    const takeProfit = money(row, "takeProfit", "TakeProfit");
    const digits = Number(row.digits ?? row.Digits);
    trades.push({
      ticket,
      symbol,
      side,
      lots,
      openPrice: openPrice > 0 ? openPrice : null,
      stopLoss: stopLoss > 0 ? stopLoss : null,
      takeProfit: takeProfit > 0 ? takeProfit : null,
      profit,
      swap,
      pnl: Math.round((profit + swap + commission + fee) * 100) / 100,
      comment,
      digits: Number.isFinite(digits) && digits >= 0 && digits <= 8 ? Math.round(digits) : null,
    });
  }
  trades.sort((left, right) => left.ticket - right.ticket);
  return trades;
}

export async function listOpenedOrders({ sessionId, base, fetchImpl = fetch }) {
  const id = cleanSession(sessionId);
  if (!id) return { ok: false, reason: "Connect MetaTrader before reading trades." };
  const root = String(base || brokerBase()).replace(/\/$/, "");
  try {
    const { response, data } = await brokerGet(root, "/OpenedOrders", { id }, fetchImpl);
    if (lostSession(data)) return { ok: false, lost: true, reason: "Connect MetaTrader before reading trades." };
    if (!response.ok || (data && !Array.isArray(data) && data.code && !Array.isArray(data.orders) && !Array.isArray(data.result))) {
      return { ok: false, reason: "Could not read open trades." };
    }
    return { ok: true, trades: readOpenTrades(data) };
  } catch {
    return { ok: false, reason: "The broker server did not respond. Try again." };
  }
}

export async function sendMarketOrder({
  sessionId,
  symbol,
  side,
  volume,
  stopLoss,
  takeProfit,
  price,
  comment,
  eaName,
  base,
  fetchImpl = fetch,
}) {
  const id = cleanSession(sessionId);
  const name = brokerSymbol(symbol) || cleanSymbol(symbol);
  const lots = Math.round(Number(volume) * 100) / 100;
  const operation = side === "BUY" || side === "buy" ? "Buy" : side === "SELL" || side === "sell" ? "Sell" : "";
  if (!id || !name || !operation) return { ok: false, reason: "Connect MetaTrader before sending a trade." };
  if (!Number.isFinite(lots) || lots < 0.01 || lots > 100) return { ok: false, reason: "Enter the lot size." };
  const root = String(base || brokerBase()).replace(/\/$/, "");
  const stop = Number(stopLoss);
  const target = Number(takeProfit);
  const fill = Number(price);
  try {
    const { response, data } = await brokerGet(
      root,
      "/OrderSendSafe",
      {
        id,
        symbol: name,
        operation,
        volume: lots,
        ...(Number.isFinite(fill) && fill > 0 ? { price: fill } : {}),
        slippage: 30,
        ...(Number.isFinite(stop) && stop > 0 ? { stoploss: stop } : {}),
        ...(Number.isFinite(target) && target > 0 ? { takeprofit: target } : {}),
        comment: comment ? String(comment).replace(/\s+/g, " ").trim().slice(0, COMMENT_MAX) : tradeComment(eaName),
      },
      fetchImpl,
    );
    if (lostSession(data)) return { ok: false, reason: "Connect MetaTrader before sending a trade." };
    const opened = readOpenedOrder(data);
    if (!response.ok || data?.code || !opened) return { ok: false, reason: orderFailure(data) };
    return { ok: true, ...opened, symbol: opened.symbol || name, volume: lots, side: operation === "Buy" ? "buy" : "sell" };
  } catch {
    return { ok: false, reason: "The broker server did not respond. Try again." };
  }
}

function failureReason(code) {
  if (code === "INVALID_ACCOUNT") {
    return "The MetaTrader login was refused. Check the account, password, and server.";
  }
  if (code === "CONNECT_ERROR") return "That broker server could not be opened. Try another server.";
  return "The broker server did not respond. Try again.";
}

async function readSession(response) {
  const text = await response.text();
  const trimmed = text.trim();
  if (!trimmed) return { id: "", reason: "The broker server did not respond. Try again." };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const data = JSON.parse(trimmed);
      if (typeof data === "string") {
        const id = cleanSession(data);
        return id
          ? { id, reason: "" }
          : { id: "", reason: "The broker server did not respond. Try again." };
      }
      return { id: "", reason: failureReason(String(data?.code || "")) };
    } catch {
      return { id: "", reason: "The broker server did not respond. Try again." };
    }
  }
  const id = cleanSession(trimmed.replace(/^"|"$/g, ""));
  return id ? { id, reason: "" } : { id: "", reason: "The broker server did not respond. Try again." };
}

export async function connectBroker({ login, password, server, base, fetchImpl = fetch }) {
  const account = cleanLogin(login);
  const host = cleanServer(server);
  const secret = String(password || "");
  if (!account || !host || secret.length < 1 || secret.length > 128) {
    return { ok: false, reason: "Enter the MetaTrader account number and password." };
  }
  const root = String(base || brokerBase()).replace(/\/$/, "");
  let response;
  try {
    const url = new URL("/ConnectEx", `${root}/`);
    url.searchParams.set("user", account);
    url.searchParams.set("password", secret);
    url.searchParams.set("server", host);
    url.searchParams.set("connectTimeoutSeconds", "45");
    response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json, text/plain" },
    });
  } catch {
    return { ok: false, reason: "The broker server did not respond. Try again." };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, reason: "The broker server refused the connection." };
  }
  const session = await readSession(response);
  if (!session.id) {
    return { ok: false, reason: session.reason || "That broker server could not be opened. Try another server." };
  }
  return { ok: true, id: session.id, login: account, server: host };
}

export async function stopBroker({ id, base, fetchImpl = fetch }) {
  const session = cleanSession(id);
  if (!session) return { ok: false };
  const root = String(base || brokerBase()).replace(/\/$/, "");
  try {
    const url = new URL("/Disconnect", `${root}/`);
    url.searchParams.set("id", session);
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json, text/plain" },
    });
    return { ok: response.ok || response.status === 404 };
  } catch {
    return { ok: false };
  }
}

function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body || "{}");
    } catch {
      return {};
    }
  }
  return {};
}

function requestSessionId(req, body) {
  const queryId = req.query?.id;
  if (queryId) return queryId;
  try {
    return new URL(req.url || "/", "http://desk.local").searchParams.get("id") || body.id;
  } catch {
    return body.id;
  }
}

export default async function handler(req, res) {
  const body = readJson(req);
  try {
    if (req.method === "GET") {
      const result = await listOpenedOrders({ sessionId: requestSessionId(req, body), base: brokerBase() });
      res.status(result.ok ? 200 : result.lost ? 401 : 422).json(result);
      return;
    }
    if (req.method === "POST") {
      const result = await connectBroker({
        login: body.login,
        password: body.password,
        server: body.server,
        base: brokerBase(),
      });
      res.status(result.ok ? 200 : 422).json(result);
      return;
    }
    if (req.method === "DELETE") {
      await stopBroker({ id: body.id, base: brokerBase() });
      res.status(200).json({ ok: true });
      return;
    }
    res.status(405).json({ ok: false, reason: "Enter the MetaTrader account number and password." });
  } catch {
    res.status(502).json({ ok: false, reason: "The broker server did not respond. Try again." });
  }
}
