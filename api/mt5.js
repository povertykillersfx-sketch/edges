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

function unwrapRecord(data) {
  if (data && typeof data === "object" && data.result && typeof data.result === "object" && !Array.isArray(data.result)) {
    return data.result;
  }
  return data && typeof data === "object" ? data : null;
}

function readMoneyField(row, ...keys) {
  for (const key of keys) {
    const value = Number(row?.[key]);
    if (Number.isFinite(value)) return Math.round(value * 100) / 100;
  }
  return null;
}

function readTextField(row, ...keys) {
  for (const key of keys) {
    const value = String(row?.[key] ?? "").trim();
    if (value) return value.slice(0, 80);
  }
  return "";
}

export async function readAccountSnapshot({ sessionId, base, fetchImpl = fetch }) {
  const id = cleanSession(sessionId);
  if (!id) return { ok: false, reason: "Connect MetaTrader before reading the account." };
  const root = String(base || brokerBase()).replace(/\/$/, "");
  try {
    const [summaryCall, detailsCall] = await Promise.all([
      brokerGet(root, "/AccountSummary", { id }, fetchImpl),
      brokerGet(root, "/AccountDetails", { id }, fetchImpl),
    ]);
    if (lostSession(summaryCall.data) || lostSession(detailsCall.data)) {
      return { ok: false, lost: true, reason: "Connect MetaTrader before reading the account." };
    }
    const summary = unwrapRecord(summaryCall.data);
    const details = unwrapRecord(detailsCall.data);
    if (
      (!summaryCall.response.ok && !detailsCall.response.ok) ||
      (summary?.code && details?.code) ||
      (!summary && !details)
    ) {
      return { ok: false, reason: "Could not read balance and equity." };
    }
    return {
      ok: true,
      balance: readMoneyField(summary, "balance", "Balance") ?? readMoneyField(details, "balance", "Balance"),
      equity: readMoneyField(summary, "equity", "Equity"),
      currency: readTextField(summary, "currency", "Currency") || readTextField(details, "currency", "Currency"),
      company: readTextField(details, "company", "Company") || readTextField(details, "serverName", "ServerName"),
    };
  } catch {
    return { ok: false, reason: "The broker server did not respond. Try again." };
  }
}

export async function readLinkedDesk({ sessionId, base, fetchImpl = fetch }) {
  const orders = await listOpenedOrders({ sessionId, base, fetchImpl });
  if (orders.lost) return orders;
  const account = await readAccountSnapshot({ sessionId, base, fetchImpl });
  if (account.lost) return { ok: false, lost: true, reason: "Connect MetaTrader before reading trades." };
  if (!orders.ok && !account.ok) return orders;
  return {
    ok: true,
    trades: orders.ok ? orders.trades : [],
    tradesError: orders.ok ? "" : orders.reason,
    balance: account.ok ? account.balance : null,
    equity: account.ok ? account.equity : null,
    currency: account.ok ? account.currency : "",
    company: account.ok ? account.company : "",
  };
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

function normalizeCode(code) {
  const value = String(code ?? "").trim().toUpperCase();
  if (value === "65540") return "CONNECT_ERROR";
  if (value === "65541") return "TIMEOUT";
  return value;
}

function failureReason(code) {
  const value = normalizeCode(code);
  if (value === "INVALID_ACCOUNT") {
    return "The MetaTrader login was refused. Check the account, password, and server.";
  }
  if (value === "CONNECT_ERROR") return "That broker server could not be opened. Try another server.";
  return "The broker server did not respond. Try again.";
}

function ipv4Octets(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((part) => part >= 0 && part <= 255) ? octets : null;
}

export function isPrivateBrokerHost(host) {
  const name = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!name) return true;
  if (name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local") || name.endsWith(".internal")) {
    return true;
  }
  if (name.includes(":") && (name === "::1" || name.startsWith("fc") || name.startsWith("fd") || name.startsWith("fe80:"))) {
    return true;
  }
  const octets = ipv4Octets(name);
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function parseBrokerAccess(entry) {
  const raw = String(entry || "").trim();
  if (!raw) return null;
  const split = raw.startsWith("[") ? raw.indexOf("]:") : raw.lastIndexOf(":");
  const host = (split > 0 ? raw.slice(0, split) : raw).replace(/^\[|\]$/g, "").trim();
  const port = split > 0 ? Number(raw.slice(split + (raw.startsWith("[") ? 2 : 1))) : 443;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

export function publicBrokerAccess(payload, server) {
  const wanted = String(server || "").trim().toLowerCase();
  if (!wanted || !Array.isArray(payload)) return [];
  const seen = new Set();
  const endpoints = [];
  for (const item of payload) {
    for (const row of Array.isArray(item?.results) ? item.results : []) {
      if (String(row?.name || "").trim().toLowerCase() !== wanted) continue;
      for (const entry of Array.isArray(row?.access) ? row.access : []) {
        const parsed = parseBrokerAccess(entry);
        if (!parsed || isPrivateBrokerHost(parsed.host)) continue;
        const key = `${parsed.host.toLowerCase()}:${parsed.port}`;
        if (seen.has(key)) continue;
        seen.add(key);
        endpoints.push(parsed);
      }
    }
  }
  return endpoints;
}

function orderPublicAccess(endpoints) {
  const first = [];
  const rest = [];
  const seenHost = new Set();
  for (const item of endpoints) {
    const key = item.host.toLowerCase();
    if (seenHost.has(key)) rest.push(item);
    else {
      seenHost.add(key);
      first.push(item);
    }
  }
  return [...first, ...rest];
}

function searchQueries(server) {
  const name = String(server || "").trim();
  const queries = [];
  const add = (value) => {
    const query = String(value || "").trim().slice(0, 40);
    if (query.length >= 2 && !queries.includes(query)) queries.push(query);
  };
  add(name);
  add(name.split("-")[0]);
  add(name.replace(/[^A-Za-z0-9]+/g, " ").trim());
  return queries;
}

async function lookupPublicAccess(root, server, fetchImpl) {
  for (const query of searchQueries(server)) {
    try {
      const url = new URL("/Search", `${root}/`);
      url.searchParams.set("company", query);
      const response = await fetchImpl(url, { headers: { accept: "application/json" } });
      if (!response.ok) continue;
      const payload = await response.json().catch(() => null);
      const endpoints = publicBrokerAccess(payload, server);
      if (endpoints.length) return endpoints;
    } catch {
      continue;
    }
  }
  return [];
}

async function readSession(response) {
  const text = await response.text();
  const trimmed = text.trim();
  if (!trimmed) return { id: "", code: "", reason: "The broker server did not respond. Try again." };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const data = JSON.parse(trimmed);
      if (typeof data === "string") {
        const id = cleanSession(data);
        return id
          ? { id, code: "", reason: "" }
          : { id: "", code: "", reason: "The broker server did not respond. Try again." };
      }
      const code = normalizeCode(data?.code);
      return { id: "", code, reason: failureReason(code) };
    } catch {
      return { id: "", code: "", reason: "The broker server did not respond. Try again." };
    }
  }
  const id = cleanSession(trimmed.replace(/^"|"$/g, ""));
  return id ? { id, code: "", reason: "" } : { id: "", code: "", reason: "The broker server did not respond. Try again." };
}

