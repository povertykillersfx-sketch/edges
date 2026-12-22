import { supabase } from "../src/supabase.js";
import { analyzeChart, analyzeMarket, guardPlan, planEntry, withMinimumStop, withRewardTarget } from "./aiChartAnalyzer.js";
import { brokerBase, liveBars, liveQuote, sendMarketOrder, tradeComment } from "./mt5.js";

const SOURCES = new Set(["SCREENSHOT_UPLOAD", "PRE_SESSION_CRON"]);
const FOUR_HOURS = 4 * 60 * 60 * 1000;

function compactCode(value) {
  return String(value || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

export function planFromRow(row) {
  if (!row?.id) return null;
  return {
    id: row.id,
    userId: row.user_id,
    licenseKeyId: row.license_key_id,
    source: row.source,
    symbol: row.symbol,
    bias: row.bias,
    executionTrigger: row.execution_trigger,
    entryZoneMin: Number(row.entry_zone_min),
    entryZoneMax: Number(row.entry_zone_max),
    stopLoss: Number(row.stop_loss),
    takeProfit1: Number(row.take_profit_1),
    takeProfit2: row.take_profit_2 == null ? null : Number(row.take_profit_2),
    riskPercent: Number(row.risk_percent),
    confidenceScore: Number(row.confidence_score),
    setupSummary: row.setup_summary || "",
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function rowFromPlan(plan) {
  return {
    id: plan.id,
    user_id: plan.userId,
    license_key_id: plan.licenseKeyId,
    source: plan.source,
    symbol: plan.symbol,
    bias: plan.bias,
    execution_trigger: plan.executionTrigger,
    entry_zone_min: plan.entryZoneMin,
    entry_zone_max: plan.entryZoneMax,
    stop_loss: plan.stopLoss,
    take_profit_1: plan.takeProfit1,
    take_profit_2: plan.takeProfit2,
    risk_percent: plan.riskPercent,
    confidence_score: plan.confidenceScore,
    setup_summary: plan.setupSummary,
    status: plan.status,
    expires_at: plan.expiresAt,
    created_at: plan.createdAt,
  };
}

async function defaultTableReady() {
  if (!supabase) return false;
  const { error } = await supabase.from("ai_trade_plans").select("id").limit(1);
  return error?.code !== "PGRST205";
}

async function defaultFindLicense(code) {
  if (!supabase) return { ok: false, reason: "The desk did not respond." };
  const { data, error } = await supabase.from("license_keys").select("id,code,email,status").eq("status", "active");
  if (error) return { ok: false, reason: "The desk did not respond." };
  const wanted = compactCode(code);
  const key = (data || []).find((item) => compactCode(item.code) === wanted);
  return key ? { ok: true, key } : { ok: false, reason: "That license is not active." };
}

async function defaultReadEaName(licenseKeyId) {
  if (!supabase || !licenseKeyId) return "";
  const { data } = await supabase
    .from("license_keys")
    .select("ea_name,profile_id,name")
    .eq("id", licenseKeyId)
    .maybeSingle();
  const eaName = String(data?.ea_name || "").trim();
  if (eaName) return eaName;
  const profileId = String(data?.profile_id || "").trim();
  if (profileId) {
    const profile = await supabase.from("ea_profiles").select("name").eq("id", profileId).maybeSingle();
    const profileName = String(profile.data?.name || "").trim();
    if (profileName) return profileName;
  }
  return String(data?.name || "").trim();
}

async function defaultInsertPlan(plan) {
  if (!supabase) return { ok: false, reason: "The plan did not reach the desk." };
  const { data, error } = await supabase.from("ai_trade_plans").insert(rowFromPlan(plan)).select("*").maybeSingle();
  if (error || !data) {
    const missing = String(error?.code || error?.message || "").includes("PGRST205");
    return { ok: false, reason: missing ? "The plan table is not on the desk yet." : "The plan did not reach the desk." };
  }
  return { ok: true, plan: planFromRow(data) };
}

async function defaultReadPlan(id) {
  if (!supabase) return { ok: false, reason: "The desk did not respond." };
  const { data, error } = await supabase.from("ai_trade_plans").select("*").eq("id", id).maybeSingle();
  if (error || !data) return { ok: false, reason: "That plan was not found." };
  return { ok: true, plan: planFromRow(data) };
}

async function defaultUpdatePlan(plan) {
  if (!supabase) return { ok: false, reason: "The plan did not reach the desk." };
  const { data, error } = await supabase
    .from("ai_trade_plans")
    .update({
      stop_loss: plan.stopLoss,
      take_profit_1: plan.takeProfit1,
      risk_percent: plan.riskPercent,
      status: plan.status,
    })
    .eq("id", plan.id)
    .select("*")
    .maybeSingle();
  if (error || !data) return { ok: false, reason: "The plan did not reach the desk." };
  return { ok: true, plan: planFromRow(data) };
}

function licenseMatches(key, email) {
  const saved = String(key?.email || "").trim().toLowerCase();
  const given = String(email || "").trim().toLowerCase();
  if (!saved) return true;
  return Boolean(given) && saved === given;
}

function cleanRisk(value) {
  const risk = Math.round(Number(value) * 100) / 100;
  return risk >= 0.1 && risk <= 10 ? risk : 0;
}

function cleanLot(value) {
  const lot = Math.round(Number(value) * 100) / 100;
  return Number.isFinite(lot) && lot >= 0.01 && lot <= 100 ? lot : 0;
}

function cleanCount(value) {
  const count = Math.round(Number(value));
  return Number.isInteger(count) && count >= 1 && count <= 20 ? count : 0;
}

export async function createPendingPlan(body, deps = {}) {
  const email = String(body?.email || "").trim().toLowerCase();
  const source = SOURCES.has(body?.source) ? body.source : "SCREENSHOT_UPLOAD";
  const findLicense = deps.findLicense || defaultFindLicense;
  const insertPlan = deps.insertPlan || defaultInsertPlan;
  const tableReady = deps.tableReady || defaultTableReady;
  const quote = deps.liveQuote || liveQuote;
  const read = deps.analyzeChart || analyzeChart;
  const now = deps.now || Date.now;
  const license = await findLicense(body?.licenseCode);
  if (!license.ok) return { status: 422, body: { ok: false, reason: license.reason } };
  if (!licenseMatches(license.key, email)) {
    return { status: 422, body: { ok: false, reason: "That license is not active." } };
  }
  if (!(await tableReady())) {
    return { status: 503, body: { ok: false, reason: "The plan table is not on the desk yet." } };
  }
  const analysis = await read({
    imageUrlOrBase64: body?.image,
    fetchImpl: deps.fetchImpl,
  });
  if (!analysis.ok) return { status: 422, body: analysis };
  const detected = String(analysis.plan?.symbol || "").trim();
  if (!detected) return { status: 422, body: { ok: false, reason: "The symbol was not visible on that chart." } };
  const prices = await quote({
    sessionId: body?.sessionId,
    symbol: detected,
    base: brokerBase(),
    fetchImpl: deps.fetchImpl,
  });
  if (!prices.ok) return { status: 422, body: prices };
  const fill = analysis.plan.bias === "BUY" ? prices.ask : prices.bid;
  const spaced = withRewardTarget(
    withMinimumStop({ ...analysis.plan, isValidChart: true, symbol: prices.symbol, entryPrice: fill }, fill),
    2,
    fill,
  );
  const checked = guardPlan({
    plan: spaced,
    liveBid: prices.bid,
    symbol: prices.symbol,
  });
  if (!checked.ok) return { status: 422, body: checked };
  const createdAt = new Date(now()).toISOString();
  const draft = {
    id: crypto.randomUUID(),
    userId: email,
    licenseKeyId: license.key.id,
    source,
    symbol: prices.symbol,
    bias: analysis.plan.bias,
    executionTrigger: analysis.plan.executionTrigger,
    entryZoneMin: analysis.plan.entryZoneMin,
    entryZoneMax: analysis.plan.entryZoneMax,
    stopLoss: spaced.stopLoss,
    takeProfit1: spaced.takeProfit1,
    takeProfit2: spaced.takeProfit2,
    riskPercent: 1,
    confidenceScore: analysis.plan.confidenceScore,
    setupSummary: analysis.plan.setupSummary,
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date(now() + FOUR_HOURS).toISOString(),
    createdAt,
  };
  const saved = await insertPlan(draft);
  if (!saved.ok) return { status: 502, body: saved };
  return { status: 200, body: { ok: true, plan: { ...saved.plan, entryPrice: fill } } };
}

export async function createSymbolPlan(body, deps = {}) {
  const email = String(body?.email || "").trim().toLowerCase();
  const findLicense = deps.findLicense || defaultFindLicense;
  const insertPlan = deps.insertPlan || defaultInsertPlan;
  const tableReady = deps.tableReady || defaultTableReady;
  const bars = deps.liveBars || liveBars;
  const read = deps.analyzeMarket || analyzeMarket;
  const now = deps.now || Date.now;
  const license = await findLicense(body?.licenseCode);
  if (!license.ok) return { status: 422, body: { ok: false, reason: license.reason } };
  if (!licenseMatches(license.key, email)) {
    return { status: 422, body: { ok: false, reason: "That license is not active." } };
  }
  if (!(await tableReady())) {
    return { status: 503, body: { ok: false, reason: "The plan table is not on the desk yet." } };
  }
  const requested = String(body?.symbol || "").trim().toUpperCase();
  if (!requested) return { status: 422, body: { ok: false, reason: "Choose a symbol before starting." } };
  const history = await bars({
    sessionId: body?.sessionId,
    symbol: requested,
    base: brokerBase(),
    fetchImpl: deps.fetchImpl,
  });
  if (!history.ok) return { status: 422, body: history };
  const analysis = await read({
    symbol: history.symbol,
    bars: history.bars,
    liveBid: history.bid,
    liveAsk: history.ask,
    fetchImpl: deps.fetchImpl,
  });
  if (!analysis.ok) return { status: 422, body: analysis };
  const fill = analysis.plan.bias === "BUY" ? history.ask : history.bid;
  const spaced = withRewardTarget(
    withMinimumStop({ ...analysis.plan, isValidChart: true, symbol: history.symbol, entryPrice: fill }, fill),
    2,
    fill,
  );
  const checked = guardPlan({
    plan: spaced,
    liveBid: history.bid,
    symbol: history.symbol,
  });
  if (!checked.ok) return { status: 422, body: checked };
  const createdAt = new Date(now()).toISOString();
  const draft = {
    id: crypto.randomUUID(),
    userId: email,
    licenseKeyId: license.key.id,
    source: "PRE_SESSION_CRON",
    symbol: history.symbol,
    bias: analysis.plan.bias,
    executionTrigger: analysis.plan.executionTrigger,
    entryZoneMin: analysis.plan.entryZoneMin,
    entryZoneMax: analysis.plan.entryZoneMax,
    stopLoss: spaced.stopLoss,
    takeProfit1: spaced.takeProfit1,
    takeProfit2: spaced.takeProfit2,
    riskPercent: 1,
    confidenceScore: analysis.plan.confidenceScore,
    setupSummary: analysis.plan.setupSummary,
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date(now() + FOUR_HOURS).toISOString(),
    createdAt,
  };
  const saved = await insertPlan(draft);
  if (!saved.ok) return { status: 502, body: saved };
  return { status: 200, body: { ok: true, plan: { ...saved.plan, entryPrice: fill } } };
}

export function geometryOnly(plan) {
  const entry = planEntry(plan);
  return guardPlan({
    plan: {
      ...plan,
      entryPrice: entry,
      isValidChart: true,
      confidenceScore: Math.max(70, Number(plan.confidenceScore) || 70),
    },
    liveBid: entry,
    symbol: plan.symbol,
  });
}

function withFillReward(plan, fill) {
  const priced = { ...plan, entryPrice: fill };
  return withRewardTarget(withMinimumStop(priced, fill), 2, fill);
}

export async function armPendingPlan(body, deps = {}) {
  const readPlan = deps.readPlan || defaultReadPlan;
  const updatePlan = deps.updatePlan || defaultUpdatePlan;
  const now = deps.now || Date.now;
  const existing = await readPlan(String(body?.id || ""));
  if (!existing.ok) return { status: 422, body: existing };
  const plan = existing.plan;
  if (plan.status !== "PENDING_CONFIRMATION") {
    return { status: 422, body: { ok: false, reason: "That plan can no longer be armed." } };
  }
  if (Date.parse(plan.expiresAt) <= now()) {
    return { status: 422, body: { ok: false, reason: "That plan has expired." } };
  }
  const email = String(body?.email || "").trim().toLowerCase();
  if (plan.userId && email && plan.userId !== email) {
    return { status: 422, body: { ok: false, reason: "That plan can no longer be armed." } };
  }
  const risk = cleanRisk(body?.riskPercent ?? plan.riskPercent);
  if (!risk) return { status: 422, body: { ok: false, reason: "Enter a risk between 0.1 and 10 percent." } };
  const next = {
    ...plan,
    stopLoss: Number(body?.stopLoss),
    takeProfit1: Number(body?.takeProfit1),
    riskPercent: risk,
    entryPrice: Number(body?.entryPrice) || plan.entryPrice,
  };
  const geometry = geometryOnly(next);
  if (!geometry.ok) return { status: 422, body: geometry };
  const armed = await updatePlan({ ...next, status: "ARMED" });
  if (!armed.ok) return { status: 502, body: armed };
  return { status: 200, body: { ok: true, plan: { ...armed.plan, entryPrice: next.entryPrice } } };
}

export async function openPlanTrades(body, deps = {}) {
  const readPlan = deps.readPlan || defaultReadPlan;
  const updatePlan = deps.updatePlan || defaultUpdatePlan;
  const quote = deps.liveQuote || liveQuote;
  const send = deps.sendMarketOrder || sendMarketOrder;
  const readEaName = deps.readEaName || defaultReadEaName;
  const now = deps.now || Date.now;
  const existing = await readPlan(String(body?.id || ""));
  if (!existing.ok) return { status: 422, body: existing };
  const plan = existing.plan;
  if (plan.status === "EXECUTED") {
    return { status: 422, body: { ok: false, reason: "Those trades are already open." } };
  }
  if (plan.status !== "PENDING_CONFIRMATION" && plan.status !== "ARMED") {
    return { status: 422, body: { ok: false, reason: "That plan can no longer open trades." } };
  }
  if (Date.parse(plan.expiresAt) <= now()) {
    return { status: 422, body: { ok: false, reason: "That plan has expired." } };
  }
  const email = String(body?.email || "").trim().toLowerCase();
  if (plan.userId && email && plan.userId !== email) {
    return { status: 422, body: { ok: false, reason: "That plan can no longer open trades." } };
  }
  const lot = cleanLot(body?.lotSize);
  if (!lot) return { status: 422, body: { ok: false, reason: "Enter the lot size." } };
  const count = cleanCount(body?.tradeCount);
  if (!count) return { status: 422, body: { ok: false, reason: "Enter how many trades." } };
  const sessionId = String(body?.sessionId || "").trim();
  if (!sessionId) return { status: 422, body: { ok: false, reason: "Connect MetaTrader before sending a trade." } };

  let ready = plan;
  if (plan.status === "PENDING_CONFIRMATION") {
    const armed = await armPendingPlan(
      {
        id: plan.id,
        email,
        stopLoss: body?.stopLoss ?? plan.stopLoss,
        takeProfit1: body?.takeProfit1 ?? plan.takeProfit1,
        riskPercent: body?.riskPercent ?? plan.riskPercent,
        entryPrice: body?.entryPrice ?? plan.entryPrice,
      },
      { readPlan, updatePlan, now },
    );
    if (!armed.body?.ok) return armed;
    ready = armed.body.plan;
  } else if (body?.stopLoss != null || body?.takeProfit1 != null) {
    const next = {
      ...plan,
      stopLoss: Number(body?.stopLoss ?? plan.stopLoss),
      takeProfit1: Number(body?.takeProfit1 ?? plan.takeProfit1),
    };
    const geometry = geometryOnly(next);
    if (!geometry.ok) return { status: 422, body: geometry };
    ready = next;
  }

  const prices = await quote({
    sessionId,
    symbol: ready.symbol,
    base: brokerBase(),
    fetchImpl: deps.fetchImpl,
  });
  if (!prices.ok) return { status: 422, body: prices };
  const fill = ready.bias === "BUY" ? prices.ask : prices.bid;
  const rewarded = withFillReward(ready, fill);
  const geometry = geometryOnly(rewarded);
  if (!geometry.ok) return { status: 422, body: geometry };
  ready = rewarded;
  const comment = tradeComment(await readEaName(ready.licenseKeyId));
  const opened = [];
  for (let index = 0; index < count; index += 1) {
    const sent = await send({
      sessionId,
      symbol: prices.symbol,
      side: ready.bias,
      volume: lot,
      stopLoss: ready.stopLoss,
      takeProfit: ready.takeProfit1,
      price: fill,
      comment,
      base: brokerBase(),
      fetchImpl: deps.fetchImpl,
    });
    if (!sent.ok) {
      return {
        status: 422,
        body: {
          ok: false,
          reason: opened.length
            ? `${sent.reason} ${opened.length} of ${count} trades opened.`
            : sent.reason,
          opened,
          plan: ready,
        },
      };
    }
    opened.push(sent);
  }
  const executed = await updatePlan({ ...ready, status: "EXECUTED" });
  if (!executed.ok) {
    return { status: 502, body: { ok: false, reason: "The trades opened, but the plan did not update.", opened, plan: ready } };
  }
  return {
    status: 200,
    body: { ok: true, plan: { ...executed.plan, entryPrice: fill, stopLoss: ready.stopLoss, takeProfit1: ready.takeProfit1 }, opened, lotSize: lot, tradeCount: count },
  };
}
