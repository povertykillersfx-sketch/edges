import { useEffect, useRef, useState } from "react";
import { ACCENTS, EMPTY_PORTAL, FONTS, SYMBOLS, WORD_COLORS, loadDesk, saveDesk } from "./data.js";
import {
  applyAssetUrls,
  isEmptyPortal,
  loadRemotePortal,
  mergePortal,
  rememberRemote,
  retireLicenseKey,
  saveKeyEmail,
  saveMentor,
  saveSubscription,
  syncPortal,
} from "./remote.js";
import { isRemote } from "./supabase.js";
import {
  clearClientSession,
  clientEmailState,
  clientLoginGate,
  clientSeat,
  clientSeatForDevice,
  deskForEmail,
  deviceId,
  emailAlreadyUsed,
  pendingClientSignup,
  writeClientSession,
  formatElapsed,
  formatPrice,
} from "./session.js";
import { clearPendingSignup, redirectToPayment, rememberPendingSignup } from "./payment.js";
import {
  IconBack,
  IconHome,
  IconLink,
  IconRemove,
  IconScan,
  IconStart,
  IconStop,
  IconSymbols,
  IconTape,
} from "./icons.jsx";
import { AiChartScannerCard } from "./AiChartScannerCard.jsx";
import { ClientHome } from "./ClientHome.jsx";
import { Landing } from "./Landing.jsx";
import { Login } from "./Login.jsx";
import { isClientPortalHost, isStandalone } from "./pwa.js";
import { Portal } from "./Portal.jsx";
import { Mascot } from "./Mascot.jsx";

const saved = loadDesk();
const ADMIN_PATH = "/admin";

function deskPath(path = window.location.pathname) {
  const normal = path.replace(/\/{2,}/g, "/").replace(/\/$/, "") || "/";
  return normal === ADMIN_PATH ? ADMIN_PATH : "/";
}

const openedOnAdmin = deskPath() === ADMIN_PATH;

function useToast() {
  const [message, setMessage] = useState(null);
  const timer = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  function push(text) {
    setMessage(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 2400);
  }

  function dismiss() {
    clearTimeout(timer.current);
    setMessage(null);
  }

  return [message, push, dismiss];
}

