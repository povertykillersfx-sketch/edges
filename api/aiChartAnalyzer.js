import { chartKey } from "./readChart.js";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const IMAGE = /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=\s]+$/i;

const PLAN_JSON_SCHEMA = {
  name: "ai_trade_plan",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      is_valid_chart: { type: "boolean" },
      symbol: { type: "string" },
      bias: { type: "string", enum: ["BUY", "SELL", "NO_TRADE"] },
      execution_trigger: { type: "string", enum: ["M5_CONFIRMATION", "M15_CONFIRMATION", "TOUCH_LIMIT"] },
      entry_zone_min: { type: "number" },
      entry_zone_max: { type: "number" },
      stop_loss: { type: "number" },
      take_profit_1: { type: "number" },
      take_profit_2: { type: ["number", "null"] },
      confidence_score: { type: "integer" },
      setup_summary: { type: "string" },
    },
    required: [
      "is_valid_chart",
      "symbol",
      "bias",
      "execution_trigger",
      "entry_zone_min",
      "entry_zone_max",
      "stop_loss",
      "take_profit_1",
      "take_profit_2",
      "confidence_score",
      "setup_summary",
    ],
  },
};

export function minimumStopDistance(symbol) {
  const name = String(symbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (name.includes("XAU") || name.includes("GOLD")) return 1.5;
  if (name.includes("JPY")) return 0.1;
  if (/^[A-Z]{6}$/.test(name)) return 0.001;
  return 0;
}

function level(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 && number < 1_000_000_000 ? number : 0;
}

function roundPrice(value) {
  const size = Math.abs(value);
  const digits = size >= 100 ? 2 : size >= 10 ? 3 : 5;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function planEntry(plan, entry) {
  const fill = level(entry) || level(plan?.entryPrice);
  if (fill) return fill;
  const entryMin = level(plan?.entryZoneMin);
  const entryMax = level(plan?.entryZoneMax);
  if (!entryMin || !entryMax) return 0;
  return plan?.bias === "BUY" ? entryMax : entryMin;
}

export function withMinimumStop(plan, entry) {
  const buy = plan?.bias === "BUY";
  const sell = plan?.bias === "SELL";
  const fill = planEntry(plan, entry);
  const stop = level(plan?.stopLoss);
  const minimum = minimumStopDistance(plan?.symbol);
  if ((!buy && !sell) || !minimum || !fill || !stop) return plan;
  if (buy) {
    if (!(stop < fill) || fill - stop >= minimum) return plan;
    return { ...plan, stopLoss: roundPrice(fill - minimum) };
  }
  if (!(stop > fill) || stop - fill >= minimum) return plan;
  return { ...plan, stopLoss: roundPrice(fill + minimum) };
}

export function withRewardTarget(plan, multiple = 2, entry) {
  const buy = plan?.bias === "BUY";
  const fill = planEntry(plan, entry);
  const stop = level(plan?.stopLoss);
  const risk = buy ? fill - stop : stop - fill;
  if (!(risk > 0) || !(multiple > 0) || !fill) return plan;
  const takeProfit1 = roundPrice(buy ? fill + risk * multiple : fill - risk * multiple);
  const second = plan.takeProfit2 == null ? null : level(plan.takeProfit2);
  const takeProfit2 =
    second && (buy ? second > takeProfit1 : second < takeProfit1)
      ? second
      : roundPrice(buy ? fill + risk * (multiple + 1) : fill - risk * (multiple + 1));
  return { ...plan, entryPrice: fill, takeProfit1, takeProfit2 };
}

export function guardPlan({ plan, liveBid, symbol, requireLive = true }) {
  if (!plan?.isValidChart) return { ok: false, reason: "That image is not a readable price chart." };
  if (plan.bias === "NO_TRADE") return { ok: false, reason: "No trade on this chart." };
  if (plan.bias !== "BUY" && plan.bias !== "SELL") return { ok: false, reason: "No trade on this chart." };
  if (!Number.isInteger(plan.confidenceScore) || plan.confidenceScore < 70) {
    return { ok: false, reason: "The setup is not clear enough to arm." };
  }
  const entryMin = level(plan.entryZoneMin);
  const entryMax = level(plan.entryZoneMax);
  const stop = level(plan.stopLoss);
  const target = level(plan.takeProfit1);
  const second = plan.takeProfit2 == null ? null : level(plan.takeProfit2);
  const entry = planEntry(plan);
  if (!entryMin || !entryMax || entryMin >= entryMax || !stop || !target || !entry) {
    return { ok: false, reason: "The stop and target do not fit that entry zone." };
  }
  const geometry =
    plan.bias === "BUY"
      ? stop < entry && target > entry && (second == null || second > target)
      : stop > entry && target < entry && (second == null || (second > 0 && second < target));
  if (!geometry) return { ok: false, reason: "The stop and target do not fit that entry zone." };
  const distance = Math.abs(entry - stop);
  const minimum = minimumStopDistance(symbol || plan.symbol);
  if (minimum && distance < minimum) return { ok: false, reason: "The stop is too close to the entry." };
  if (!requireLive) return { ok: true };
  const bid = Number(liveBid);
  if (!Number.isFinite(bid) || bid <= 0) return { ok: false, reason: "The live price did not come back." };
  const closest = bid < entryMin ? entryMin : bid > entryMax ? entryMax : bid;
  if (Math.abs(closest - bid) / bid > 0.015) {
    return { ok: false, reason: "The entry is too far from the live price." };
  }
  return { ok: true };
}

function readModelPlan(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text || ""));
  } catch {
    return null;
  }
  const triggers = new Set(["M5_CONFIRMATION", "M15_CONFIRMATION", "TOUCH_LIMIT"]);
  return {
    isValidChart: parsed?.is_valid_chart === true,
    symbol: String(parsed?.symbol || "").toUpperCase().replace(/[^A-Z0-9._+]/g, "").slice(0, 20),
    bias: parsed?.bias === "BUY" || parsed?.bias === "SELL" || parsed?.bias === "NO_TRADE" ? parsed.bias : "NO_TRADE",
    executionTrigger: triggers.has(parsed?.execution_trigger) ? parsed.execution_trigger : "M15_CONFIRMATION",
    entryZoneMin: Number(parsed?.entry_zone_min),
    entryZoneMax: Number(parsed?.entry_zone_max),
    stopLoss: Number(parsed?.stop_loss),
    takeProfit1: Number(parsed?.take_profit_1),
    takeProfit2: parsed?.take_profit_2 == null ? null : Number(parsed.take_profit_2),
    confidenceScore: Math.round(Number(parsed?.confidence_score)),
    setupSummary: String(parsed?.setup_summary || "").replace(/\s+/g, " ").trim().slice(0, 600),
  };
}

