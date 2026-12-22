import { createSymbolPlan } from "../tradePlans.js";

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

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, reason: "Choose a symbol before starting." });
    return;
  }
  try {
    const result = await createSymbolPlan(readJson(req));
    res.status(result.status).json(result.body);
  } catch {
    res.status(502).json({ ok: false, reason: "The chart reader did not respond. Try again." });
  }
}
