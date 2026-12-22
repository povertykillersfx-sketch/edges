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

function rewardToRisk(plan, stopLoss, takeProfit1) {
  const stop = Number(stopLoss);
  const target = Number(takeProfit1);
  const risk = plan.bias === "BUY" ? plan.entryZoneMin - stop : stop - plan.entryZoneMax;
  const reward = plan.bias === "BUY" ? target - plan.entryZoneMax : plan.entryZoneMin - target;
  if (!(risk > 0) || !(reward > 0)) return "";
  const ratio = reward / risk;
  const shown = Math.abs(ratio - Math.round(ratio)) < 0.05 ? String(Math.round(ratio)) : ratio.toFixed(1);
  return `1:${shown}`;
}

export function AiChartScannerCard({ email, licenses, licenseId, symbolHint, mt5 }) {
  const inputRef = useRef(null);
  const previewRef = useRef("");
  const [preview, setPreview] = useState("");
  const [image, setImage] = useState(null);
  const [symbol, setSymbol] = useState(symbolHint || "XAUUSD");
  const [chosenLicense, setChosenLicense] = useState(licenseId || licenses[0]?.id || "");
  const [phase, setPhase] = useState("upload");
  const [step, setStep] = useState(0);
  const [plan, setPlan] = useState(null);
  const [stopLoss, setStopLoss] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [riskPercent, setRiskPercent] = useState("1.0");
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
    const license = licenses.find((item) => item.id === chosenLicense);
    if (!license) {
      setNotice("Choose an active license.");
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
    if (symbol.trim().length < 3) {
      setNotice("Enter the symbol on the chart.");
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
          symbol: symbol.trim(),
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
      setTakeProfit(String(result.plan.takeProfit1));
      setRiskPercent(String(result.plan.riskPercent ?? 1));
      setPhase("confirm");
    } catch {
      setPhase("upload");
      setNotice("The chart reader did not respond. Try again.");
    }
  }

  async function arm() {
    if (!plan) return;
    setNotice("");
    try {
      const response = await fetch("/api/ai/arm-plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: plan.id,
          email,
          stopLoss,
          takeProfit1: takeProfit,
          riskPercent,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok) {
        setNotice(result?.reason || "The plan did not reach the desk.");
        return;
      }
      setPlan(result.plan);
      setPhase("armed");
    } catch {
      setNotice("The plan did not reach the desk.");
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
      {phase !== "confirm" && phase !== "armed" && (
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
          <label className="scan-symbol">
            Symbol
            <input value={symbol} onChange={(event) => setSymbol(event.target.value.toUpperCase())} placeholder="XAUUSD" />
          </label>
          <label className="scan-symbol">
            License
            <select value={chosenLicense} onChange={(event) => setChosenLicense(event.target.value)}>
              {licenses.length === 0 && <option value="">No active license</option>}
              {licenses.map((license) => (
                <option key={license.id} value={license.id}>
                  {license.eaName || license.label || license.code}
                </option>
              ))}
            </select>
          </label>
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

      {plan && (phase === "confirm" || phase === "armed") && (
        <div className="ai-confirm">
          <p className={`ai-bias ${plan.bias === "BUY" ? "buy" : "sell"}`}>{plan.bias === "BUY" ? "Buy" : "Sell"}</p>
          <p className="ai-zone">
            Entry {formatPrice(plan.symbol, plan.entryZoneMin)} – {formatPrice(plan.symbol, plan.entryZoneMax)}
          </p>
          <div className="scan-fields">
            <label>
              Stop loss
              <input value={stopLoss} inputMode="decimal" onChange={(event) => setStopLoss(event.target.value)} readOnly={phase === "armed"} />
            </label>
            <label>
              Take profit
              <input value={takeProfit} inputMode="decimal" onChange={(event) => setTakeProfit(event.target.value)} readOnly={phase === "armed"} />
            </label>
          </div>
          <div className="scan-fields">
            <label>
              Risk %
              <input value={riskPercent} inputMode="decimal" onChange={(event) => setRiskPercent(event.target.value)} readOnly={phase === "armed"} />
            </label>
            <p className="ai-rr">{ratio ? `R:R ${ratio}` : "R:R"}</p>
          </div>
          {plan.takeProfit2 != null && (
            <p className="ai-second">Second target {formatPrice(plan.symbol, plan.takeProfit2)}</p>
          )}
          <p className="ai-summary">{plan.setupSummary}</p>
          {phase === "confirm" ? (
            <div className="scanner-actions">
              <button type="button" className="connect-btn" onClick={arm}>
                Arm robot
              </button>
              <button type="button" className="connect-btn ghost" onClick={discard}>
                Discard
              </button>
            </div>
          ) : (
            <p className="scan-note">Plan armed for this license.</p>
          )}
        </div>
      )}

      {notice && <p className="form-error">{notice}</p>}
      {!mt5.connected && <p className="setting-copy">Connect MetaTrader before reading a chart.</p>}
    </section>
  );
}
