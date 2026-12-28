import { useEffect, useRef, useState } from "react";
import { LICENSE_TERMS, PLANS, SYMBOLS } from "./data.js";
import { IdentityForm } from "./IdentityForm.jsx";
import { releaseLicenseKey } from "./remote.js";
import { isRemote } from "./supabase.js";

const VIEWS = {
  dashboard: "Dashboard",
  license: "Generate license key",
  profile: "Create EA profile",
  settings: "Settings",
  subscriptions: "Subscriptions",
  mentors: "Approve mentors",
};

function makeKey() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const body = [...bytes].map((value) => alphabet[value % alphabet.length]).join("");
  return `EDGX-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

function planName(id) {
  return PLANS.find((plan) => plan.id === id)?.name ?? id;
}

export function Portal({ portal, onChange, onClose, onLogout, role = "admin", mentorId = "" }) {
  const [view, setView] = useState("dashboard");
  const scroller = useRef(null);

  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [view]);

  function patch(next) {
    onChange({ ...portal, ...next });
  }

  if (role === "mentor") {
    return <MentorPortal portal={portal} mentorId={mentorId} onChange={onChange} onLogout={onLogout} />;
  }

  return (
    <section className="portal admin-desk" ref={scroller} aria-labelledby="portal-title">
      <header className="page-head">
        <div>
          <p className="eyebrow">Super admin</p>
          <h2 id="portal-title">{view === "dashboard" ? "Super admin" : VIEWS[view]}</h2>
        </div>
        {view === "dashboard" ? (
          <button type="button" className="text-btn" onClick={onClose}>
            Close
          </button>
        ) : (
          <button type="button" className="text-btn" onClick={() => setView("dashboard")}>
            Back
          </button>
        )}
      </header>

      {view === "dashboard" && <Dashboard portal={portal} onOpen={setView} onLogout={onLogout} />}
      {view === "license" && <LicenseKeys portal={portal} onPatch={patch} />}
      {view === "profile" && <EaProfiles portal={portal} onPatch={patch} />}
      {view === "settings" && <PortalSettings portal={portal} onPatch={patch} />}
      {view === "subscriptions" && <Subscriptions portal={portal} onPatch={patch} />}
      {view === "mentors" && <Mentors portal={portal} onPatch={patch} />}
    </section>
  );
}

function Dashboard({ portal, onOpen, onLogout }) {
  const active = portal.keys.filter((item) => item.status === "active").length;
  const revoked = portal.keys.filter((item) => item.status === "revoked").length;
  const mentors = portal.mentors.filter((item) => item.status === "approved").length;
  const pending = portal.mentors.filter((item) => item.status === "pending").length;
  const subscriptions = portal.subscriptions.filter((item) => item.status === "active").length;
  const waiting = portal.subscriptions.filter((item) => item.status === "pending").length;
  const items = [
    ["license", "Generate license key", `${active} active · ${revoked} revoked`],
    ["profile", "Create EA profile", `${portal.profiles.filter((item) => !item.mentorId).length} saved`],
    ["settings", "Settings", "Name, mentor, and EA picture"],
    ["subscriptions", "Subscriptions", waiting ? `${waiting} waiting` : `${subscriptions} active`],
    ["mentors", "Approve mentors", pending ? `${pending} pending · ${mentors} approved` : `${mentors} approved`],
  ];

  return (
    <>
      <dl className="portal-stats">
        <div>
          <dt>Active keys</dt>
          <dd>{active}</dd>
        </div>
        <div>
          <dt>Revoked keys</dt>
          <dd>{revoked}</dd>
        </div>
        <div>
          <dt>Total mentors</dt>
          <dd>{mentors}</dd>
        </div>
        <div>
          <dt>Pending approval</dt>
          <dd>{pending}</dd>
        </div>
      </dl>
      <p className="portal-label">Approved mentors</p>
      {mentors === 0 ? (
        <p className="setting-copy">No approved mentors.</p>
      ) : (
        <ul className="portal-rows">
          {portal.mentors
            .filter((item) => item.status === "approved")
            .map((item) => (
              <li key={item.id}>
                <div>
                  <p className="setting-title">{item.displayName || item.name}</p>
                  <p className="setting-copy">{[item.email, item.phone].filter(Boolean).join(" · ")}</p>
                </div>
              </li>
            ))}
        </ul>
      )}
      <div className="portal-menu">
        {items.map(([id, title, copy]) => (
          <button key={id} type="button" className="setting-link" onClick={() => onOpen(id)}>
            <span>
              <p className="setting-title">{title}</p>
              <p className="setting-copy">{copy}</p>
            </span>
            <span aria-hidden="true">›</span>
          </button>
        ))}
      </div>
      <button type="button" className="connect-btn ghost portal-logout" onClick={onLogout}>
        Log out
      </button>
    </>
  );
}

function termLabel(id) {
  return LICENSE_TERMS.find((term) => term.id === id)?.label ?? id;
}

const KEY_TERMS = [
  { id: "life", label: "Lifetime" },
  { id: "1y", label: "1 Year" },
  { id: "6m", label: "6 Months" },
  { id: "30d", label: "1 Month" },
  { id: "7d", label: "1 Week" },
];

function LicenseKeys({ portal, onPatch, mentorId = "" }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [term, setTerm] = useState("30d");
  const [profileId, setProfileId] = useState("");
  const [error, setError] = useState("");
  const eas = portal.profiles.filter((item) => !item.mentorId);

  function generate(event) {
    event.preventDefault();
    const holder = name.trim();
    const address = email.trim();
    const profile = eas.find((item) => item.id === profileId);
    if (!holder || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError("Enter a name and a valid email address.");
      return;
    }
    if (!profile) {
      setError("Select an EA you created.");
      return;
    }
    const key = {
      id: crypto.randomUUID(),
      code: makeKey(),
      label: holder,
      name: holder,
      email: address,
      term,
      status: "active",
      at: Date.now(),
      eaName: profile.name,
      profileId: profile.id,
      mentorId: mentorId || "",
      picture: profile.picture || "",
    };
    onPatch({ keys: [key, ...portal.keys] });
    setName("");
    setEmail("");
    setError("");
  }

  return (
    <>
      <form className="portal-form" onSubmit={generate}>
        <label>
          Name
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
            placeholder="Name"
          />
        </label>
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setError("");
            }}
            placeholder="Email address"
          />
        </label>
        <label>
          EA
          <select
            value={profileId}
            onChange={(event) => {
              setProfileId(event.target.value);
              setError("");
            }}
          >
            <option value="">Choose an EA</option>
            {eas.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {eas.length === 0 && (
          <p className="setting-copy">Create an EA profile first, then select it here.</p>
        )}
        <p className="portal-label">How long it lasts</p>
        <div className="choice-row">
          {LICENSE_TERMS.filter((item) => item.id !== "7d").map((item) => (
            <button
              key={item.id}
              type="button"
              className={term === item.id ? "choice on" : "choice"}
              aria-pressed={term === item.id}
              onClick={() => {
                setTerm(item.id);
                setError("");
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        {error && <p className="form-error">{error}</p>}
        <button type="submit" className="connect-btn">
          Generate key
        </button>
      </form>
      {portal.keys.length === 0 ? (
        <p className="setting-copy">No license keys yet.</p>
      ) : (
        <ul className="portal-rows">
          {portal.keys.map((item) => (
            <li key={item.id}>
              <div>
                <p className="license-code">{item.code}</p>
                <p className="setting-copy">
                  {item.status === "active" ? "Active" : "Revoked"}
                  {item.name ? ` · ${item.name}` : ""}
                  {item.email ? ` · ${item.email}` : ""}
                  {` · ${termLabel(item.term)}`}
                  {item.eaName ? ` · ${item.eaName}` : ""}
                </p>
              </div>
              {item.status === "active" && (
                <button
                  type="button"
                  className="text-btn"
                  onClick={() =>
                    onPatch({
                      keys: portal.keys.map((key) =>
                        key.id === item.id ? { ...key, status: "revoked" } : key
                      ),
                    })
                  }
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function MentorKeys({ keys, profiles, mentorId, onPatch, onMenu }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [term, setTerm] = useState("");
  const [profileId, setProfileId] = useState("");
  const [error, setError] = useState("");
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);

  function reset() {
    setName("");
    setEmail("");
    setTerm("");
    setProfileId("");
    setError("");
    setCreated(null);
    setCopied(false);
  }

  function generate(event) {
    event.preventDefault();
    const holder = name.trim();
    const address = email.trim();
    const profile = profiles.find((item) => item.id === profileId);
    if (!holder || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError("Enter the client name and the email this key belongs to.");
      return;
    }
    if (!profile) {
      setError("Select an EA.");
      return;
    }
    if (!KEY_TERMS.some((item) => item.id === term)) {
      setError("Choose how long the key lasts.");
      return;
    }
    const key = {
      id: crypto.randomUUID(),
      code: makeKey(),
      label: holder,
      name: holder,
      email: address,
      term,
      status: "active",
      at: Date.now(),
      eaName: profile.name,
      profileId: profile.id,
      mentorId: mentorId || "",
      picture: profile.picture || "",
    };
    onPatch({ keys: [key, ...keys] });
    setCreated(key);
    setError("");
    setCopied(false);
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(created.code);
      setCopied(true);
      setError("");
      return;
    } catch {
      const area = document.createElement("textarea");
      area.value = created.code;
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      if (ok) {
        setCopied(true);
        setError("");
        return;
      }
    }
    setCopied(false);
    setError("Copy the key from the screen. This browser blocked the clipboard.");
  }

  const termName = KEY_TERMS.find((item) => item.id === created?.term)?.label ?? "";

  return (
    <div className="key-page">
      <button type="button" className="ea-menu" aria-label="Menu" onClick={onMenu}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M5 7h14M5 12h14M5 17h14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <section className="key-card">
        {created && (
          <button type="button" className="key-back" aria-label="Back" onClick={reset}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                d="M14.5 6.5 8.5 12l6 5.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <span className="key-glow" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="32" height="32">
            <circle cx="8" cy="15" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path
              d="M10.8 15H21M16.4 15v2.6M19.4 15v2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </span>
        <h2 id="portal-title">Generate License</h2>
        <p className="key-kicker">{created ? "Key created" : "Create new license key"}</p>
        {created ? (
          <div className="key-result">
            <div className="key-code">
              <strong>{created.code}</strong>
              <button type="button" aria-label="Copy key" onClick={copyCode}>
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <rect x="8" y="8" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M6 15H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1" fill="none" stroke="currentColor" strokeWidth="1.8" />
                </svg>
              </button>
            </div>
            <div className="key-pills">
              {created.email && <span className="key-pill">{created.email}</span>}
              <span className="key-pill">{termName}</span>
            </div>
            <div className="key-pills">
              <span className="key-pill">{created.name}</span>
            </div>
            {copied && (
              <p className="key-note" role="status">
                Copied.
              </p>
            )}
            {error && <p className="form-error">{error}</p>}
            <button type="button" className="key-go" onClick={reset}>
              Generate Another License
            </button>
          </div>
        ) : (
          <form onSubmit={generate} noValidate>
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
              placeholder="Client name"
              aria-label="Client name"
              maxLength={40}
            />
            <input
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setError("");
              }}
              placeholder="Client email"
              aria-label="Client email"
            />
            <select
              value={profileId}
              aria-label="EA"
              onChange={(event) => {
                setProfileId(event.target.value);
                setError("");
              }}
            >
              <option value="">Select an EA</option>
              {profiles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <div className="key-terms">
              {KEY_TERMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={term === item.id ? "key-term on" : "key-term"}
                  aria-pressed={term === item.id}
                  onClick={() => {
                    setTerm(item.id);
                    setError("");
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {error && <p className="form-error">{error}</p>}
            <button type="submit" className="key-go">
              Generate Key
            </button>
          </form>
        )}
        <p className="key-count">Total keys generated: {keys.length}</p>
      </section>
      <footer className="ea-foot">
        <img src="/ea-hosting-logo.png" alt="" />
        <strong>
          EA Host <span>Hub</span>
        </strong>
        <span className="ea-online">
          <i /> Systems online
        </span>
      </footer>
    </div>
  );
}

function EaProfiles({ portal, onPatch, mentorId = "", lockedMentor = "" }) {
  const [name, setName] = useState("");
  const [mentorName, setMentorName] = useState("");
  const [symbols, setSymbols] = useState([]);
  const [error, setError] = useState("");
  const visible = mentorId
    ? portal.profiles.filter((item) => item.mentorId === mentorId)
    : portal.profiles.filter((item) => !item.mentorId);

  function toggleSymbol(id) {
    setError("");
    setSymbols((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  }

  function create(event) {
    event.preventDefault();
    const eaName = name.trim();
    const mentor = lockedMentor || mentorName.trim();
    if (!eaName || !mentor) {
      setError("Enter the EA name and the mentor name.");
      return;
    }
    if (symbols.length === 0) {
      setError("Select at least one symbol.");
      return;
    }
    onPatch({
      profiles: [
        {
          id: crypto.randomUUID(),
          name: eaName,
          mentorName: mentor,
          mentorId: mentorId || "",
          symbols,
          at: Date.now(),
        },
        ...portal.profiles,
      ],
    });
    setName("");
    setMentorName("");
    setSymbols([]);
    setError("");
  }

  return (
    <>
      <form className="portal-form" onSubmit={create}>
        <label>
          EA name
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
            placeholder="EA name"
          />
        </label>
        {lockedMentor ? (
          <p className="setting-copy">Mentor · {lockedMentor}</p>
        ) : (
          <label>
            Mentor name
            <input
              value={mentorName}
              onChange={(event) => {
                setMentorName(event.target.value);
                setError("");
              }}
              placeholder="Mentor name"
            />
          </label>
        )}
        <p className="portal-label">Symbols</p>
        <div className="choice-row">
          {SYMBOLS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={symbols.includes(item.id) ? "choice on" : "choice"}
              aria-pressed={symbols.includes(item.id)}
              onClick={() => toggleSymbol(item.id)}
            >
              {item.id}
            </button>
          ))}
        </div>
        {error && <p className="form-error">{error}</p>}
        <button type="submit" className="connect-btn">
          Create profile
        </button>
      </form>
      {visible.length === 0 ? (
        <p className="setting-copy">No EA profiles yet.</p>
      ) : (
        <ul className="portal-rows">
          {visible.map((item) => (
            <li key={item.id}>
              <div>
                <p className="setting-title">{item.name}</p>
                <p className="setting-copy">
                  {item.mentorName ? `${item.mentorName} · ` : ""}
                  {item.symbols.join(", ")}
                </p>
              </div>
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  onPatch({ profiles: portal.profiles.filter((profile) => profile.id !== item.id) })
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PortalSettings({ portal, onPatch }) {
  function update(next) {
    onPatch({ settings: { ...portal.settings, ...next } });
  }

  return (
    <>
      {!isRemote && (
        <p className="setting-copy">
          This browser is keeping the desk. Connect Supabase to save license keys and bot images.
        </p>
      )}
      <IdentityForm portal={portal} onChange={onPatch} />
      <ul className="settings-list">
        <li>
          <div>
            <p className="setting-title">Auto-approve mentors</p>
            <p className="setting-copy">New requests skip the waiting list.</p>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={portal.settings.autoApprove}
            onClick={() => update({ autoApprove: !portal.settings.autoApprove })}
          >
            <i />
            <span className="sr-only">Auto-approve mentors</span>
          </button>
        </li>
      </ul>
    </>
  );
}

function Subscriptions({ portal, onPatch }) {
  const pending = portal.subscriptions.filter((item) => item.status === "pending");
  const approved = portal.subscriptions.filter(
    (item) => item.status === "approved" || item.status === "active"
  );
  const declined = portal.subscriptions.filter((item) => item.status === "declined");

  function setStatus(id, status) {
    onPatch({
      subscriptions: portal.subscriptions.map((item) => (item.id === id ? { ...item, status } : item)),
    });
  }

  return (
    <>
      <p className="setting-copy">
        Client signups wait here. Approve one before that person can log in with their email and the licence key from their mentor.
      </p>
      <p className="portal-label">Waiting</p>
      {pending.length === 0 ? (
        <p className="setting-copy">No signups waiting for approval.</p>
      ) : (
        <ul className="portal-rows">
          {pending.map((item) => (
            <li key={item.id}>
              <div>
                <p className="setting-title">{item.holder}</p>
                <p className="setting-copy">{item.email}</p>
              </div>
              <div className="row-actions">
                <button type="button" className="text-btn" onClick={() => setStatus(item.id, "approved")}>
                  Approve
                </button>
                <button type="button" className="text-btn" onClick={() => setStatus(item.id, "declined")}>
                  Decline
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="portal-label">Approved</p>
      {approved.length === 0 ? (
        <p className="setting-copy">No approved signups.</p>
      ) : (
        <ul className="portal-rows">
          {approved.map((item) => (
            <li key={item.id}>
              <div>
                <p className="setting-title">{item.holder}</p>
                <p className="setting-copy">
                  {item.email}
                  {item.status === "active" ? " · Licensed" : " · Can log in with email and licence key"}
                  {item.plan ? ` · ${planName(item.plan)}` : ""}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {declined.length > 0 && (
        <>
          <p className="portal-label">Declined</p>
          <ul className="portal-rows">
            {declined.map((item) => (
              <li key={item.id}>
                <div>
                  <p className="setting-title">{item.holder}</p>
                  <p className="setting-copy">{item.email}</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Mentors({ portal, onPatch }) {
  const pending = portal.mentors.filter((item) => item.status === "pending");
  const approved = portal.mentors.filter((item) => item.status === "approved");
  const declined = portal.mentors.filter((item) => item.status === "declined");
  const [profileId, setProfileId] = useState("");
  const selected = approved.find((item) => item.id === profileId) ?? null;

  function setStatus(id, status) {
    onPatch({
      mentors: portal.mentors.map((item) => (item.id === id ? { ...item, status } : item)),
    });
  }

  function saveProfile(next) {
    onPatch({
      mentors: portal.mentors.map((item) =>
        item.id === selected.id
          ? {
              ...item,
              displayName: next.displayName,
              name: next.displayName,
              fullName: next.fullName,
              firstName: next.fullName,
              phone: next.phone,
              instagram: next.instagram,
            }
          : item
      ),
    });
  }

  if (selected) {
    return (
      <>
        <button type="button" className="text-btn profile-back" onClick={() => setProfileId("")}>
          Mentors
        </button>
        <MentorProfile mentor={selected} onSave={saveProfile} />
      </>
    );
  }

  return (
    <>
      <p className="setting-copy">
        Mentor signups wait here. Approve one before that person can open the mentor portal.
      </p>
      <p className="portal-label">Approved</p>
      {approved.length === 0 ? (
        <p className="setting-copy">No approved mentors.</p>
      ) : (
        <ul className="portal-rows">
          {approved.map((item) => (
            <li key={item.id}>
              <div>
                <p className="setting-title">{item.displayName || item.name}</p>
                <p className="setting-copy">
                  {[item.email, item.phone, item.instagram].filter(Boolean).join(" · ")}
                </p>
              </div>
              <button type="button" className="text-btn" onClick={() => setProfileId(item.id)}>
                Profile
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="portal-label">Waiting</p>
      {pending.length === 0 ? (
        <p className="setting-copy">No mentor signups waiting for approval.</p>
      ) : (
        <ul className="portal-rows">
          {pending.map((item) => (
            <li key={item.id}>
              <div>
                <p className="setting-title">{item.displayName || item.name}</p>
                <p className="setting-copy">{[item.email, item.phone, item.market].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="row-actions">
                <button type="button" className="text-btn" onClick={() => setStatus(item.id, "approved")}>
                  Approve
                </button>
                <button type="button" className="text-btn" onClick={() => setStatus(item.id, "declined")}>
                  Decline
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {declined.length > 0 && (
        <>
          <p className="portal-label">Declined</p>
          <ul className="portal-rows">
            {declined.map((item) => (
              <li key={item.id}>
                <div>
                  <p className="setting-title">{item.displayName || item.name}</p>
                  <p className="setting-copy">{[item.email, item.phone, item.market].filter(Boolean).join(" · ")}</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function signedInMentor(portal, mentorId) {
  if (mentorId) {
    return portal.mentors.find((item) => item.id === mentorId && item.status === "approved") ?? null;
  }
  const email = portal.identity?.email?.toLowerCase() ?? "";
  if (!email) return null;
  return (
    portal.mentors.find((item) => item.status === "approved" && item.email.toLowerCase() === email) ??
    null
  );
}

function MentorPortal({ portal, mentorId = "", onChange, onLogout }) {
  const mentor = signedInMentor(portal, mentorId);
  const [view, setView] = useState("menu");
  const scroller = useRef(null);
  const profiles = portal.profiles.filter((item) => mentor && item.mentorId === mentor.id);
  const keys = portal.keys.filter((item) => mentor && item.mentorId === mentor.id);
  const scoped = { ...portal, profiles, keys };
  const label = mentor?.displayName || mentor?.name || "Mentor";

  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [view]);

  function patchMine(next) {
    const patch = {};
    if (next.profiles) {
      patch.profiles = [
        ...next.profiles,
        ...portal.profiles.filter((item) => item.mentorId !== mentor?.id),
      ];
    }
    if (next.keys) {
      patch.keys = [...next.keys, ...portal.keys.filter((item) => item.mentorId !== mentor?.id)];
    }
    onChange({ ...portal, ...next, ...patch });
  }

  const title =
    view === "license"
      ? "Generate Key"
      : view === "eas"
        ? "Manage EAs"
        : view === "stats"
          ? "Key Stats"
          : view === "copy"
            ? "Copy Trading"
            : view === "wallet"
              ? "Wallet"
              : view === "profile"
                ? "Profile"
                : "Dashboard";

  return (
    <section className="portal mentor-desk" ref={scroller} aria-labelledby="portal-title">
      {view === "menu" ? (
        <MentorMenu label={label} onOpen={setView} onLogout={onLogout} />
      ) : view === "dashboard" ? (
        <MentorDashboard
          mentor={mentor}
          label={label}
          profiles={profiles}
          keys={keys}
          subscriptions={portal.subscriptions}
          onMenu={() => setView("menu")}
          onSave={(next) => {
            if (!mentor) return;
            onChange({
              ...portal,
              mentors: portal.mentors.map((item) =>
                item.id === mentor.id ? { ...item, telegram: next.telegram, telegramOn: next.telegramOn } : item
              ),
            });
          }}
        />
      ) : view === "license" ? (
        <MentorKeys
          keys={keys}
          profiles={profiles}
          mentorId={mentor?.id ?? ""}
          onPatch={patchMine}
          onMenu={() => setView("menu")}
        />
      ) : view === "stats" ? (
        <KeyStats
          keys={keys}
          subscriptions={portal.subscriptions}
          onMenu={() => setView("menu")}
          onDelete={async (key) => {
            await releaseLicenseKey(key.id);
            onChange({
              ...portal,
              keys: portal.keys.filter((item) => item.id !== key.id),
              subscriptions: portal.subscriptions.map((item) =>
                item.keyId === key.id && item.status !== "declined"
                  ? { ...item, keyId: "", deviceId: "", plan: "", status: "approved" }
                  : item
              ),
            });
          }}
        />
      ) : view === "eas" ? (
        <ManageEas
          profiles={profiles}
          mentorId={mentor?.id ?? ""}
          mentorName={label}
          onPatch={patchMine}
          onMenu={() => setView("menu")}
        />
      ) : (
        <>
          <header className="page-head">
            <div>
              <p className="eyebrow">Mentor</p>
              <h2 id="portal-title">{title}</h2>
            </div>
            <button type="button" className="text-btn" onClick={() => setView("menu")}>
              Menu
            </button>
          </header>
          {view === "copy" && <p className="soon">Coming soon</p>}
          {view === "wallet" && <p className="soon">Coming soon</p>}
          {view === "profile" && mentor && (
            <MentorProfile
              mentor={mentor}
              onSave={(next) => {
                onChange({
                  ...portal,
                  mentors: portal.mentors.map((item) =>
                    item.id === mentor.id
                      ? {
                          ...item,
                          displayName: next.displayName,
                          name: next.displayName,
                          fullName: next.fullName,
                          firstName: next.fullName,
                          phone: next.phone,
                          instagram: next.instagram,
                        }
                      : item
                  ),
                });
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

const EA_SLOTS = 1;

function mediaKind(url) {
  if (!url) return "";
  if (url.startsWith("data:image/") || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url)) return "image";
  if (url.startsWith("data:video/") || /\.(mp4|webm)(\?|$)/i.test(url)) return "video";
  if (/^https?:\/\//.test(url)) return "image";
  return "";
}

function fitPicture(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 480 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      const data = canvas.toDataURL("image/jpeg", 0.82);
      if (!data.startsWith("data:image/") || data.length >= 500000) {
        reject(new Error("That image is too large to keep on this desk."));
        return;
      }
      resolve(data);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That image could not be read."));
    };
    image.src = url;
  });
}

function readClip(file) {
  const cap = isRemote ? 25 * 1024 * 1024 : 1200000;
  return new Promise((resolve, reject) => {
    if (file.size > cap) {
      reject(new Error(isRemote ? "Use a file under 25 MB." : "That file is too large to keep on this desk."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result || "");
      const ok = data.startsWith("data:image/gif") || data.startsWith("data:video/");
      if (!ok || data.length >= 40000000) {
        reject(new Error(isRemote ? "Use a file under 25 MB." : "That file is too large to keep on this desk."));
        return;
      }
      resolve(data);
    };
    reader.onerror = () => reject(new Error("That file could not be read."));
    reader.readAsDataURL(file);
  });
}

function ManageEas({ profiles, mentorId, mentorName, onPatch, onMenu }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [picture, setPicture] = useState("");
  const [media, setMedia] = useState("");
  const [symbol, setSymbol] = useState("");
  const [symbols, setSymbols] = useState([]);
  const [error, setError] = useState("");
  const imageRef = useRef(null);
  const mediaRef = useRef(null);

  function resetForm() {
    setName("");
    setPicture("");
    setMedia("");
    setSymbol("");
    setSymbols([]);
    setError("");
  }

  function closeSheet() {
    setOpen(false);
    resetForm();
  }

  async function onImage(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setError("Use a JPEG, PNG, or WebP image.");
      return;
    }
    try {
      setPicture(await fitPicture(file));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }

  async function onMedia(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.type !== "image/gif" && file.type !== "video/mp4" && file.type !== "video/webm") {
      setError("Use an MP4, WebM, or GIF.");
      return;
    }
    try {
      setMedia(await readClip(file));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }

  function addSymbol() {
    const typed = symbol.trim().toUpperCase();
    if (!typed) return;
    const known = SYMBOLS.find((item) => item.id === typed);
    if (!known) {
      setError("That symbol is not on this desk.");
      return;
    }
    setSymbols((current) => (current.includes(known.id) ? current : [...current, known.id]));
    setSymbol("");
    setError("");
  }

  function save(event) {
    event.preventDefault();
    const eaName = name.trim();
    if (profiles.length >= EA_SLOTS) {
      setError("This account can keep 1 EA.");
      return;
    }
    if (!eaName) {
      setError("Enter an EA name.");
      return;
    }
    if (symbols.length === 0) {
      setError("Add at least one symbol.");
      return;
    }
    onPatch({
      profiles: [
        {
          id: crypto.randomUUID(),
          name: eaName,
          mentorName,
          mentorId,
          symbols,
          picture,
          media,
          at: Date.now(),
        },
        ...profiles,
      ],
    });
    closeSheet();
  }

  return (
    <div className="ea-page">
      <button type="button" className="ea-menu" aria-label="Menu" onClick={onMenu}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M5 7h14M5 12h14M5 17h14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <div className="ea-head">
        <div>
          <h2 id="portal-title">Manage EAs</h2>
          <p>Create and manage your Expert Advisors</p>
        </div>
        <button type="button" className="ea-create" onClick={() => setOpen(true)}>
          <span aria-hidden="true">+</span> Create EA
        </button>
      </div>
      <p className="ea-tier">
        No tier yet — 1 EA · {profiles.length}/{EA_SLOTS} used
      </p>
      {profiles.length === 0 ? (
        <div className="ea-empty">
          <DeskIcon name="bot" />
          <p>No EAs created yet. Click &quot;Create EA&quot; to get started.</p>
        </div>
      ) : (
        <ul className="ea-list">
          {profiles.map((item) => (
            <li key={item.id} className="ea-card">
              {item.picture ? (
                <img src={item.picture} alt="" />
              ) : mediaKind(item.media) === "image" ? (
                <img src={item.media} alt="" />
              ) : mediaKind(item.media) === "video" ? (
                <video src={item.media} muted />
              ) : (
                <span className="ea-fallback" aria-hidden="true">
                  <DeskIcon name="bot" />
                </span>
              )}
              <div>
                <p className="setting-title">{item.name}</p>
                <p className="setting-copy">{item.symbols.join(", ")}</p>
              </div>
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  onPatch({ profiles: profiles.filter((profile) => profile.id !== item.id) })
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <footer className="ea-foot">
        <img src="/ea-hosting-logo.png" alt="" />
        <strong>
          EA Host <span>Hub</span>
        </strong>
        <span className="ea-online">
          <i /> Systems online
        </span>
      </footer>
      {open && (
        <div className="ea-sheet">
          <form className="ea-sheet-card" onSubmit={save}>
            <div className="ea-sheet-head">
              <h3>New Expert Advisor</h3>
              <button type="button" className="ea-close" aria-label="Close" onClick={closeSheet}>
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path
                    d="M7 7l10 10M17 7 7 17"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>
            <label className="ea-field">
              EA Name
              <input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError("");
                }}
                placeholder="e.g. Gold Scalper Pro"
                maxLength={40}
              />
            </label>
            <div className="ea-field">
              <span>EA Image</span>
              <div className="ea-media-row">
                <span className="ea-preview">
                  {picture ? <img src={picture} alt="" /> : <MediaGlyph />}
                </span>
                <button type="button" className="ea-upload" onClick={() => imageRef.current?.click()}>
                  <MediaGlyph /> Upload Image
                </button>
                <input
                  ref={imageRef}
                  className="brand-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={onImage}
                />
              </div>
            </div>
            <div className="ea-field">
              <span>
                EA Video / GIF <em className="ea-unlocked">Unlocked</em>
              </span>
              <span className="ea-preview wide">
                {mediaKind(media) === "image" ? (
                  <img src={media} alt="" />
                ) : mediaKind(media) === "video" ? (
                  <video src={media} muted />
                ) : (
                  "No video"
                )}
              </span>
              <button type="button" className="ea-upload" onClick={() => mediaRef.current?.click()}>
                <MediaGlyph /> Upload Video / GIF
              </button>
              <input
                ref={mediaRef}
                className="brand-file"
                type="file"
                accept="image/gif,video/mp4,video/webm"
                onChange={onMedia}
              />
              <p className="ea-note">Max 25 MB. MP4 / WebM / GIF recommended.</p>
            </div>
            <div className="ea-field">
              <span>Symbols</span>
              <div className="ea-symbol-row">
                <input
                  value={symbol}
                  onChange={(event) => {
                    setSymbol(event.target.value);
                    setError("");
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addSymbol();
                    }
                  }}
                  placeholder="e.g. XAUUSD"
                  aria-label="Symbol"
                />
                <button type="button" className="ea-add" onClick={addSymbol}>
                  Add
                </button>
              </div>
              {symbols.length > 0 && (
                <div className="ea-chips">
                  {symbols.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="ea-chip"
                      onClick={() => setSymbols((current) => current.filter((item) => item !== id))}
                    >
                      {id} ×
                    </button>
                  ))}
                </div>
              )}
            </div>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="ea-save">
              Save EA
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

function MediaGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="9" cy="10" r="1.3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M7 16.2 10.6 13l2.6 2 3.2-3.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MentorMenu({ label, onOpen, onLogout }) {
  return (
    <div className="desk-menu">
      <div className="desk-brand">
        <img src="/ea-hosting-logo.png" alt="" />
        <h2 id="portal-title">
          EA Host <span>Hub</span>
        </h2>
      </div>
      <button type="button" className="desk-user" onClick={() => onOpen("profile")}>
        <span className="desk-avatar" aria-hidden="true">
          <DeskIcon name="user" />
        </span>
        <span>
          <strong>{label}</strong>
          <small>Mentor</small>
        </span>
        <span className="desk-chevron" aria-hidden="true">
          ›
        </span>
      </button>
      <nav className="desk-nav" aria-label="Mentor portal">
        <div className="desk-group">
          <button type="button" onClick={() => onOpen("dashboard")}>
            <span className="desk-ico"><DeskIcon name="grid" /></span>
            Dashboard
          </button>
          <button type="button" onClick={() => onOpen("license")}>
            <span className="desk-ico"><DeskIcon name="key" /></span>
            Generate Key
          </button>
          <button type="button" onClick={() => onOpen("eas")}>
            <span className="desk-ico"><DeskIcon name="bot" /></span>
            Manage EAs
          </button>
        </div>
        <p>Management</p>
        <div className="desk-group">
          <button type="button" onClick={() => onOpen("profile")}>
            <span className="desk-ico"><DeskIcon name="user" /></span>
            Profile
          </button>
          <button type="button" onClick={() => onOpen("stats")}>
            <span className="desk-ico"><DeskIcon name="chart" /></span>
            Key Stats
          </button>
        </div>
        <p>Trading</p>
        <div className="desk-group">
          <button type="button" onClick={() => onOpen("copy")}>
            <span className="desk-ico"><DeskIcon name="swap" /></span>
            Copy Trading <span className="desk-new">New</span>
          </button>
        </div>
        <p>My wallet</p>
        <div className="desk-group">
          <button type="button" onClick={() => onOpen("wallet")}>
            <span className="desk-ico"><DeskIcon name="wallet" /></span>
            Wallet
          </button>
        </div>
        <p>Sales page</p>
      </nav>
      <button type="button" className="desk-logout" onClick={onLogout}>
        <DeskIcon name="logout" /> Log out
      </button>
    </div>
  );
}

function MentorProfile({ mentor, onSave }) {
  const [displayName, setDisplayName] = useState(mentor.displayName || mentor.name || "");
  const [fullName, setFullName] = useState(mentor.fullName || mentor.firstName || "");
  const [phone, setPhone] = useState(mentor.phone || "");
  const [instagram, setInstagram] = useState(mentor.instagram || "");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function save(event) {
    event.preventDefault();
    const shown = displayName.trim();
    const name = fullName.trim();
    if (!shown || !name) {
      setError("Enter your display name and full name.");
      setSaved(false);
      return;
    }
    onSave({ displayName: shown, fullName: name, phone: phone.trim(), instagram: instagram.trim() });
    setError("");
    setSaved(true);
  }

  return (
    <form className="portal-form" onSubmit={save}>
      <label>
        Display name
        <input
          value={displayName}
          onChange={(event) => {
            setDisplayName(event.target.value);
            setSaved(false);
            setError("");
          }}
          placeholder="Display name"
        />
      </label>
      <label>
        Full name
        <input
          value={fullName}
          onChange={(event) => {
            setFullName(event.target.value);
            setSaved(false);
            setError("");
          }}
          placeholder="Full name"
          autoComplete="name"
        />
      </label>
      <label>
        Email
        <input type="email" value={mentor.email} readOnly aria-readonly="true" />
      </label>
      <label>
        Contact number
        <input
          value={phone}
          onChange={(event) => {
            setPhone(event.target.value);
            setSaved(false);
          }}
          placeholder="Contact number"
          inputMode="tel"
          autoComplete="tel"
        />
      </label>
      <label>
        Instagram link
        <input
          value={instagram}
          onChange={(event) => {
            setInstagram(event.target.value);
            setSaved(false);
          }}
          placeholder="Instagram link (optional)"
        />
      </label>
      {error && <p className="form-error">{error}</p>}
      {saved && <p className="setting-copy">Profile saved.</p>}
      <button type="submit" className="connect-btn">
        Save profile
      </button>
    </form>
  );
}

function mentorNumber(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return String(1000 + (hash % 9000));
}

function usedKeyIds(keys, subscriptions) {
  const mine = new Set(keys.map((item) => item.id));
  return new Set(
    (subscriptions ?? [])
      .filter((item) => item.status === "active" && mine.has(item.keyId))
      .map((item) => item.keyId)
  );
}

const TERM_MS = {
  "1d": 86400000,
  "7d": 7 * 86400000,
  "30d": 30 * 86400000,
  "6m": 183 * 86400000,
  "1y": 365 * 86400000,
};

function isExpired(key, now = Date.now()) {
  const span = TERM_MS[key.term];
  if (!span || !key.at) return false;
  return key.at + span < now;
}

function planLabel(id) {
  return KEY_TERMS.find((item) => item.id === id)?.label ?? termLabel(id);
}

function keyStanding(key, used) {
  if (key.status === "revoked") return "Revoked";
  if (isExpired(key)) return "Expired";
  if (used.has(key.id)) return "Used";
  return "Unused";
}

function stamp(at) {
  const date = new Date(at);
  const day = date.toLocaleDateString("en-GB");
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return `${day}, ${time}`;
}

function chartPoints(keys, subscriptions) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const usedAt = new Map();
  for (const key of keys) {
    const sub = (subscriptions ?? []).find((item) => item.keyId === key.id && item.status === "active");
    if (sub) usedAt.set(key.id, Math.max(sub.at || 0, key.at || 0));
  }
  const points = [];
  for (let i = 28; i >= 0; i -= 1) {
    const start = today.getTime() - i * 86400000;
    const end = start + 86400000;
    points.push({
      start,
      total: keys.filter((item) => (item.at || 0) < end).length,
      active: keys.filter((item) => {
        const when = usedAt.get(item.id) || 0;
        return when > 0 && when < end;
      }).length,
    });
  }
  return points;
}

function MentorDashboard({ mentor, label, profiles, keys, subscriptions = [], onMenu, onSave }) {
  const active = usedKeyIds(keys, subscriptions).size;
  const today = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const [link, setLink] = useState(mentor?.telegram || "");
  const [send, setSend] = useState(Boolean(mentor?.telegramOn));
  const [help, setHelp] = useState(false);
  const [note, setNote] = useState("");

  function save(event) {
    event.preventDefault();
    const telegram = link.trim();
    if (telegram && !/^https:\/\/(t\.me|telegram\.me)\/[^\s]+$/i.test(telegram)) {
      setNote("Enter a Telegram link, such as https://t.me/yourchannel.");
      return;
    }
    onSave({ telegram, telegramOn: Boolean(telegram) && send });
    setNote(send && telegram ? "Saved on this desk. Messages are not sent." : "Saved on this desk.");
  }

  return (
    <div className="dash">
      <h2 id="portal-title" className="sr-only">
        Dashboard
      </h2>
      <button type="button" className="ea-menu" aria-label="Menu" onClick={onMenu}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M5 7h14M5 12h14M5 17h14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <p className="dash-status">
        <i /> All systems running smoothly
      </p>
      <p className="dash-date">
        <DashIcon name="calendar" /> Today — {today}
      </p>
      <form className="dash-card" onSubmit={save}>
        <div className="dash-card-top">
          <span className="dash-mark" aria-hidden="true">
            <DashIcon name="send" />
          </span>
          <p>Send signals to Telegram</p>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={send}
            aria-describedby="telegram-note"
            onClick={() => {
              setSend((current) => !current);
              setNote("");
            }}
          >
            <i />
            <span className="sr-only">Send signals to Telegram</span>
          </button>
          <button
            type="button"
            className="dash-help"
            aria-expanded={help}
            aria-label="About Telegram"
            onClick={() => setHelp((current) => !current)}
          >
            ?
          </button>
        </div>
        <div className="dash-link-row">
          <input
            value={link}
            onChange={(event) => {
              setLink(event.target.value);
              setNote("");
            }}
            placeholder="https://t.me/yourchannel"
            inputMode="url"
            autoComplete="off"
            aria-label="Telegram link"
          />
          <button type="submit" className="dash-save">
            Save
          </button>
        </div>
        <p id="telegram-note" className="sr-only">
          This desk does not send Telegram messages.
        </p>
        {help && <p className="dash-note">This desk stores the link. It does not send Telegram messages.</p>}
        {note && (
          <p className="dash-note" role="status">
            {note}
          </p>
        )}
      </form>
      <section className="dash-welcome">
        <span className="dash-shield" aria-hidden="true">
          <DashIcon name="shield" />
        </span>
        <div>
          <h3>
            Welcome back,
            <br />
            {label}!
          </h3>
          <p>
            You have <strong>{active} active subscriptions</strong> running on your account.
          </p>
          {mentor && (
            <span className="dash-id">
              <DashIcon name="user" /> Mentor ID: {mentorNumber(mentor.id)}
            </span>
          )}
        </div>
      </section>
      <div className="dash-stats">
        <article className="dash-stat is-blue">
          <p>Total licences</p>
          <strong>{keys.length}</strong>
          <small>All time EA users</small>
          <span>
            <DashIcon name="key" />
          </span>
        </article>
        <article className="dash-stat is-green">
          <p>Active subscriptions</p>
          <strong>{active}</strong>
          <small>App users subscribed via your Mentor ID</small>
          <span>
            <DashIcon name="check" />
          </span>
        </article>
        <article className="dash-stat is-orange">
          <p>Total EAs</p>
          <strong>{profiles.length}</strong>
          <small>EAs you are licencing</small>
          <span>
            <DashIcon name="bot" />
          </span>
        </article>
        <article className="dash-stat is-red">
          <p>Maximum licences</p>
          <strong>∞</strong>
          <small>No licence cap on this desk</small>
          <span>
            <DashIcon name="infinity" />
          </span>
        </article>
      </div>
    </div>
  );
}

function DashIcon({ name }) {
  const props = {
    viewBox: "0 0 24 24",
    width: "18",
    height: "18",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": "true",
  };
  if (name === "calendar") {
    return (
      <svg {...props}>
        <rect x="4" y="5" width="16" height="15" rx="2" />
        <path d="M8 3.5v3M16 3.5v3M4 10h16" />
      </svg>
    );
  }
  if (name === "send") {
    return (
      <svg {...props}>
        <path d="M4 12 20 4l-6 16-2.5-6.5L4 12z" />
      </svg>
    );
  }
  if (name === "shield") {
    return (
      <svg {...props} width="26" height="26">
        <path d="M12 3.5 19 6.5v5.2c0 4.2-2.8 7.2-7 8.8-4.2-1.6-7-4.6-7-8.8V6.5L12 3.5z" />
        <path d="m8.8 12 2.2 2.2 4.2-4.4" />
      </svg>
    );
  }
  if (name === "user") {
    return (
      <svg {...props} width="14" height="14">
        <circle cx="12" cy="8" r="2.2" />
        <path d="M8 16.2c.6-1.8 2-2.7 4-2.7s3.4.9 4 2.7" />
      </svg>
    );
  }
  if (name === "key") {
    return (
      <svg {...props} width="20" height="20">
        <circle cx="8" cy="15" r="3" />
        <path d="M10.6 15H20M16.2 15v2.4M19 15v2" />
      </svg>
    );
  }
  if (name === "check") {
    return (
      <svg {...props} width="20" height="20">
        <circle cx="12" cy="12" r="8" />
        <path d="m8.5 12.2 2.3 2.3 4.7-5" />
      </svg>
    );
  }
  if (name === "bot") {
    return (
      <svg {...props} width="20" height="20">
        <rect x="6" y="8" width="12" height="10" rx="3" />
        <path d="M12 8V5M9 13h.01M15 13h.01" />
      </svg>
    );
  }
  if (name === "clock") {
    return (
      <svg {...props} width="18" height="18">
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4.5l3 2" />
      </svg>
    );
  }
  if (name === "trend") {
    return (
      <svg {...props} width="18" height="18">
        <path d="M4 16l5-5 3 3 8-8" />
        <path d="M14 6h6v6" />
      </svg>
    );
  }
  return (
    <svg {...props} width="20" height="20">
      <path d="M8.2 16.2c-2.3 0-4.2-1.9-4.2-4.2s1.9-4.2 4.2-4.2c2.7 0 3.5 4.2 3.8 4.2s1.1-4.2 3.8-4.2c2.3 0 4.2 1.9 4.2 4.2s-1.9 4.2-4.2 4.2c-2.7 0-3.5-4.2-3.8-4.2s-1.1 4.2-3.8 4.2z" />
    </svg>
  );
}

function KeyChart({ points }) {
  const peak = Math.max(4, ...points.map((point) => point.total), ...points.map((point) => point.active));
  const width = 320;
  const height = 168;
  const left = 28;
  const top = 8;
  const innerW = width - left - 8;
  const innerH = height - top - 28;
  const xAt = (index) => left + (index / (points.length - 1)) * innerW;
  const yAt = (value) => top + (1 - value / peak) * innerH;
  const line = (name) =>
    points
      .map((point, index) => `${index === 0 ? "M" : "L"}${xAt(index).toFixed(1)} ${yAt(point[name]).toFixed(1)}`)
      .join(" ");
  const labels = [0, 1, 2, 3, 4].map((step) => Math.round((peak * step) / 4));
  return (
    <svg className="stat-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Total keys and active subscriptions for the last 28 days">
      {labels.map((value) => (
        <g key={value}>
          <line x1={left} x2={width - 8} y1={yAt(value)} y2={yAt(value)} stroke="rgba(255,255,255,0.08)" />
          <text x="0" y={yAt(value) + 3} fill="#8b919a" fontSize="10">
            {value}
          </text>
        </g>
      ))}
      <path d={line("active")} fill="none" stroke="#2f6dff" strokeWidth="2" />
      <path d={line("total")} fill="none" stroke="#3ec6ff" strokeWidth="2" />
      {points.map((point, index) => (
        <g key={point.start}>
          <circle cx={xAt(index)} cy={yAt(point.active)} r="2" fill="#2f6dff" />
          <circle cx={xAt(index)} cy={yAt(point.total)} r={index === points.length - 1 ? 3.2 : 2} fill="#3ec6ff" />
          {index % 4 === 0 && (
            <text x={xAt(index)} y={height - 6} textAnchor="middle" fill="#8b919a" fontSize="9">
              {new Date(point.start).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

function KeyStats({ keys, subscriptions, onMenu, onDelete }) {
  const used = usedKeyIds(keys, subscriptions);
  const expired = keys.filter((item) => isExpired(item)).length;
  const rate = keys.length === 0 ? 0 : Math.round((used.size / keys.length) * 100);
  const points = chartPoints(keys, subscriptions);
  const recent = [...keys].sort((a, b) => b.at - a.at);
  const [open, setOpen] = useState(true);
  const [pendingId, setPendingId] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  async function confirmDelete(key) {
    setBusy(true);
    setDeleteError("");
    try {
      await onDelete(key);
      setPendingId("");
    } catch {
      setDeleteError("The key was not deleted. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stat-page">
      <h2 id="portal-title" className="sr-only">
        Key Stats
      </h2>
      <button type="button" className="ea-menu" aria-label="Menu" onClick={onMenu}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M5 7h14M5 12h14M5 17h14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <section className="stat-chart">
        <p className="stat-legend">
          <span>
            <i className="is-total" /> Total Keys
          </span>
          <span>
            <i className="is-active" /> Active Subscriptions
          </span>
        </p>
        <KeyChart points={points} />
      </section>
      <div className="stat-grid">
        <article className="stat-tile is-license">
          <p>Total license keys</p>
          <strong>{keys.length}</strong>
          <small>Generated via your Mentor ID</small>
          <span className="icon">
            <DashIcon name="key" />
          </span>
        </article>
        <article className="stat-tile is-subs">
          <p>Active subscriptions</p>
          <strong>{used.size}</strong>
          <small>App users subscribed via your Mentor ID</small>
          <span className="icon">
            <DashIcon name="check" />
          </span>
        </article>
        <article className="stat-tile is-dark">
          <p>Expired</p>
          <strong>{expired}</strong>
          <small>Past plan duration</small>
          <span className="icon">
            <DashIcon name="clock" />
          </span>
        </article>
        <article className="stat-tile is-dark">
          <p>Activation rate</p>
          <strong>{rate}%</strong>
          <small>
            {used.size} of {keys.length} used
          </small>
          <span className="icon">
            <DashIcon name="trend" />
          </span>
        </article>
      </div>
      <section className="stat-panel">
        <header>
          <h3>Recent Activity</h3>
          <span className="stat-quiet">
            {recent.length} {recent.length === 1 ? "event" : "events"}
          </span>
        </header>
        {recent.length === 0 ? (
          <p className="stat-quiet">No keys yet.</p>
        ) : (
          recent.map((item) => (
            <article key={item.id} className="stat-event">
              <span className="stat-event-icon" aria-hidden="true">
                <DashIcon name="key" />
              </span>
              <div>
                <p>
                  <strong>Key generated</strong> · {planLabel(item.term)}
                </p>
                <small>
                  {item.name || "Client"} · {item.eaName || "EA"}
                </small>
                <time dateTime={new Date(item.at).toISOString()}>{stamp(item.at)}</time>
              </div>
            </article>
          ))
        )}
      </section>
      <section className="stat-panel">
        <button type="button" className="stat-fold" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
          <h3>All My Keys</h3>
          <span className="stat-quiet">
            {keys.length} {keys.length === 1 ? "key" : "keys"} total
            <i className={open ? "is-open" : ""} aria-hidden="true" />
          </span>
        </button>
        {open &&
          (keys.length === 0 ? (
            <p className="stat-quiet">No keys yet.</p>
          ) : (
            <div className="stat-table-wrap">
              <table className="stat-table">
                <thead>
                  <tr>
                    <th>Key</th>
                    <th>Client</th>
                    <th>EA</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((item) => (
                    <tr key={item.id}>
                      <td className="stat-code">{item.code}</td>
                      <td>{item.name}</td>
                      <td>{item.eaName}</td>
                      <td>{planLabel(item.term)}</td>
                      <td>{keyStanding(item, used)}</td>
                      <td>
                        {pendingId === item.id ? (
                          <div className="stat-delete">
                            <p>Delete this key? This email can use a new key.</p>
                            <button type="button" disabled={busy} onClick={() => confirmDelete(item)}>
                              {busy ? "Deleting" : "Delete"}
                            </button>
                            <button type="button" disabled={busy} onClick={() => setPendingId("")}>
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => {
                              setPendingId(item.id);
                              setDeleteError("");
                            }}
                          >
                            Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {deleteError && <p className="form-error">{deleteError}</p>}
            </div>
          ))}
      </section>
      <footer className="ea-foot">
        <img src="/ea-hosting-logo.png" alt="" />
        <strong>
          EA Host <span>Hub</span>
        </strong>
        <span className="ea-online">
          <i /> Systems online
        </span>
      </footer>
    </div>
  );
}

function DeskIcon({ name }) {
  const props = {
    viewBox: "0 0 24 24",
    width: "20",
    height: "20",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": "true",
  };
  if (name === "grid") {
    return (
      <svg {...props}>
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.4" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.4" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.4" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.4" />
      </svg>
    );
  }
  if (name === "key") {
    return (
      <svg {...props}>
        <circle cx="8" cy="15" r="3" />
        <path d="M10.8 15H20M16.5 15v2.6M19.2 15v2" />
      </svg>
    );
  }
  if (name === "bot") {
    return (
      <svg {...props}>
        <rect x="6" y="8" width="12" height="10" rx="3" />
        <path d="M12 8V5M9 13h.01M15 13h.01" />
      </svg>
    );
  }
  if (name === "chart") {
    return (
      <svg {...props}>
        <path d="M4 19h16M7 16V9M12 16V5M17 16v-4" />
      </svg>
    );
  }
  if (name === "swap") {
    return (
      <svg {...props}>
        <path d="M7 7h11l-3-3M17 17H6l3 3" />
      </svg>
    );
  }
  if (name === "wallet") {
    return (
      <svg {...props}>
        <rect x="3.5" y="6.5" width="17" height="12" rx="2" />
        <path d="M16 12.5h4v3h-4a1.5 1.5 0 0 1 0-3z" />
      </svg>
    );
  }
  if (name === "logout") {
    return (
      <svg {...props}>
        <path d="M10 7V5h9v14h-9v-2M5 12h9M11 9l3 3-3 3" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <circle cx="12" cy="9" r="3" />
      <path d="M6.5 18.5c1.2-2.4 3.1-3.5 5.5-3.5s4.3 1.1 5.5 3.5" />
    </svg>
  );
}

