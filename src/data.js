import { readClientSession, writeClientSession } from "./session.js";

export const SYMBOLS = [
  { id: "EURUSD", name: "Euro / US Dollar", market: "FX" },
  { id: "GBPUSD", name: "Pound / US Dollar", market: "FX" },
  { id: "USDJPY", name: "US Dollar / Yen", market: "FX" },
  { id: "XAUUSD", name: "Gold", market: "Metal" },
  { id: "NAS100", name: "Nasdaq 100", market: "Index" },
  { id: "US30", name: "Wall Street 30", market: "Index" },
  { id: "BTCUSD", name: "Bitcoin", market: "Crypto" },
  { id: "ETHUSD", name: "Ether", market: "Crypto" },
];

const KNOWN = new Set(SYMBOLS.map((symbol) => symbol.id));
const STORE_KEY = "edgex.desk.v1";

export const FONTS = ["Outfit", "Manrope", "Space Grotesk", "Sora", "Syne"];

export const WORD_COLORS = [
  { id: "cream", name: "Cream", value: "#f4f1ea" },
  { id: "white", name: "White", value: "#ffffff" },
  { id: "mint", name: "Mint", value: "#d6ffe8" },
  { id: "sand", name: "Sand", value: "#ffe7c2" },
  { id: "ice", name: "Ice", value: "#d7ecff" },
];

export const ACCENTS = [
  { id: "mint", name: "Mint", value: "#10b981", ink: "#042f2e" },
  { id: "lime", name: "Lime", value: "#c8f54a", ink: "#16180d" },
  { id: "cyan", name: "Cyan", value: "#3ee0ff", ink: "#041316" },
  { id: "blue", name: "Blue", value: "#60a5fa", ink: "#071525" },
  { id: "amber", name: "Amber", value: "#ffb020", ink: "#1a1204" },
  { id: "violet", name: "Violet", value: "#c084fc", ink: "#140818" },
  { id: "rose", name: "Rose", value: "#ff7a90", ink: "#1a0a0e" },
  { id: "orange", name: "Orange", value: "#fb923c", ink: "#1a0e04" },
];

export const DEFAULT_THEME = {
  font: "Outfit",
  word: "#f4f1ea",
  accent: "#10b981",
  ink: "#042f2e",
  v: 2,
};

function readTheme(data) {
  const font = FONTS.includes(data?.font) ? data.font : DEFAULT_THEME.font;
  const word = WORD_COLORS.some((color) => color.value === data?.word)
    ? data.word
    : DEFAULT_THEME.word;
  const savedAccent =
    data?.themeV !== 2 && (!data?.accent || data.accent === "#c8f54a")
      ? DEFAULT_THEME.accent
      : data?.accent;
  const accent = ACCENTS.find((color) => color.value === savedAccent) ?? ACCENTS[0];
  return { font, word, accent: accent.value, ink: accent.ink, v: 2 };
}

function readTrades(data) {
  if (!Array.isArray(data?.trades)) return [];
  return data.trades.filter(
    (trade) =>
      trade &&
      typeof trade.id === "string" &&
      typeof trade.login === "string" &&
      typeof trade.symbol === "string" &&
      (trade.side === "buy" || trade.side === "sell")
  );
}

export const PLANS = [
  { id: "desk", name: "Desk" },
  { id: "signal", name: "Signal" },
  { id: "mentor", name: "Mentor" },
];

export const MENTOR_MARKETS = ["FX", "Metal", "Index", "Crypto"];

export const LICENSE_TERMS = [
  { id: "1d", label: "1 day" },
  { id: "7d", label: "1 week" },
  { id: "30d", label: "30 days" },
  { id: "6m", label: "6 months" },
  { id: "1y", label: "1 year" },
  { id: "life", label: "Lifetime" },
];
const TERM_IDS = new Set(LICENSE_TERMS.map((term) => term.id));
const PLAN_IDS = new Set(PLANS.map((plan) => plan.id));

export function readDeviceId(value) {
  return /^[A-Za-z0-9_-]{8,80}$/.test(value || "") ? value : "";
}

export function deviceFromPlan(plan) {
  return PLAN_IDS.has(plan) ? "" : readDeviceId(plan);
}

export function planForDevice(plan, deviceId) {
  if (PLAN_IDS.has(plan)) return plan;
  return readDeviceId(deviceId);
}
const VOLUMES = [0.01, 0.1, 0.5, 1];
const TERMS = [30, 90, 365];

export const EMPTY_PORTAL = {
  keys: [],
  profiles: [],
  settings: { volume: 0.1, days: 30, autoApprove: false },
  subscriptions: [],
  mentors: [],
  identity: { firstName: "", lastName: "", email: "", mentorName: "", licenseId: "", profileId: "" },
};