function barLine(bar) {
  return `${bar.time || ""} ${bar.open} ${bar.high} ${bar.low} ${bar.close}`.trim();
}

export async function analyzeMarket({
  symbol,
  bars,
  liveBid,
  liveAsk,
  apiKey = chartKey(),
  fetchImpl = fetch,
}) {
  const hinted = String(symbol || "").toUpperCase();
  const bid = Number(liveBid);
  const ask = Number(liveAsk);
  const history = Array.isArray(bars) ? bars.filter((bar) => bar && Number(bar.close) > 0) : [];
  if (!hinted) return { ok: false, reason: "Choose a symbol before starting." };
  if (history.length < 20) return { ok: false, reason: "The live chart did not come back." };
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) {
    return { ok: false, reason: "The live price did not come back." };
  }
  if (!apiKey) return { ok: false, reason: "The chart reader is not connected yet." };
  let response;
  try {
    response = await fetchImpl(OPENAI_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o",
        temperature: 0.1,
        response_format: { type: "json_schema", json_schema: PLAN_JSON_SCHEMA },
        messages: [
          {
            role: "system",
            content: "You read live MetaTrader candles and return only the JSON schema.",
          },
          {
            role: "user",
            content: `Analyse ${hinted} from these M15 candles, oldest first. Each line is time open high low close.\n${history.map(barLine).join("\n")}\nLive broker quote for ${hinted}: bid ${bid}, ask ${ask}. Set symbol to ${hinted}. Set is_valid_chart to true when the candles are usable. bias is BUY when the latest candles are rising, SELL when they are falling, or NO_TRADE when there is no setup. entry_zone_min and entry_zone_max must sit around the live price. stop_loss is beyond the latest swing against the trade. take_profit_1 is twice the stop distance from the entry, and take_profit_2 is the further target, or null. For BUY, stop_loss < entry_zone_min < entry_zone_max < take_profit_1. For SELL, stop_loss > entry_zone_max > entry_zone_min > take_profit_1. confidence_score is an integer from 0 to 100. setup_summary is two sentences about the setup. execution_trigger is M5_CONFIRMATION, M15_CONFIRMATION, or TOUCH_LIMIT.`,
          },
        ],
      }),
    });
  } catch {
    return { ok: false, reason: "The chart reader did not respond. Try again." };
  }
  if (!response.ok) {
    if (response.status === 401) return { ok: false, reason: "The chart reader key was rejected." };
    if (response.status === 429) return { ok: false, reason: "The chart reader is busy. Try again." };
    return { ok: false, reason: "The chart reader did not respond. Try again." };
  }
  const payload = await response.json().catch(() => null);
  const plan = readModelPlan(payload?.choices?.[0]?.message?.content || "");
  if (!plan) return { ok: false, reason: "The chart reader could not read that market." };
  const fill = plan.bias === "BUY" ? ask : bid;
  const spaced = withMinimumStop({ ...plan, symbol: hinted, isValidChart: plan.isValidChart }, fill);
  const guarded = guardPlan({ plan: spaced, liveBid: bid, symbol: hinted, requireLive: true });
  if (!guarded.ok) return guarded;
  const targeted = withRewardTarget(spaced, 2, fill);
  const checked = guardPlan({ plan: { ...targeted, isValidChart: true }, liveBid: bid, symbol: hinted, requireLive: true });
  if (!checked.ok) return checked;
  return { ok: true, plan: { ...targeted, symbol: hinted } };
}

