import { useEffect, useRef, useState } from "react";
import { formatPrice } from "./session.js";

const STEPS = ["Reading chart structure", "Verifying live MT5 price", "Calculating R:R"];

function chartPayload(image) {
  const max = 1024;
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

function planEntry(plan) {
  const fill = Number(plan?.entryPrice);
  if (Number.isFinite(fill) && fill > 0) return fill;
  return plan?.bias === "BUY" ? Number(plan?.entryZoneMax) : Number(plan?.entryZoneMin);
}

function rewardTarget(plan, stopLoss, multiple = 2) {
  const entry = planEntry(plan);
  const stop = Number(stopLoss);
  const risk = plan.bias === "BUY" ? entry - stop : stop - entry;
  if (!(entry > 0) || !(risk > 0) || !(multiple > 0)) return "";
  const target = plan.bias === "BUY" ? entry + risk * multiple : entry - risk * multiple;
  const digits = Math.abs(target) >= 100 ? 2 : Math.abs(target) >= 10 ? 3 : 5;
  return String(Number(target.toFixed(digits)));
}

function rewardToRisk(plan, stopLoss, takeProfit1) {
  const stop = Number(stopLoss);
  const target = Number(takeProfit1);
  const entry = planEntry(plan);
  const risk = plan.bias === "BUY" ? entry - stop : stop - entry;
  const reward = plan.bias === "BUY" ? target - entry : entry - target;
  if (!(risk > 0) || !(reward > 0)) return "";
  const ratio = reward / risk;
  const shown = Math.abs(ratio - Math.round(ratio)) < 0.05 ? String(Math.round(ratio)) : ratio.toFixed(1);
  return `1:${shown}`;
}

export function AiChartScannerCard({ email, licenses, licenseId, mt5 }) {
  const inputRef = useRef(null);
  const previewRef = useRef("");
  const [preview, setPreview] = useState("");
  const [image, setImage] = useState(null);
  const [phase, setPhase] = useState("upload");
  const [step, setStep] = useState(0);
  const [plan, setPlan] = useState(null);
  const [stopLoss, setStopLoss] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [secondTarget, setSecondTarget] = useState("");
  const [riskPercent, setRiskPercent] = useState("1.0");
  const [tradeCount, setTradeCount] = useState("1");
  const [lotSize, setLotSize] = useState("0.10");
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (phase !== "loading") return undefined;
    setStep(0);
    const timer = setInterval(() => setStep((current) => Math.min(current + 1, STEPS.length - 1)), 700);
    return () => clearInterval(timer);
  }, [phase]);

  function chooseFile(file) {
    if (!file) return;
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    const url = URL.createObjectURL(file);
    previewRef.current = url;
    const next = new Image();
    next.onload = () => {
      setImage(next);
      setPreview(url);
      setPlan(null);
      setPhase("upload");
      setNotice("");
    };
    next.onerror = () => {
      URL.revokeObjectURL(url);
      setNotice("That file could not be read.");
    };
    next.src = url;
  }

  async function analyze() {
    const license = licenses.find((item) => item.id === licenseId) || licenses[0];
    if (!license) {
      setNotice("This desk has no active license.");
      return;
    }
    if (!image) {
      setNotice("Upload a chart image first.");
      return;
    }
    if (!mt5.connected || !mt5.accountId) {
      setNotice("Connect MetaTrader before reading a chart.");
      return;
    }
    setNotice("");
    setPhase("loading");
    try {
      const response = await fetch("/api/ai/analyze-chart", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          image: chartPayload(image),
          sessionId: mt5.accountId,
          licenseCode: license.code,
          email,
          source: "SCREENSHOT_UPLOAD",
        }),
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok || !result.plan) {
        setPhase("upload");
        setNotice(result?.reason || "The chart reader did not respond. Try again.");
        return;
      }
      setPlan(result.plan);
      setStopLoss(String(result.plan.stopLoss));
      setTakeProfit(rewardTarget(result.plan, result.plan.stopLoss) || String(result.plan.takeProfit1));
      setSecondTarget(rewardTarget(result.plan, result.plan.stopLoss, 3) || String(result.plan.takeProfit2 ?? ""));
      setRiskPercent(String(result.plan.riskPercent ?? 1));
      setTradeCount("1");
      setLotSize("0.10");
      setPhase("confirm");
    } catch {
      setPhase("upload");
      setNotice("The chart reader did not respond. Try again.");
    }
  }

  async function openTrades() {
    if (!plan || opening) return;
    const count = Math.round(Number(tradeCount));
    const lot = Math.round(Number(lotSize) * 100) / 100;
    if (!Number.isInteger(count) || count < 1 || count > 20) {
      setNotice("Enter how many trades.");
      return;
    }
    if (!Number.isFinite(lot) || lot < 0.01 || lot > 100) {
      setNotice("Enter the lot size.");
      return;
    }
    if (!mt5.connected || !mt5.accountId) {
      setNotice("Connect MetaTrader before sending a trade.");
      return;
    }
    setOpening(true);
    setNotice("");
    try {
      const response = await fetch("/api/ai/open-trades", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: plan.id,
          email,
          sessionId: mt5.accountId,
          stopLoss,
          takeProfit1: takeProfit,
          riskPercent,
          entryPrice: plan.entryPrice,
          lotSize: lot,
          tradeCount: count,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok) {
        if (result?.plan) setPlan(result.plan);
        setNotice(result?.reason || "The broker did not open those trades.");
        return;
      }
      setPlan(result.plan);
      setPhase("opened");
      const sideName = result.plan.bias === "BUY" ? "Buy" : "Sell";
      setNotice(
        `${sideName} ${result.plan.symbol} ${Number(result.lotSize).toFixed(2)} × ${result.tradeCount} opened.`,
      );
    } catch {
      setNotice("The broker did not open those trades.");
    } finally {
      setOpening(false);
    }
  }

  function discard() {
    setPlan(null);
    setPhase("upload");
    setNotice("");
  }

  const ratio = plan ? rewardToRisk(plan, stopLoss, takeProfit) : "";

  return (
    <section className="ai-plan" aria-labelledby="scanner-title">
      {phase !== "confirm" && phase !== "armed" && phase !== "opened" && (
        <>
          <button
            type="button"
            className={phase === "loading" ? "upload scanning" : "upload"}
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              chooseFile(event.dataTransfer.files?.[0]);
            }}
            disabled={phase === "loading"}
          >
            {preview ? <img src={preview} alt="Uploaded chart" /> : <span>Drop a TradingView or MetaTrader chart</span>}
            {phase === "loading" && (
              <span className="detector" aria-hidden="true">
                <i />
              </span>
            )}
          </button>
          <input
            ref={inputRef}
            className="file-input"
            type="file"
            accept="image/*"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              chooseFile(file);
            }}
          />
        </>
      )}

      {phase === "loading" && (
        <ol className="ai-steps">
          {STEPS.map((label, index) => (
            <li key={label} className={index <= step ? "on" : ""}>
              {label}
            </li>
          ))}
        </ol>
      )}

      {phase === "upload" && (
        <button type="button" className="connect-btn" onClick={analyze}>
          Scan
        </button>
      )}

      {plan && (phase === "confirm" || phase === "armed" || phase === "opened") && (
        <div className="ai-confirm">
          <p className={`ai-bias ${plan.bias === "BUY" ? "buy" : "sell"}`}>
            {plan.bias === "BUY" ? "Buy" : "Sell"} {plan.symbol}
          </p>
          <p className="ai-zone">
            Entry {formatPrice(plan.symbol, planEntry(plan))}
          </p>
          <div className="scan-fields">
            <label>
              Stop loss
              <input
                value={stopLoss}
                inputMode="decimal"
                onChange={(event) => {
                  const next = event.target.value;
                  setStopLoss(next);
                  setTakeProfit(rewardTarget(plan, next) || takeProfit);
                  setSecondTarget(rewardTarget(plan, next, 3) || secondTarget);
                }}
                readOnly={phase !== "confirm"}
              />
            </label>
            <label>
              Take profit
              <input value={takeProfit} inputMode="decimal" readOnly />
            </label>
          </div>
          <div className="scan-fields">
            <label>
              Risk %
              <input value={riskPercent} inputMode="decimal" onChange={(event) => setRiskPercent(event.target.value)} readOnly={phase !== "confirm"} />
            </label>
            <p className="ai-rr">{ratio ? `R:R ${ratio}` : "R:R"}</p>
          </div>
          {secondTarget && (
            <p className="ai-second">Second target {formatPrice(plan.symbol, Number(secondTarget))}</p>
          )}
          <p className="ai-summary">{plan.setupSummary}</p>
          {phase !== "opened" && (
            <div className="scan-fields">
              <label>
                Trades
                <input
                  inputMode="numeric"
                  value={tradeCount}
                  onChange={(event) => {
                    setTradeCount(event.target.value);
                    setNotice("");
                  }}
                  placeholder="1"
                />
              </label>
              <label>
                Lot size
                <input
                  inputMode="decimal"
                  value={lotSize}
                  onChange={(event) => {
                    setLotSize(event.target.value);
                    setNotice("");
                  }}
                  placeholder="0.10"
                />
              </label>
            </div>
          )}
          {phase === "armed" ? <p className="scan-note">Plan armed for this license.</p> : null}
          {phase !== "opened" && (
            <button type="button" className="connect-btn" onClick={openTrades} disabled={opening}>
              {opening ? "Opening trades" : "Open trades"}
            </button>
          )}
          {phase === "confirm" && (
            <button type="button" className="connect-btn ghost" onClick={discard} disabled={opening}>
              Discard
            </button>
          )}
        </div>
      )}

      {notice && <p className={phase === "opened" ? "scan-note" : "form-error"}>{notice}</p>}
      {!mt5.connected && <p className="setting-copy">Connect MetaTrader before reading a chart.</p>}
    </section>
  );
}