export default function App() {
  const [tab, setTab] = useState("home");
  const [picked, setPicked] = useState(saved?.picked ?? ["EURUSD", "XAUUSD"]);
  const [tradeCount, setTradeCount] = useState(saved?.tradeCount ?? "1");
  const [lotSize, setLotSize] = useState(saved?.lotSize ?? "0.01");
  const [theme, setTheme] = useState(
    saved?.theme ?? { font: "Outfit", word: "#f4f1ea", accent: "#10b981", ink: "#042f2e", v: 2 }
  );
  const [mt5, setMt5] = useState(saved?.mt5 ?? { login: "", server: "", connected: false });
  const [trades, setTrades] = useState(saved?.trades ?? []);
  const [portal, setPortal] = useState(saved?.portal ?? EMPTY_PORTAL);
  const [portalOpen, setPortalOpen] = useState(false);
  const settingsTaps = useRef([]);
  const logoTaps = useRef([]);
  const [mt5Password, setMt5Password] = useState("");
  const [mt5Phase, setMt5Phase] = useState("idle");
  const [mt5Error, setMt5Error] = useState("");
  const [running, setRunning] = useState(false);
  const [analysing, setAnalysing] = useState(false);
  const [sessionNote, setSessionNote] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const startRun = useRef(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(
    openedOnAdmin && saved?.account !== "mentor" && saved?.account !== "admin"
  );
  const [signedIn, setSignedIn] = useState(saved?.signedIn === true);
  const [account, setAccount] = useState(saved?.account || "");
  const [entry, setEntry] = useState(openedOnAdmin || saved?.entry === "mentor" ? "mentor" : "app");
  const [mentorId, setMentorId] = useState(saved?.mentorId || "");
  const [authBoot, setAuthBoot] = useState({ step: "", id: "" });
  const [toast, pushToast, dismissToast] = useToast();
  const [remoteReady, setRemoteReady] = useState(!isRemote);
  const portalRef = useRef(portal);
  const toastRef = useRef(pushToast);
  const accountRef = useRef(account);
  const mentorIdRef = useRef(mentorId);
  portalRef.current = portal;
  toastRef.current = pushToast;
  accountRef.current = account;
  mentorIdRef.current = mentorId;
  const onMentorSide =
    (signedIn && (account === "mentor" || account === "admin")) ||
    ((loginOpen || !signedIn) && account !== "mentor" && account !== "admin" && entry === "mentor");

  useEffect(() => {
    saveDesk({
      picked,
      confirmRemove: true,
      tradeCount,
      lotSize,
      theme,
      mt5,
      trades,
      portal,
      signedIn,
      account,
      entry,
      mentorId,
    });
  }, [picked, tradeCount, lotSize, theme, mt5, trades, portal, signedIn, account, entry, mentorId]);

  useEffect(() => {
    const next = onMentorSide ? ADMIN_PATH : "/";
    if (window.location.pathname === next) return;
    if (deskPath() === next) {
      window.history.replaceState({ edgex: next }, "", next);
      return;
    }
    window.history.pushState({ edgex: next }, "", next);
  }, [onMentorSide]);

  useEffect(() => {
    function onPop() {
      const admin = deskPath() === ADMIN_PATH;
      if (signedIn && (account === "mentor" || account === "admin")) {
        if (!admin) window.history.replaceState({ edgex: ADMIN_PATH }, "", ADMIN_PATH);
        return;
      }
      if (admin) {
        setEntry("mentor");
        setLoginOpen(true);
        return;
      }
      setEntry("app");
      setLoginOpen(false);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [signedIn, account]);

  useEffect(() => {
    if (!isRemote) return undefined;
    let cancel = false;
    loadRemotePortal()
      .then(async (remote) => {
        if (cancel) return;
        if (remote && !isEmptyPortal(remote)) {
          const local = portalRef.current;
          const keepClient =
            accountRef.current === "app" && Boolean(local.identity?.email && local.identity?.licenseId);
          const phone = deviceId();
          const seat = keepClient
            ? (remote.subscriptions ?? []).find(
                (item) =>
                  String(item.email || "").toLowerCase() === local.identity.email.toLowerCase() &&
                  item.status === "active"
              )
            : null;
          const otherPhone = Boolean(seat?.deviceId && seat.deviceId !== phone);
          const licenseId = keepClient ? local.identity.licenseId : "";
          const currentKey = licenseId ? (remote.keys ?? []).find((item) => item.id === licenseId) : null;
          const keyRemoved = Boolean(licenseId) && (!currentKey || currentKey.status !== "active");
          const resumed = clientSeatForDevice(remote.subscriptions, remote.keys, phone);
          let merged = mergePortal(local, remote, {
            takeRemoteIdentity: !keepClient || otherPhone || (keyRemoved && !resumed),
          });
          if (keepClient && !otherPhone && !keyRemoved) {
            const localKey = local.keys.find((item) => item.id === licenseId);
            const keys = merged.keys.some((item) => item.id === licenseId)
              ? merged.keys
              : localKey
                ? [localKey, ...merged.keys]
                : merged.keys;
            merged = { ...merged, identity: local.identity, keys };
          }
          if (resumed && (!keepClient || keyRemoved) && !otherPhone) {
            merged = {
              ...merged,
              identity: {
                ...merged.identity,
                firstName: resumed.seat.firstName || merged.identity.firstName,
                lastName: resumed.seat.lastName || merged.identity.lastName,
                email: resumed.seat.email,
                licenseId: resumed.key.id,
                profileId: resumed.key.profileId || merged.identity.profileId,
              },
            };
            setSignedIn(true);
            setAccount("app");
            setEntry("app");
            writeClientSession({ email: resumed.seat.email, licenseId: resumed.key.id });
          } else if (keyRemoved && !resumed) {
            merged = {
              ...merged,
              keys: merged.keys.filter((item) => item.id !== licenseId),
              identity: { ...merged.identity, licenseId: "", profileId: "" },
              subscriptions: merged.subscriptions.map((item) =>
                item.keyId === licenseId && item.status !== "declined"
                  ? { ...item, keyId: "", deviceId: "", plan: "", status: "approved" }
                  : item
              ),
            };
          }
          if (otherPhone) {
            merged = {
              ...merged,
              identity: { ...merged.identity, email: "", licenseId: "", profileId: "" },
            };
          }
          if (otherPhone || (keyRemoved && !resumed)) {
            setSignedIn(false);
            setAccount("");
            clearClientSession();
          }
          setPortal(merged);
          rememberRemote(remote);
        } else if (!isEmptyPortal(portalRef.current)) {
          const replacements = await syncPortal(portalRef.current, {
            account: accountRef.current,
            mentorId: mentorIdRef.current,
          });
          if (!cancel && replacements) {
            setPortal((current) => applyAssetUrls(current, replacements));
          }
        }
        if (!cancel) setRemoteReady(true);
      })
      .catch(() => {
        if (!cancel) toastRef.current("The database did not respond. This browser copy is still here.");
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!isRemote || account !== "admin") return undefined;
    let cancel = false;
    async function pullSignups() {
      try {
        const remote = await loadRemotePortal();
        if (cancel || !remote) return;
        const merged = mergePortal(portalRef.current, remote);
        setPortal(merged);
        rememberRemote(remote);
      } catch {
        // The next pull will try again. Approvals already on this phone stay here.
      }
    }
    pullSignups();
    const id = setInterval(pullSignups, 8000);
    return () => {
      cancel = true;
      clearInterval(id);
    };
  }, [account]);

  useEffect(() => {
    if (!isRemote || !remoteReady) return undefined;
    const id = setTimeout(() => {
      syncPortal(portal, { account, mentorId })
        .then((replacements) => {
          if (replacements) setPortal((current) => applyAssetUrls(current, replacements));
        })
        .catch(() => {
          toastRef.current("The database did not save that change.");
        });
    }, 600);
    return () => clearTimeout(id);
  }, [portal, remoteReady, account, mentorId]);

  useEffect(() => {
    if (running && picked.length === 0) setRunning(false);
  }, [picked, running]);

  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => {
      setElapsed((value) => value + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    function onKey(event) {
      if (event.key !== "Escape") return;
      setSheetOpen(false);
      if (!signedIn || account === "mentor" || account === "admin") {
        setPortalOpen(account === "mentor" || account === "admin");
        return;
      }
      setLoginOpen(false);
      setPortalOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [signedIn, account]);

  const selected = SYMBOLS.filter((symbol) => picked.includes(symbol.id));

  function toggleSymbol(id) {
    setPicked((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  }

  function removeOne(id) {
    setPicked((current) => current.filter((item) => item !== id));
    pushToast(`${id} removed`);
  }

  function requestRemove() {
    setSheetOpen(false);
    setLoginOpen(true);
  }

  function withKey(keys, key) {
    if (!key?.id) return keys;
    return keys.some((item) => item.id === key.id)
      ? keys.map((item) => (item.id === key.id ? { ...item, ...key } : item))
      : [key, ...keys];
  }

  async function findLicenseKey(typed) {
    const match = (list) =>
      (list ?? []).find((item) => item.code.replace(/[^a-zA-Z0-9]/g, "").toUpperCase() === typed) ?? null;
    if (!isRemote) return match(portalRef.current.keys);
    const remote = await loadRemotePortal();
    if (!remote) throw new Error("The desk did not respond.");
    return match(remote.keys);
  }

  async function checkApproval(person) {
    const address = (person?.email || "").trim().toLowerCase();
    const match = (list) =>
      (list ?? []).find((item) => person?.id && item.id === person.id) ??
      (address ? deskForEmail(list, address) : null);
    if (!isRemote) return match(portalRef.current.subscriptions);
    const remote = await loadRemotePortal();
    if (!remote) throw new Error("The desk did not respond.");
    const latest = match(remote.subscriptions);
    const merged = mergePortal(portalRef.current, remote);
    const subscriptions = !latest
      ? merged.subscriptions
      : merged.subscriptions.some((item) => item.id === latest.id)
        ? merged.subscriptions.map((item) => (item.id === latest.id ? latest : item))
        : [latest, ...merged.subscriptions];
    setPortal({ ...merged, subscriptions });
    rememberRemote({ ...remote, subscriptions: remote.subscriptions });
    return latest;
  }

  async function clientSignupStatus(address) {
    const read = (desk) => clientEmailState(address, desk.subscriptions, desk.mentors);
    const local = read(portalRef.current);
    if (local === "taken") return { status: "taken", desk: portalRef.current };
    if (!isRemote) return { status: local, desk: portalRef.current };
    const remote = await loadRemotePortal();
    if (!remote) throw new Error("The desk did not respond.");
    const merged = mergePortal(portalRef.current, remote, { takeRemoteIdentity: false });
    const remoteStatus = read(merged);
    if (local === "taken" || remoteStatus === "taken") return { status: "taken", desk: merged };
    if (local === "pending" || remoteStatus === "pending") return { status: "pending", desk: merged };
    return { status: "new", desk: merged };
  }

  async function signUp(person) {
    const name = String(person.name || [person.firstName, person.lastName].filter(Boolean).join(" ") || "")
      .trim()
      .slice(0, 80);
    const email = String(person.email || "").trim();
    const { status, desk } = await clientSignupStatus(email);
    if (status === "taken") {
      const error = new Error("This email is already used.");
      error.taken = true;
      throw error;
    }
    if (status === "pending") {
      const existing = pendingClientSignup(desk.subscriptions, email);
      if (existing) {
        setPortal((current) => ({
          ...current,
          subscriptions: current.subscriptions.some((item) => item.id === existing.id)
            ? current.subscriptions.map((item) => (item.id === existing.id ? existing : item))
            : [existing, ...current.subscriptions],
        }));
        try {
          await saveSubscription(existing);
        } catch {
          toastRef.current("The signup did not reach the desk. Check the connection and try again.");
          throw new Error("The signup did not reach the desk.");
        }
        rememberPendingSignup(existing);
        return existing;
      }
    }
    const signup = {
      id: crypto.randomUUID(),
      firstName: name.slice(0, 40),
      lastName: "",
      email,
      holder: name,
      status: "pending",
      plan: "",
      keyId: "",
      deviceId: "",
      days: 0,
      at: Date.now(),
    };
    setPortal((current) => ({
      ...current,
      subscriptions: [signup, ...current.subscriptions],
    }));
    try {
      await saveSubscription(signup);
    } catch {
      toastRef.current("The signup did not reach the desk. Check the connection and try again.");
      throw new Error("The signup did not reach the desk.");
    }
    rememberPendingSignup(signup);
    return signup;
  }

  function signUpMentor(person) {
    const mentor = {
      id: crypto.randomUUID(),
      name: person.displayName,
      fullName: person.fullName,
      displayName: person.displayName,
      firstName: person.fullName,
      lastName: "",
      email: person.email,
      phone: person.phone,
      instagram: person.instagram,
      passwordHash: person.passwordHash,
      market: "",
      status: portal.settings.autoApprove ? "approved" : "pending",
      at: Date.now(),
    };
    setPortal((current) => ({
      ...current,
      mentors: [mentor, ...current.mentors],
    }));
    saveMentor(mentor).catch(() => {
      toastRef.current("The signup did not reach the desk. Check the connection and try again.");
    });
    return mentor;
  }

  function enterAuth({ entry: nextEntry, step = "", id = "" }) {
    setAuthBoot({ step, id });
    setEntry(nextEntry);
    setLoginOpen(true);
  }

  function resetMentorPassword({ email, passwordHash }) {
    setPortal((current) => ({
      ...current,
      mentors: current.mentors.map((item) =>
        item.email.toLowerCase() === email.toLowerCase() ? { ...item, passwordHash } : item
      ),
    }));
  }

  async function deskLists() {
    if (!isRemote) return portalRef.current;
    const remote = await loadRemotePortal();
    if (!remote) throw new Error("The desk did not respond.");
    return mergePortal(portalRef.current, remote, { takeRemoteIdentity: false });
  }

  async function emailUsed(address) {
    const local = portalRef.current;
    if (emailAlreadyUsed(address, local.subscriptions, local.mentors)) return true;
    if (!isRemote) return false;
    const remote = await loadRemotePortal();
    if (!remote) throw new Error("The desk did not respond.");
    return emailAlreadyUsed(address, remote.subscriptions, remote.mentors);
  }

  async function claimClient({ firstName, lastName, email, key, signupId, note }) {
    let desk;
    try {
      desk = await deskLists();
    } catch {
      return "The desk did not respond. Try again.";
    }
    const phone = deviceId();
    const gate = clientLoginGate(desk.subscriptions, email);
    if (!gate.ok) return gate.reason;
    const seat = clientSeat({
      email,
      key,
      subscriptions: desk.subscriptions,
      deviceId: phone,
    });
    if (!seat.ok) return seat.reason;
    const address = email.trim();
    const bound = key.email ? key : { ...key, email: address };
    if (!key.email) {
      try {
        await saveKeyEmail(bound);
      } catch {
        return "The license email did not reach the desk.";
      }
    }
    const given = firstName.trim();
    const surname = lastName.trim();
    const seen = new Set(portalRef.current.subscriptions.map((item) => item.id));
    const combined = [
      ...portalRef.current.subscriptions,
      ...desk.subscriptions.filter((item) => item?.id && !seen.has(item.id)),
    ];
    const mine = combined.filter(
      (item) => item.email.toLowerCase() === address.toLowerCase() && item.status !== "declined"
    );
    const seatRow =
      mine.find((item) => item.keyId === bound.id) ||
      mine.find((item) => item.status === "active") ||
      mine.find((item) => signupId && item.id === signupId) ||
      mine.find((item) => item.status === "approved") ||
      null;
    if (!seatRow || (seatRow.status !== "approved" && seatRow.status !== "active")) {
      return "Wait for a super admin to approve this signup.";
    }
    const claimed = {
      ...seatRow,
      firstName: given || seatRow.firstName,
      lastName: surname || seatRow.lastName,
      status: "active",
      keyId: bound.id,
      deviceId: phone,
    };
    const subscriptions = combined.map((item) => {
      if (item.id === claimed.id) return claimed;
      if (item.email.toLowerCase() !== address.toLowerCase() || item.status === "declined") return item;
      if (item.keyId && item.keyId !== bound.id) return { ...item, keyId: "" };
      return item;
    });
    try {
      await saveSubscription(claimed);
      for (const item of subscriptions) {
        if (item.id === claimed.id) continue;
        if (item.email.toLowerCase() !== address.toLowerCase()) continue;
        const before = combined.find((row) => row.id === item.id);
        if (before && before.keyId !== item.keyId) await saveSubscription(item);
      }
      if (seat.previousKeyId && seat.previousKeyId !== bound.id) await retireLicenseKey(seat.previousKeyId);
    } catch {
      return "The license did not reach the desk. Try again.";
    }
    setPortal((current) => ({
      ...current,
      identity: {
        ...current.identity,
        firstName: given || current.identity.firstName,
        lastName: surname || current.identity.lastName,
        email: address,
        licenseId: bound.id,
        profileId: bound.profileId || current.identity.profileId,
      },
      keys: withKey(current.keys, bound).map((item) =>
        seat.previousKeyId && item.id === seat.previousKeyId ? { ...item, status: "revoked" } : item
      ),
      subscriptions,
    }));
    setLoginOpen(false);
    setTab("home");
    setSignedIn(true);
    setAccount("app");
    setMentorId("");
    setEntry("app");
    setPortalOpen(false);
    clearPendingSignup();
    if (note) pushToast(note);
    return "";
  }

  function activateLicense(payload) {
    return claimClient({ ...payload, note: "License activated" });
  }

  async function signIn({ role, email, key, signup, mentor }) {
    if (role === "app") {
      return claimClient({
        firstName: signup?.firstName || "",
        lastName: signup?.lastName || "",
        email,
        key,
        signupId: signup?.id || "",
        note: "Signed in",
      });
    }
    if (role === "mentor" && mentor?.id) setMentorId(mentor.id);
    if (role !== "mentor") setMentorId("");
    setSignedIn(true);
    setAccount(role === "admin" ? "admin" : "mentor");
    setLoginOpen(false);
    setPortalOpen(true);
    setEntry("mentor");
    setTab("home");
    return "";
  }

  function logOut() {
    setRunning(false);
    setSheetOpen(false);
    setPortalOpen(false);
    setLoginOpen(true);
    setEntry("mentor");
    setSignedIn(false);
    setAccount("");
    setMentorId("");
  }

  async function connectMt5() {
    const login = mt5.login.trim();
    const server = mt5.server.trim();
    if (!server) {
      setMt5Phase("error");
      setMt5Error("Search for a broker and choose a server.");
      return;
    }
    if (!/^\d{3,}$/.test(login) || !mt5Password) {
      setMt5Phase("error");
      setMt5Error("Enter the MetaTrader account number and password.");
      return;
    }
    setMt5Error("");
    setMt5Phase("connecting");
    try {
      const response = await fetch("/api/mt5", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ login, password: mt5Password, server }),
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok) {
        setMt5Phase("error");
        setMt5Error(result?.reason || "The broker server did not respond. Try again.");
        return;
      }
      setMt5({ login, server, connected: true, accountId: result.id });
      setMt5Password("");
      setMt5Phase("idle");
    } catch {
      setMt5Phase("error");
      setMt5Error("The broker server did not respond. Try again.");
    }
  }

  function disconnectMt5() {
    const accountId = mt5.accountId;
    setMt5((current) => ({ ...current, connected: false, accountId: null }));
    setMt5Phase("idle");
    setMt5Error("");
    if (accountId) {
      fetch("/api/mt5", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: accountId }),
      }).catch(() => {});
    }
  }

  function openPortalLogin() {
    setSheetOpen(false);
    setPortalOpen(false);
    setEntry("mentor");
    setLoginOpen(true);
  }

  function noteSettingsTap() {
    const now = performance.now();
    const recent = settingsTaps.current.filter((time) => now - time < 700);
    recent.push(now);
    settingsTaps.current = recent;
    if (recent.length < 3) return;
    settingsTaps.current = [];
    openPortalLogin();
  }

  function noteLogoTap() {
    const now = performance.now();
    const recent = logoTaps.current.filter((time) => now - time < 700);
    recent.push(now);
    logoTaps.current = recent;
    if (recent.length < 3) return;
    logoTaps.current = [];
    settingsTaps.current = [];
    openPortalLogin();
  }

  function selectTab(id) {
    setTab(id);
    dismissToast();
    if (id === "settings") noteSettingsTap();
    else settingsTaps.current = [];
  }

  async function toggleRun() {
    if (analysing) {
      startRun.current += 1;
      setAnalysing(false);
      setRunning(false);
      setSessionNote("");
      pushToast("Session stopped");
      return;
    }
    if (!running && picked.length === 0) {
      pushToast("Add a symbol before starting");
      setSheetOpen(true);
      return;
    }
    if (running) {
      startRun.current += 1;
      setRunning(false);
      setSessionNote("");
      pushToast("Session stopped");
      return;
    }
    const license = portal.keys.find((key) => key.id === portal.identity.licenseId && key.status === "active")
      || portal.keys.find((key) => key.status === "active");
    if (!license) {
      pushToast("This desk has no active license.");
      return;
    }
    if (!mt5.connected || !mt5.accountId) {
      pushToast("Connect MetaTrader before starting");
      setTab("tape");
      return;
    }
    const count = Math.round(Number(tradeCount));
    const lot = Math.round(Number(lotSize) * 100) / 100;
    if (!Number.isInteger(count) || count < 1 || count > 20) {
      pushToast("Enter how many trades.");
      return;
    }
    if (!Number.isFinite(lot) || lot < 0.01 || lot > 100) {
      pushToast("Enter the lot size.");
      return;
    }
    const runId = startRun.current + 1;
    startRun.current = runId;
    setElapsed(0);
    setRunning(true);
    setAnalysing(true);
    setSessionNote("Analysing chosen symbols");
    const opened = [];
    const skipped = [];
    for (const symbol of picked) {
      if (startRun.current !== runId) return;
      setSessionNote(`Analysing ${symbol}`);
      try {
        const analysis = await fetch("/api/ai/analyze-symbol", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            symbol,
            sessionId: mt5.accountId,
            licenseCode: license.code,
            email: portal.identity.email,
          }),
        });
        const planResult = await analysis.json().catch(() => null);
        if (startRun.current !== runId) return;
        if (!planResult?.ok || !planResult.plan) {
          skipped.push(`${symbol}: ${planResult?.reason || "No trade"}`);
          continue;
        }
        setSessionNote(`Opening ${symbol}`);
        const trade = await fetch("/api/ai/open-trades", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: planResult.plan.id,
            email: portal.identity.email,
            sessionId: mt5.accountId,
            stopLoss: planResult.plan.stopLoss,
            takeProfit1: planResult.plan.takeProfit1,
            riskPercent: planResult.plan.riskPercent ?? 1,
            entryPrice: planResult.plan.entryPrice,
            lotSize: lot,
            tradeCount: count,
          }),
        });
        const tradeResult = await trade.json().catch(() => null);
        if (startRun.current !== runId) return;
        if (!tradeResult?.ok) {
          skipped.push(`${symbol}: ${tradeResult?.reason || "The broker did not open those trades."}`);
          continue;
        }
        const sideName = tradeResult.plan.bias === "BUY" ? "Buy" : "Sell";
        opened.push(`${sideName} ${tradeResult.plan.symbol}`);
      } catch {
        skipped.push(`${symbol}: The chart reader did not respond. Try again.`);
      }
    }
    if (startRun.current !== runId) return;
    setAnalysing(false);
    const summary = opened.length
      ? `${opened.join(", ")} opened.`
      : skipped[0] || "No trade on the chosen symbols.";
    setSessionNote(summary);
    pushToast(summary);
  }

  const portalHost = isClientPortalHost();
  const loggedOutClient =
    !isStandalone() &&
    !signedIn &&
    account !== "mentor" &&
    account !== "admin" &&
    !loginOpen &&
    entry !== "mentor";
  const showLanding = loggedOutClient && !portalHost;

  if (loggedOutClient && portalHost) {
    return (
      <ClientHome
        onSignIn={() => enterAuth({ entry: "app", step: "signin" })}
        onCreate={async (person) => {
          try {
            return await signUp(person);
          } catch (cause) {
            if (cause?.taken) return { taken: true };
            throw cause;
          }
        }}
      />
    );
  }

  if (showLanding) {
    return (
      <Landing
        onClient={async (person) => {
          try {
            await signUp(person);
          } catch (cause) {
            if (cause?.taken) return "This email is already used.";
            return "The signup did not reach the desk. Check the connection and try again.";
          }
          redirectToPayment();
          return "";
        }}
        onMentor={async (person) => {
          if (await emailUsed(person.email)) return "This email is already used.";
          const created = signUpMentor(person);
          enterAuth({
            entry: "mentor",
            step: created.status === "approved" ? "approved" : "waiting",
            id: created.id,
          });
          return "";
        }}
        onSignIn={(nextEntry) => enterAuth({ entry: nextEntry, step: "signin" })}
      />
    );
  }

  return (
    <div className="studio">
      <div
        className="device app-desk"
        style={{
          "--sans": `"${theme.font}", "Avenir Next", "Segoe UI", sans-serif`,
          "--cream": theme.word,
          "--lime": theme.accent,
          "--lime-ink": theme.ink,
        }}
      >
        <main className="screen">
          {tab === "home" && (
            <Home
              selected={selected}
              elapsed={elapsed}
              running={running}
              analysing={analysing}
              sessionNote={sessionNote}
              tradeCount={tradeCount}
              lotSize={lotSize}
              branding={homeBranding(portal)}
              onRemove={requestRemove}
              onStart={toggleRun}
              onOpenSymbols={() => setSheetOpen(true)}
              onRemoveOne={removeOne}
              onTradeCount={setTradeCount}
              onLotSize={setLotSize}
            />
          )}
          {tab === "scan" && (
            <section className="page">
              <header className="page-head">
                <div>
                  <p className="eyebrow">Desk</p>
                  <h2 id="scanner-title">Chart scanner</h2>
                </div>
              </header>
              <AiChartScannerCard
                email={portal.identity.email}
                licenses={portal.keys.filter((key) => key.status === "active")}
                licenseId={portal.identity.licenseId}
                mt5={mt5}
              />
            </section>
          )}
          {tab === "tape" && (
            <Tape
              mt5={mt5}
              password={mt5Password}
              phase={mt5Phase}
              error={mt5Error}
              onChange={(patch) => setMt5((current) => ({ ...current, ...patch }))}
              onPassword={setMt5Password}
              onConnect={connectMt5}
              onDisconnect={disconnectMt5}
              onBack={() => selectTab("home")}
              onSecretTap={noteSettingsTap}
            />
          )}
          {tab === "settings" && (
            <Settings
              symbolCount={picked.length}
              elapsed={elapsed}
              running={running}
              theme={theme}
              onTheme={(patch) => setTheme((current) => ({ ...current, ...patch }))}
              onSecretTap={noteSettingsTap}
            />
          )}
        </main>

        {(loginOpen || !signedIn) && account !== "mentor" && account !== "admin" && (
          <Login
            key={`${signedIn ? "session" : "gate"}-${entry}-${authBoot.step}-${authBoot.id}`}
            gate={!signedIn}
            bootStep={authBoot.step}
            accountId={authBoot.id}
            subscriptions={portal.subscriptions}
            mentors={portal.mentors}
            keys={portal.keys}
            onClose={() => {
              if (signedIn) setLoginOpen(false);
            }}
            onSignup={signUp}
            onMentorSignup={signUpMentor}
            onEmailUsed={emailUsed}
            onResetMentorPassword={resetMentorPassword}
            onActivate={activateLicense}
            onSignIn={signIn}
            onCheckPaid={checkApproval}
            onFindKey={findLicenseKey}
            onSecretTap={noteSettingsTap}
            onLogoTap={noteLogoTap}
            entry={entry}
          />
        )}

        {signedIn && (account === "mentor" || account === "admin") && (
          <Portal
            key={account === "mentor" ? "mentor" : "admin"}
            role={account === "mentor" ? "mentor" : "admin"}
            mentorId={mentorId}
            portal={portal}
            onChange={setPortal}
            onClose={() => setPortalOpen(false)}
            onLogout={logOut}
          />
        )}

        {sheetOpen && (
          <SymbolSheet
            picked={picked}
            onToggle={toggleSymbol}
            onClose={() => setSheetOpen(false)}
          />
        )}

        {toast && (
          <p className="toast" role="status">
            {toast}
          </p>
        )}

        <nav className="tabbar" aria-label="Primary">
          <TabButton id="home" label="Home" current={tab} onSelect={selectTab} icon={<IconHome />} />
          <TabButton id="scan" label="Chart scanner" current={tab} onSelect={selectTab} icon={<IconScan />} />
          <TabButton id="tape" label="Connect your broker" current={tab} onSelect={selectTab} icon={<IconTape />} />
        </nav>
      </div>
    </div>
  );
}