async function brokerConnect(root, path, params, fetchImpl) {
  const url = new URL(path, `${root}/`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json, text/plain" },
    });
  } catch {
    return { id: "", code: "", reason: "The broker server did not respond. Try again.", refused: false };
  }
  if (response.status === 401 || response.status === 403) {
    return { id: "", code: "", reason: "The broker server refused the connection.", refused: true };
  }
  const session = await readSession(response);
  return { ...session, refused: false };
}

function connectOpened(session) {
  return Boolean(session.id) || session.code === "INVALID_ACCOUNT";
}

export async function connectBroker({ login, password, server, base, fetchImpl = fetch }) {
  const account = cleanLogin(login);
  const host = cleanServer(server);
  const secret = String(password || "");
  if (!account || !host || secret.length < 1 || secret.length > 128) {
    return { ok: false, reason: "Enter the MetaTrader account number and password." };
  }
  const root = String(base || brokerBase()).replace(/\/$/, "");
  const endpoints = orderPublicAccess(await lookupPublicAccess(root, host, fetchImpl));
  let last = { id: "", code: "", reason: "That broker server could not be opened. Try another server.", refused: false };

  for (const endpoint of endpoints.slice(0, 6)) {
    last = await brokerConnect(
      root,
      "/Connect",
      {
        user: account,
        password: secret,
        host: endpoint.host,
        port: endpoint.port,
        connectTimeoutSeconds: 8,
      },
      fetchImpl,
    );
    if (last.refused) return { ok: false, reason: last.reason };
    if (last.id) return { ok: true, id: last.id, login: account, server: host };
    if (last.code === "INVALID_ACCOUNT") return { ok: false, reason: last.reason };
  }

  last = await brokerConnect(
    root,
    "/ConnectEx",
    {
      user: account,
      password: secret,
      server: host,
      connectTimeoutSeconds: 15,
    },
    fetchImpl,
  );
  if (last.refused) return { ok: false, reason: last.reason };
  if (last.id) return { ok: true, id: last.id, login: account, server: host };
  if (connectOpened(last) || last.reason) {
    return { ok: false, reason: last.reason || "That broker server could not be opened. Try another server." };
  }
  return { ok: false, reason: "That broker server could not be opened. Try another server." };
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
      const result = await readLinkedDesk({ sessionId: requestSessionId(req, body), base: brokerBase() });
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