function clip(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function readAsset(value, prefixes, max) {
  if (typeof value !== "string" || !value) return "";
  if (/^https?:\/\//.test(value)) return value.slice(0, 2000);
  if (prefixes.some((prefix) => value.startsWith(prefix)) && value.length < max) return value;
  return "";
}

function readKey(item) {
  if (!item || typeof item.id !== "string" || typeof item.code !== "string") return null;
  if (item.status !== "active" && item.status !== "revoked") return null;
  const picture = readAsset(item.picture, ["data:image/"], 40000000);
  return {
    id: item.id,
    code: item.code,
    label: clip(item.label, 80),
    name: clip(item.name, 40) || clip(item.label, 40),
    email: clip(item.email, 80),
    term: TERM_IDS.has(item.term) ? item.term : "30d",
    status: item.status,
    at: typeof item.at === "number" ? item.at : 0,
    eaName: clip(item.eaName, 40),
    profileId: typeof item.profileId === "string" ? item.profileId : "",
    mentorId: typeof item.mentorId === "string" ? item.mentorId : "",
    picture,
  };
}

function readProfile(item) {
  if (!item || typeof item.id !== "string" || typeof item.name !== "string") return null;
  const symbols = Array.isArray(item.symbols)
    ? item.symbols.filter((id) => KNOWN.has(id))
    : KNOWN.has(item.symbol)
      ? [item.symbol]
      : [];
  if (symbols.length === 0) return null;
  const picture = readAsset(item.picture, ["data:image/"], 40000000);
  const media = readAsset(item.media, ["data:image/gif", "data:video/"], 40000000);
  return {
    id: item.id,
    name: clip(item.name, 40),
    mentorName: clip(item.mentorName, 40),
    mentorId: typeof item.mentorId === "string" ? item.mentorId : "",
    symbols,
    picture,
    media,
    at: typeof item.at === "number" ? item.at : 0,
  };
}

function readSubscription(item) {
  if (!item || typeof item.id !== "string") return null;
  const allowed = new Set(["pending", "approved", "declined", "active", "ended"]);
  if (!allowed.has(item.status)) return null;
  const firstName = clip(item.firstName, 40);
  const lastName = clip(item.lastName, 40);
  const email = clip(item.email, 80);
  const holder = clip(item.holder, 80) || [firstName, lastName].filter(Boolean).join(" ");
  if (!holder && !email) return null;
  return {
    id: item.id,
    firstName,
    lastName,
    email,
    holder,
    plan: PLAN_IDS.has(item.plan) ? item.plan : "",
    keyId: typeof item.keyId === "string" ? item.keyId : "",
    deviceId: readDeviceId(item.deviceId) || deviceFromPlan(item.plan),
    days: TERMS.includes(item.days) ? item.days : 0,
    status: item.status,
    at: typeof item.at === "number" ? item.at : 0,
  };
}

function readMentor(item) {
  if (!item || typeof item.id !== "string") return null;
  if (item.status !== "pending" && item.status !== "approved" && item.status !== "declined") return null;
  const fullName = clip(item.fullName, 80) || clip(item.firstName, 80);
  const displayName = clip(item.displayName, 40);
  const name = clip(item.name, 80) || displayName || fullName;
  if (!name) return null;
  const passwordHash =
    typeof item.passwordHash === "string" && /^[a-f0-9]{64}$/.test(item.passwordHash) ? item.passwordHash : "";
  return {
    id: item.id,
    name,
    fullName,
    displayName: displayName || name,
    firstName: fullName,
    lastName: clip(item.lastName, 40),
    email: clip(item.email, 80),
    phone: clip(item.phone, 30),
    instagram: clip(item.instagram, 120),
    telegram: clip(item.telegram, 160),
    telegramOn: item.telegramOn === true,
    passwordHash,
    market: MENTOR_MARKETS.includes(item.market) ? item.market : "",
    status: item.status,
    at: typeof item.at === "number" ? item.at : 0,
  };
}

function readPortal(data) {
  const source = data?.portal ?? {};
  const settings = source.settings ?? {};
  const volume = VOLUMES.includes(settings.volume) ? settings.volume : 0.1;
  const days = TERMS.includes(settings.days) ? settings.days : 30;
  const keys = Array.isArray(source.keys) ? source.keys.map(readKey).filter(Boolean) : [];
  const identity = source.identity ?? {};
  const licenseId = keys.some((item) => item.id === identity.licenseId) ? identity.licenseId : "";
  const profilesForIdentity = Array.isArray(source.profiles) ? source.profiles : [];
  const profileId = profilesForIdentity.some((item) => item?.id === identity.profileId)
    ? identity.profileId
    : "";
  return {
    keys,
    profiles: Array.isArray(source.profiles) ? source.profiles.map(readProfile).filter(Boolean) : [],
    settings: {
      volume,
      days,
      autoApprove: Boolean(settings.autoApprove),
    },
    subscriptions: Array.isArray(source.subscriptions)
      ? source.subscriptions.map(readSubscription).filter(Boolean)
      : [],
    mentors: Array.isArray(source.mentors) ? source.mentors.map(readMentor).filter(Boolean) : [],
    identity: {
      firstName: clip(identity.firstName, 40),
      lastName: clip(identity.lastName, 40),
      email: clip(identity.email, 80),
      mentorName: clip(identity.mentorName, 40),
      licenseId,
      profileId,
    },
  };
}

function readSession(value) {
  const id = String(value ?? "").trim();
  return /^[A-Za-z0-9_-]{8,80}$/.test(id) ? id : null;
}

function readMt5(data) {
  const login = typeof data?.mt5?.login === "string" ? data.mt5.login : "";
  const server = typeof data?.mt5?.server === "string" ? data.mt5.server : "";
  const accountId = readSession(data?.mt5?.accountId);
  return {
    login,
    server,
    connected: Boolean(data?.mt5?.connected) && Boolean(login) && Boolean(server) && Boolean(accountId),
    accountId,
  };
}

export function normalizePortal(portal) {
  return readPortal({ portal });
}

export function loadDesk() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const data = raw ? JSON.parse(raw) : {};
    const picked = Array.isArray(data.picked)
      ? data.picked.filter((id) => KNOWN.has(id))
      : null;
    const portal = readPortal(data);
    const savedLicense = typeof data?.portal?.identity?.licenseId === "string" ? data.portal.identity.licenseId : "";
    const savedEmail = typeof data?.portal?.identity?.email === "string" ? data.portal.identity.email : "";
    if (!portal.identity.licenseId && savedLicense) portal.identity.licenseId = savedLicense;
    if (!portal.identity.email && savedEmail) portal.identity.email = savedEmail;
    const mentor = data.signedIn === true && data.account === "mentor";
    const admin = data.signedIn === true && data.account === "admin";
    const remembered = readClientSession();
    const activated =
      (data.signedIn === true && Boolean(portal.identity.licenseId)) || Boolean(remembered?.licenseId);
    if (activated && remembered && !portal.identity.licenseId) {
      portal.identity.email = remembered.email;
      portal.identity.licenseId = remembered.licenseId;
    }
    const signedIn = mentor || admin || activated;
    const account = !signedIn ? "" : data.account === "mentor" || data.account === "admin" ? data.account : "app";
    if (!raw && !signedIn) return null;
    const tradeCount = Math.round(Number(data.tradeCount));
    const lotSize = Math.round(Number(data.lotSize) * 100) / 100;
    return {
      picked,
      confirmRemove: data.confirmRemove == null ? true : Boolean(data.confirmRemove),
      tradeCount: Number.isInteger(tradeCount) && tradeCount >= 1 && tradeCount <= 20 ? String(tradeCount) : "1",
      lotSize:
        data.autoTradeDefaults === 2 && Number.isFinite(lotSize) && lotSize >= 0.01 && lotSize <= 100
          ? lotSize.toFixed(2)
          : "0.01",
      theme: readTheme(data),
      mt5: readMt5(data),
      trades: readTrades(data),
      portal,
      signedIn,
      account,
      entry: data.entry === "mentor" ? "mentor" : "app",
      mentorId: mentor && typeof data.mentorId === "string" ? data.mentorId : "",
    };
  } catch {
    return null;
  }
}