function artKind(url) {
  if (!url) return "";
  if (url.startsWith("data:video/") || /\.(mp4|webm)(\?|$)/i.test(url)) return "video";
  if (
    url.startsWith("data:image/") ||
    /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url) ||
    /^https?:\/\//.test(url)
  ) {
    return "image";
  }
  return "";
}

function homeBranding(portal) {
  const key = (portal.keys ?? []).find((item) => item.id === portal.identity?.licenseId) ?? null;
  const profile =
    (portal.profiles ?? []).find((item) => item.id === (key?.profileId || portal.identity?.profileId)) ??
    null;
  return {
    name: key?.eaName?.trim() || profile?.name?.trim() || "",
    picture: profile?.picture || key?.picture || "",
    media: profile?.media || "",
  };
}

function Home({
  selected,
  elapsed,
  running,
  analysing,
  sessionNote,
  tradeCount,
  lotSize,
  branding,
  onRemove,
  onStart,
  onOpenSymbols,
  onRemoveOne,
  onTradeCount,
  onLotSize,
}) {
  const picture = branding.picture || "";
  const media = branding.media || "";
  const mediaType = artKind(media);
  const stageSrc = mediaType === "video" || mediaType === "image" ? media : picture;
  const stageKind = artKind(stageSrc);
  const avatar = picture || (mediaType === "image" ? media : "");
  const hasArt = Boolean(stageSrc);

  return (
    <section className={`home ${hasArt ? "has-art" : "no-art"} ${running ? "is-live" : ""}`}>
      <div className="home-stage">
        {stageKind === "video" ? (
          <video className="home-art" src={stageSrc} autoPlay muted loop playsInline />
        ) : stageKind === "image" ? (
          <img className="home-art" src={stageSrc} alt="" />
        ) : null}
        <div className="home-veil" aria-hidden="true" />
        <span className={`live-pill ${running || analysing ? "on" : ""}`}>
          {analysing ? "Scan" : running ? "Live" : "Idle"}
        </span>
        <div className="home-identity">
          <Mascot live={running} src={avatar} alt={branding.name} />
          <h1 className={branding.name ? "wordmark ea-name" : "wordmark"}>
            {branding.name || (
              <>
                EA Host <em>Hub</em>
              </>
            )}
          </h1>
          <p className="powered">
            <i className={running ? "pulse" : ""} />
            Powered by <strong>EA Host Hub</strong>
          </p>
        </div>
      </div>

      <div className="dock">
      <div className="strip">
        <p className="status-line">
          {analysing
            ? sessionNote || "Analysing chosen symbols"
            : running
              ? sessionNote || `Live · ${formatElapsed(elapsed)}`
              : selected.length === 0
                ? "Armed · nothing yet"
                : `Armed · ${selected.length} symbol${selected.length === 1 ? "" : "s"}`}
        </p>
        {selected.length > 0 ? (
          <ul className="chips">
            {selected.map((symbol) => (
              <li key={symbol.id}>
                <button type="button" className="chip" onClick={() => onRemoveOne(symbol.id)}>
                  {symbol.id}
                  <span aria-hidden="true">×</span>
                  <span className="sr-only">Remove {symbol.id}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty-inline">Open Symbols and pick a market to arm.</p>
        )}
      </div>

      <div className="scan-fields home-size">
        <label>
          Trades
          <input
            inputMode="numeric"
            value={tradeCount}
            onChange={(event) => onTradeCount(event.target.value)}
            readOnly={running || analysing}
            placeholder="1"
          />
        </label>
        <label>
          Lot size
          <input
            inputMode="decimal"
            value={lotSize}
            onChange={(event) => onLotSize(event.target.value)}
            readOnly={running || analysing}
            placeholder="0.01"
          />
        </label>
      </div>

      <div className="actions">
        <button type="button" className="action" onClick={onRemove}>
          <IconRemove />
          Remove
        </button>
        <button
          type="button"
          className={`action start ${running ? "is-live" : ""} ${
            selected.length === 0 ? "is-blocked" : ""
          }`}
          aria-pressed={running}
          onClick={onStart}
        >
          {running || analysing ? <IconStop /> : <IconStart />}
          {analysing ? "Stop" : running ? "Stop" : "Start"}
        </button>
        <button type="button" className="action" onClick={onOpenSymbols}>
          {selected.length > 0 && <span className="badge">{selected.length}</span>}
          <IconSymbols />
          Symbols
        </button>
      </div>
      </div>
    </section>
  );
}

function formatPnl(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "0.00";
  const text = Math.abs(amount).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (amount > 0) return `+${text}`;
  if (amount < 0) return `-${text}`;
  return text;
}

function formatLevel(symbol, value, digits) {
  if (value == null || !Number.isFinite(Number(value))) return "";
  if (digits != null) {
    return Number(value).toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }
  return formatPrice(symbol, Number(value));
}

function formatMoney(value, currency) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const amount = Number(value).toLocaleString("en-ZA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return String(currency || "").toUpperCase() === "ZAR" ? `R ${amount}` : amount;
}

function formatClock(date) {
  return date.toLocaleTimeString("en-ZA", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function Tape({ mt5, password, phase, error, onChange, onPassword, onConnect, onDisconnect, onBack, onSecretTap }) {
  const [query, setQuery] = useState(mt5.server || "");
  const [brokers, setBrokers] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState("");
  const [openTrades, setOpenTrades] = useState([]);
  const [openState, setOpenState] = useState("idle");
  const [openError, setOpenError] = useState("");
  const [account, setAccount] = useState({ balance: null, equity: null, currency: "", company: "" });
  const [now, setNow] = useState(() => new Date());
  const searchId = useRef(0);
  const disconnectRef = useRef(onDisconnect);
  disconnectRef.current = onDisconnect;

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2 || text === mt5.server) {
      setBrokers([]);
      setSearching(false);
      setSearchNote("");
      return undefined;
    }
    const id = searchId.current + 1;
    searchId.current = id;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchNote("");
      try {
        const response = await fetch(`/api/brokers?q=${encodeURIComponent(text)}`, { signal: controller.signal });
        const result = await response.json().catch(() => null);
        if (searchId.current !== id) return;
        if (!result?.ok) {
          setBrokers([]);
          setSearchNote(result?.reason || "The broker search did not respond.");
          return;
        }
        setBrokers(result.brokers || []);
        setSearchNote(result.brokers?.length ? "" : "No broker found.");
      } catch (cause) {
        if (cause?.name === "AbortError" || searchId.current !== id) return;
        setBrokers([]);
        setSearchNote("The broker search did not respond.");
      } finally {
        if (searchId.current === id) setSearching(false);
      }
    }, 280);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, mt5.server]);

  useEffect(() => {
    if (!mt5.connected || !mt5.accountId) {
      setOpenTrades([]);
      setOpenState("idle");
      setOpenError("");
      setAccount({ balance: null, equity: null, currency: "", company: "" });
      return undefined;
    }
    let cancelled = false;
    let first = true;
    async function load() {
      if (first) setOpenState("loading");
      try {
        const response = await fetch(`/api/mt5?id=${encodeURIComponent(mt5.accountId)}`);
        const result = await response.json().catch(() => null);
        if (cancelled) return;
        if (result?.lost) {
          disconnectRef.current();
          return;
        }
        if (!result?.ok) {
          setOpenError(result?.reason || "Could not read open trades.");
          setOpenState("error");
          return;
        }
        setAccount({
          balance: result.balance ?? null,
          equity: result.equity ?? null,
          currency: typeof result.currency === "string" ? result.currency : "",
          company: typeof result.company === "string" ? result.company : "",
        });
        setOpenTrades(Array.isArray(result.trades) ? result.trades : []);
        setOpenError(result.tradesError || "");
        setOpenState(result.tradesError ? "error" : "ready");
      } catch {
        if (cancelled) return;
        setOpenError("The broker server did not respond. Try again.");
        setOpenState("error");
      } finally {
        first = false;
      }
    }
    load();
    const timer = setInterval(load, 5000);
    const clock = setInterval(() => setNow(new Date()), 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
      clearInterval(clock);
    };
  }, [mt5.connected, mt5.accountId]);

  function chooseServer(server) {
    setQuery(server);
    setBrokers([]);
    setSearchNote("");
    onChange({ server });
  }

  const floating = openTrades.reduce((sum, trade) => sum + Number(trade.pnl || 0), 0);
  const brokerName = account.company || mt5.server || "Broker";
  const brokerInitial = brokerName.trim().charAt(0).toUpperCase() || "B";
  const currency = account.currency || "";
  const liveLine = currency ? `LIVE MT5 · ${currency}` : "LIVE MT5";

  return (
    <section className="page broker-page">
      <header className="broker-head">
        <button type="button" className="broker-back" onClick={onBack} aria-label="Back">
          <IconBack />
        </button>
        <div>
          <p className="broker-kicker" onClick={onSecretTap}>
            EDGES
          </p>
          <h2 onClick={onSecretTap}>Connect broker</h2>
        </div>
      </header>
      <p className="broker-sub">Live MT5 session — balance, equity, and open trades from your linked account.</p>

      {mt5.connected ? (
        <>
          <div className="broker-account">
            <span className="broker-avatar" aria-hidden="true">
              {brokerInitial}
            </span>
            <div className="broker-account-copy">
              <p className="broker-name">{brokerName}</p>
              <p className="broker-login">Login {mt5.login}</p>
              <p className="broker-login">{currency ? `Live MT5 · ${currency}` : "Live MT5"}</p>
            </div>
            <span className="broker-pill">Connected</span>
          </div>
          <p className="broker-live">
            <span>{liveLine}</span>
            <time dateTime={now.toISOString()}>{formatClock(now)}</time>
          </p>
          <div className="broker-metrics">
            <article>
              <p>Balance</p>
              <strong>{formatMoney(account.balance, currency)}</strong>
              <span>{currency || "—"}</span>
            </article>
            <article>
              <p>Equity</p>
              <strong>{formatMoney(account.equity, currency)}</strong>
              <span>{currency || "—"}</span>
            </article>
          </div>
          <section className="open-pnl" aria-labelledby="open-pnl-title">
            <header className="open-pnl-head">
              <div>
                <p className="eyebrow">Floating P&L</p>
                <h3 id="open-pnl-title">Open EA trades</h3>
              </div>
              {openState === "ready" && openTrades.length > 0 && (
                <strong className={floating >= 0 ? "pnl-up" : "pnl-down"}>{formatPnl(floating)}</strong>
              )}
            </header>
            {openState === "loading" && <p className="setting-copy">Reading open trades…</p>}
            {openState === "error" && <p className="form-error">{openError}</p>}
            {openState === "ready" && openTrades.length === 0 && (
              <p className="setting-copy">No open EA trades on this account.</p>
            )}
            {openTrades.length > 0 && (
              <ul className="open-pnl-list">
                {openTrades.map((trade) => {
                  const levels = [
                    trade.openPrice != null ? `Open ${formatLevel(trade.symbol, trade.openPrice, trade.digits)}` : "",
                    trade.stopLoss != null ? `SL ${formatLevel(trade.symbol, trade.stopLoss, trade.digits)}` : "",
                    trade.takeProfit != null ? `TP ${formatLevel(trade.symbol, trade.takeProfit, trade.digits)}` : "",
                  ].filter(Boolean);
                  return (
                    <li key={trade.ticket}>
                      <div className="open-pnl-row">
                        <div>
                          <p className="open-pnl-symbol">{trade.symbol}</p>
                          <p className="setting-copy">
                            {trade.side === "buy" ? "Buy" : "Sell"} {Number(trade.lots || 0).toFixed(2)} · #{trade.ticket}
                          </p>
                        </div>
                        <strong className={Number(trade.pnl) >= 0 ? "pnl-up" : "pnl-down"}>{formatPnl(trade.pnl)}</strong>
                      </div>
                      {levels.length > 0 && <p className="trade-levels">{levels.join(" · ")}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <button type="button" className="broker-disconnect" onClick={onDisconnect}>
            <IconLink />
            Disconnect
          </button>
        </>
      ) : (
        <form
          className="mt5-form"
          onSubmit={(event) => {
            event.preventDefault();
            onConnect();
          }}
        >
          <label>
            Broker
            <input
              autoComplete="off"
              value={query}
              onChange={(event) => {
                const next = event.target.value;
                setQuery(next);
                if (mt5.server && next.trim() !== mt5.server) onChange({ server: "" });
              }}
              placeholder="Search broker"
            />
          </label>
          {searching && <p className="broker-note">Searching</p>}
          {searchNote && <p className={searchNote === "No broker found." ? "broker-note" : "form-error"}>{searchNote}</p>}
          {brokers.length > 0 && (
            <ul className="broker-list">
              {brokers.map((broker) => (
                <li key={broker.company}>
                  <p>{broker.company}</p>
                  {broker.servers.map((server) => (
                    <button key={server} type="button" onClick={() => chooseServer(server)}>
                      {server}
                    </button>
                  ))}
                </li>
              ))}
            </ul>
          )}
          <label>
            Login
            <input
              inputMode="numeric"
              autoComplete="username"
              value={mt5.login}
              onChange={(event) => onChange({ login: event.target.value })}
              placeholder="Account number"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => onPassword(event.target.value)}
              placeholder="MetaTrader password"
            />
          </label>
          {error && phase === "error" && <p className="form-error">{error}</p>}
          <button type="submit" className="connect-btn" disabled={phase === "connecting"}>
            {phase === "connecting" ? "Connecting" : "Connect MetaTrader"}
          </button>
        </form>
      )}
    </section>
  );
}

function Settings({
  symbolCount,
  elapsed,
  running,
  theme,
  onTheme,
  onSecretTap,
}) {
  return (
    <section className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Desk</p>
          <h2 onClick={onSecretTap}>Settings</h2>
        </div>
      </header>
      <section className="setting-block">
        <p className="setting-title">Interface colour</p>
        <p className="setting-copy">Changes Start, chips, tabs, and highlights across the app.</p>
        <div className="palette-row">
          {ACCENTS.map((color) => (
            <button
              key={color.id}
              type="button"
              className={theme.accent === color.value ? "palette on" : "palette"}
              aria-pressed={theme.accent === color.value}
              onClick={() => onTheme({ accent: color.value, ink: color.ink, v: 2 })}
            >
              <span className="palette-dot" style={{ background: color.value }} />
              {color.name}
            </button>
          ))}
        </div>
      </section>
      <section className="setting-block">
        <p className="setting-title">Text colour</p>
        <p className="setting-copy">Changes the words on Home and in Settings.</p>
        <div className="swatches" role="list">
          {WORD_COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              className={theme.word === color.value ? "swatch on" : "swatch"}
              style={{ background: color.value }}
              aria-label={color.name}
              aria-pressed={theme.word === color.value}
              onClick={() => onTheme({ word: color.value })}
            />
          ))}
        </div>
      </section>
      <section className="setting-block">
        <p className="setting-title">Font</p>
        <p className="setting-copy">Changes the words across EA Host Hub, including MetaTrader.</p>
        <div className="choice-row">
          {FONTS.map((font) => (
            <button
              key={font}
              type="button"
              className={theme.font === font ? "choice on" : "choice"}
              style={{ fontFamily: `"${font}", sans-serif` }}
              aria-pressed={theme.font === font}
              onClick={() => onTheme({ font })}
            >
              {font}
            </button>
          ))}
        </div>
      </section>
      <p className="font-preview" style={{ fontFamily: `"${theme.font}", sans-serif` }}>
        EA Host Hub on MetaTrader
      </p>
      <dl className="about">
        <div>
          <dt>Session</dt>
          <dd>{running ? `Live ${formatElapsed(elapsed)}` : elapsed ? `Stopped ${formatElapsed(elapsed)}` : "Idle"}</dd>
        </div>
        <div>
          <dt>Symbols</dt>
          <dd>{symbolCount}</dd>
        </div>
        <div>
          <dt>Build</dt>
          <dd>EA Host Hub 1.0</dd>
        </div>
      </dl>
      <p className="about-copy">
        EA Host Hub keeps the symbols you choose in one session. Start analyses them and opens
        trades. Remove opens activation.
      </p>
    </section>
  );
}

function SymbolSheet({ picked, onToggle, onClose }) {
  return (
    <div className="sheet" role="presentation" onClick={onClose}>
      <div
        className="sheet-card"
        role="dialog"
        aria-labelledby="sheet-title"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="handle" />
        <header className="sheet-head">
          <div>
            <p className="eyebrow">Watchlist</p>
            <h2 id="sheet-title">Symbols</h2>
          </div>
          <button type="button" className="text-btn" onClick={onClose}>
            Done
          </button>
        </header>
        <ul className="symbol-list">
          {SYMBOLS.map((symbol) => {
            const on = picked.includes(symbol.id);
            return (
              <li key={symbol.id}>
                <button
                  type="button"
                  className={on ? "symbol-row on" : "symbol-row"}
                  aria-pressed={on}
                  onClick={() => onToggle(symbol.id)}
                >
                  <span>
                    <strong>{symbol.id}</strong>
                    <em>{symbol.name}</em>
                  </span>
                  <span className="market">{symbol.market}</span>
                  <span className="check" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function TabButton({ id, label, current, onSelect, icon }) {
  const selected = current === id;
  return (
    <button
      type="button"
      className={selected ? "tab on" : "tab"}
      aria-current={selected ? "page" : undefined}
      onClick={() => onSelect(id)}
    >
      {icon}
      {label}
    </button>
  );
}

