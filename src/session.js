const QUOTES = {
  EURUSD: { price: 1.0864, step: 0.0008, digits: 4 },
  GBPUSD: { price: 1.2715, step: 0.001, digits: 4 },
  USDJPY: { price: 151.42, step: 0.08, digits: 2 },
  XAUUSD: { price: 2648.3, step: 1.2, digits: 2 },
  NAS100: { price: 20142, step: 8, digits: 1 },
  US30: { price: 42318, step: 12, digits: 1 },
  BTCUSD: { price: 67240, step: 45, digits: 0 },
  ETHUSD: { price: 3248, step: 3.5, digits: 2 },
};

function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function formatPrice(id, value) {
  const digits = QUOTES[id]?.digits ?? 2;
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatElapsed(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function direction(row) {
  if (!row) return "flat";
  if (row.price > row.open) return "up";
  if (row.price < row.open) return "down";
  return "flat";
}

export function changeLabel(row) {
  if (!row) return "0.00%";
  const pct = ((row.price - row.open) / row.open) * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

export function openSession(ids) {
  const book = {};
  for (const id of ids) {
    const price = QUOTES[id]?.price;
    if (price == null) continue;
    book[id] = { price, open: price, points: Array(16).fill(price) };
  }
  return book;
}

export function syncBook(book, ids) {
  const next = {};
  for (const id of ids) {
    if (book[id]) {
      next[id] = book[id];
      continue;
    }
    const price = QUOTES[id]?.price;
    if (price == null) continue;
    next[id] = { price, open: price, points: Array(16).fill(price) };
  }
  return next;
}

export function tickBook(book) {
  const next = {};
  for (const [id, row] of Object.entries(book)) {
    const spec = QUOTES[id];
    if (!spec) continue;
    const way = Math.random() < 0.5 ? -1 : 1;
    const magnitude = spec.step * (0.45 + Math.random() * 0.7);
    let price = roundTo(Math.max(row.price + way * magnitude, spec.step), spec.digits);
    if (price === row.price) {
      price = roundTo(row.price + way * 10 ** -spec.digits, spec.digits);
    }
    next[id] = { ...row, price, points: [...row.points.slice(1), price] };
  }
  return next;
}

const DEVICE_KEY = "edgex.device.v1";
const SESSION_KEY = "edgex.session.v1";

function readCookie(name) {
  try {
    const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return match ? decodeURIComponent(match[1]) : "";
  } catch {
    return "";
  }
}

function writeCookie(name, value) {
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // The browser can block cookies. The local copy still keeps the session.
  }
}

function clearCookie(name) {
  try {
    document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`;
  } catch {
    // Ignore a blocked cookie jar.
  }
}

function validDevice(value) {
  return /^[A-Za-z0-9_-]{8,80}$/.test(value || "") ? value : "";
}

export function deviceId() {
  try {
    const existing = validDevice(readCookie(DEVICE_KEY)) || validDevice(localStorage.getItem(DEVICE_KEY));
    const next =
      existing ||
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `dev${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
    localStorage.setItem(DEVICE_KEY, next);
    writeCookie(DEVICE_KEY, next);
    return next;
  } catch {
    const fromCookie = validDevice(readCookie(DEVICE_KEY));
    if (fromCookie) return fromCookie;
    return "device-local";
  }
}

export function readClientSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY) || readCookie(SESSION_KEY);
    const data = raw ? JSON.parse(raw) : null;
    const email = String(data?.email || "").trim();
    const licenseId = String(data?.licenseId || "").trim();
    if (!email || !licenseId) return null;
    return { email, licenseId };
  } catch {
    return null;
  }
}

export function writeClientSession(session) {
  const email = String(session?.email || "").trim();
  const licenseId = String(session?.licenseId || "").trim();
  if (!email || !licenseId) {
    clearClientSession();
    return;
  }
  const raw = JSON.stringify({ email, licenseId });
  try {
    localStorage.setItem(SESSION_KEY, raw);
  } catch {
    // Private mode can block storage. The cookie still keeps the session.
  }
  writeCookie(SESSION_KEY, raw);
}

export function clearClientSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore a blocked store.
  }
  clearCookie(SESSION_KEY);
}