export function saveDesk(desk) {
  try {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        picked: desk.picked,
        confirmRemove: desk.confirmRemove,
        tradeCount: desk.tradeCount,
        lotSize: desk.lotSize,
        autoTradeDefaults: 2,
        font: desk.theme?.font,
        word: desk.theme?.word,
        accent: desk.theme?.accent,
        themeV: 2,
        mt5: {
          login: desk.mt5?.login ?? "",
          server: desk.mt5?.server ?? "",
          connected: Boolean(desk.mt5?.connected) && Boolean(readSession(desk.mt5?.accountId)),
          accountId: readSession(desk.mt5?.accountId),
        },
        trades: desk.trades ?? [],
        portal: desk.portal ?? EMPTY_PORTAL,
        signedIn: desk.signedIn === true,
        account:
          desk.signedIn === true
            ? desk.account === "mentor" || desk.account === "admin"
              ? desk.account
              : "app"
            : "",
        entry: desk.entry === "mentor" ? "mentor" : "app",
        mentorId:
          desk.signedIn === true && desk.account === "mentor" && typeof desk.mentorId === "string"
            ? desk.mentorId
            : "",
      })
    );
    if (desk.signedIn === true && desk.account !== "mentor" && desk.account !== "admin") {
      writeClientSession({
        email: desk.portal?.identity?.email,
        licenseId: desk.portal?.identity?.licenseId,
      });
    }
  } catch {
    // Private mode can block storage; the session still works in memory.
  }
}