export async function analyzeChart({ imageUrlOrBase64, liveSymbol, liveBid, liveAsk, apiKey = chartKey(), fetchImpl = fetch }) {
  const image = String(imageUrlOrBase64 || "");
  if (!IMAGE.test(image) || image.length > 2_000_000) return { ok: false, reason: "Upload a chart image." };
  if (!apiKey) return { ok: false, reason: "The chart reader is not connected yet." };
  const hinted = String(liveSymbol || "").toUpperCase();
  const bid = Number(liveBid);
  const ask = Number(liveAsk);
  const hasLive = Boolean(hinted) && Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0;
  let response;
  try {
    response = await fetchImpl(OPENAI_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o",
        temperature: 0.1,
        response_format: { type: "json_schema", json_schema: PLAN_JSON_SCHEMA },
        messages: [
          {
            role: "system",
            content: "You read a trading chart screenshot and return only the JSON schema.",
          },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `${hasLive ? `Live broker quote for ${hinted}: bid ${bid}, ask ${ask}. Cross-check the chart Y-axis against that quote. If the scale disagrees with the quote, set is_valid_chart to false and bias to NO_TRADE. ` : ""}Read the symbol printed on the chart, such as XAUUSD, GOLD, or EURUSD, and set symbol to that value. If the symbol is not visible, set is_valid_chart to false and bias to NO_TRADE. If this is not a price chart, set is_valid_chart to false and bias to NO_TRADE. bias is BUY when the right side is rising, SELL when it is falling, or NO_TRADE when there is no setup. entry_zone_min and entry_zone_max are the prices where the order can be filled. stop_loss is beyond the latest swing against the trade. take_profit_1 is twice the stop distance from the entry, and take_profit_2 is the further target, or null. For BUY, stop_loss < entry_zone_min < entry_zone_max < take_profit_1. For SELL, stop_loss > entry_zone_max > entry_zone_min > take_profit_1. confidence_score is an integer from 0 to 100. setup_summary is two sentences about the setup. execution_trigger is M5_CONFIRMATION, M15_CONFIRMATION, or TOUCH_LIMIT.`,
              },
              { type: "image_url", image_url: { url: image, detail: "high" } },
            ],
          },
        ],
      }),
    });
  } catch {
    return { ok: false, reason: "The chart reader did not respond. Try again." };
  }
  if (!response.ok) {
    if (response.status === 401) return { ok: false, reason: "The chart reader key was rejected." };
    if (response.status === 429) return { ok: false, reason: "The chart reader is busy. Try again." };
    return { ok: false, reason: "The chart reader did not respond. Try again." };
  }
  const payload = await response.json().catch(() => null);
  const plan = readModelPlan(payload?.choices?.[0]?.message?.content || "");
  if (!plan) return { ok: false, reason: "The chart reader could not read that image." };
  const symbol = plan.symbol || hinted;
  if (!symbol) return { ok: false, reason: "The symbol was not visible on that chart." };
  const fill = hasLive ? (plan.bias === "BUY" ? ask : bid) : 0;
  const spaced = withMinimumStop({ ...plan, symbol }, fill);
  const guarded = guardPlan({ plan: spaced, liveBid: bid, symbol, requireLive: hasLive });
  if (!guarded.ok) return guarded;
  const targeted = withRewardTarget(spaced, 2, fill);
  const checked = guardPlan({ plan: { ...targeted, isValidChart: true }, liveBid: bid, symbol, requireLive: hasLive });
  if (!checked.ok) return checked;
  return { ok: true, plan: targeted };
}