export function clientSeatForDevice(subscriptions, keys, phone) {
  if (!phone) return null;
  const seat = (subscriptions ?? []).find(
    (item) => item.status === "active" && item.deviceId === phone && item.keyId
  );
  if (!seat) return null;
  const key = (keys ?? []).find((item) => item.id === seat.keyId && item.status === "active");
  if (!key) return null;
  return { seat, key };
}

export function emailAlreadyUsed(email, subscriptions, mentors) {
  const address = String(email || "").trim().toLowerCase();
  if (!address) return false;
  const client = (subscriptions ?? []).some(
    (item) => String(item.email || "").toLowerCase() === address && item.status !== "declined"
  );
  const mentor = (mentors ?? []).some(
    (item) => String(item.email || "").toLowerCase() === address && item.status !== "declined"
  );
  return client || mentor;
}

export function deskForEmail(subscriptions, email) {
  const address = String(email || "").trim().toLowerCase();
  const rows = (subscriptions ?? []).filter((item) => String(item.email || "").toLowerCase() === address);
  return (
    rows.find((item) => item.status === "active") ||
    rows.find((item) => item.status === "approved") ||
    rows.find((item) => item.status === "pending") ||
    rows.find((item) => item.status === "declined") ||
    null
  );
}

export function pendingClientSignup(subscriptions, email) {
  const address = String(email || "").trim().toLowerCase();
  return (
    (subscriptions ?? []).find(
      (item) => String(item.email || "").toLowerCase() === address && item.status === "pending"
    ) ?? null
  );
}

export function clientEmailState(email, subscriptions, mentors) {
  const address = String(email || "").trim().toLowerCase();
  if (!address) return "new";
  const mentor = (mentors ?? []).some(
    (item) => String(item.email || "").toLowerCase() === address && item.status !== "declined"
  );
  if (mentor) return "taken";
  const desk = deskForEmail(subscriptions, address);
  if (!desk || desk.status === "declined") return "new";
  if (desk.status === "pending") return "pending";
  return "taken";
}

export function clientLoginGate(subscriptions, email) {
  const desk = deskForEmail(subscriptions, email);
  if (!desk) {
    return { ok: false, reason: "Sign up with this email and wait for a super admin to approve it." };
  }
  if (desk.status === "pending") {
    return { ok: false, reason: "Wait for a super admin to approve this signup." };
  }
  if (desk.status === "declined") {
    return { ok: false, reason: "This signup was declined." };
  }
  if (desk.status !== "approved" && desk.status !== "active") {
    return { ok: false, reason: "Wait for a super admin to approve this signup." };
  }
  return { ok: true, desk };
}

export function clientSeat({ email, key, subscriptions, deviceId: phone }) {
  const address = String(email || "").trim().toLowerCase();
  const gate = clientLoginGate(subscriptions, address);
  if (!gate.ok) return gate;
  const rows = (subscriptions ?? []).filter(
    (item) => String(item.email || "").toLowerCase() === address && item.status !== "declined"
  );
  if (key?.email && String(key.email).toLowerCase() !== address) {
    return { ok: false, reason: "That license key does not match this email." };
  }
  const holders = (subscriptions ?? []).filter(
    (item) => item.keyId && key?.id && item.keyId === key.id && item.status !== "declined"
  );
  const foreign = holders.find((item) => String(item.email || "").toLowerCase() !== address);
  if (foreign) return { ok: false, reason: "That license key has already been used." };
  const own = holders.find((item) => String(item.email || "").toLowerCase() === address);
  const bound = rows.find((item) => item.status === "active" && item.deviceId);
  if (bound?.deviceId && phone && bound.deviceId !== phone) {
    return { ok: false, reason: "This email is already on another device." };
  }
  if (own) return { ok: true, resume: true, previousKeyId: "" };
  const previous = rows.find(
    (item) =>
      item.keyId &&
      key?.id &&
      item.keyId !== key.id &&
      (item.status === "active" || item.status === "approved")
  );
  return { ok: true, resume: false, previousKeyId: previous?.keyId || "" };
}

export function toPolyline(points, width = 112, height = 36) {
  if (!points?.length) return "";
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || Math.abs(min) * 0.002 || 1;
  return points
    .map((value, index) => {
      const x = (index / Math.max(points.length - 1, 1)) * width;
      const y = height - 4 - ((value - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
