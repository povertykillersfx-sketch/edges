import { useState } from "react";
import { PAYSTACK_UNLOCK_URL, readPendingSignup, redirectToPayment } from "./payment.js";
import { installClientApp, installOnArrivalPending, isAndroid, isIos } from "./pwa.js";
import "./landing.css";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Step({ n, title, children }) {
  return (
    <article>
      <span>{n}</span>
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
    </article>
  );
}

export function ClientHome({ onSignIn, onCreate }) {
  const pending = readPendingSignup();
  const [installNote, setInstallNote] = useState(() =>
    installOnArrivalPending() ? "Tap Download to install the client app on this phone." : ""
  );
  const [name, setName] = useState(pending?.name || "");
  const [email, setEmail] = useState(pending?.email || "");
  const [signup, setSignup] = useState(pending);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function download() {
    if (isIos()) {
      document.getElementById("ios")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    const result = await installClientApp();
    if (result === "accepted") {
      setInstallNote("");
      return;
    }
    if (result === "unavailable") {
      setInstallNote(
        isAndroid()
          ? "The install prompt is not ready yet. Open the Chrome menu and choose Install app."
          : "Open this page in Chrome on your Android phone and tap Download."
      );
    }
  }

  async function startSignup(event) {
    event.preventDefault();
    const holder = name.trim();
    const address = email.trim();
    if (!holder || !EMAIL.test(address)) {
      setError("Enter your name and a valid email address.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const created = await onCreate({ name: holder, firstName: holder, lastName: "", email: address });
      if (created?.taken) {
        setError("This email is already used.");
        return;
      }
      if (!created?.id) {
        setError("The signup did not reach the desk. Check the connection and try again.");
        return;
      }
      setSignup({
        id: created.id,
        name: created.holder || holder,
        email: created.email || address,
      });
      redirectToPayment();
    } catch {
      setError("The desk did not respond. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="landing client-home">
      <header className="landing-bar">
        <div className="landing-col landing-bar-inner">
          <a className="landing-brand" href="#top">
            <img className="landing-mark" src="/ea-hosting-logo.png" alt="" />
            <span>
              <strong>
                EA Host <em>Hub</em>
              </strong>
              <small>Client app</small>
            </span>
          </a>
        </div>
      </header>
      <main id="top">
        <section className="landing-hero">
          <div className="landing-col">
            <img className="client-home-logo" src="/icons/icon-192.png" alt="" />
            <h1>
              Install EA Host Hub <span>on your phone.</span>
            </h1>
            <p className="landing-lead">
              Follow the Android or iPhone steps, then sign up with your name and email, pay the R400 once-off unlock, and wait for a super admin to approve you.
            </p>
            <div className="landing-cta">
              <button type="button" className="landing-gradient" onClick={download}>
                Download
              </button>
              {installNote && <p className="landing-install-note">{installNote}</p>}
              <div className="client-home-jumps">
                <a href="#android">Android steps</a>
                <a href="#ios">iPhone steps</a>
                <a href="#signup">Sign up</a>
              </div>
              <button type="button" className="landing-outline" onClick={onSignIn}>
                Log in
              </button>
            </div>
          </div>
        </section>

        <section id="android" className="landing-section">
          <div className="landing-col">
            <p className="landing-pill">
              <i /> Android
            </p>
            <h2>Download on Android</h2>
            <p className="landing-lead">Use Chrome. The install prompt is the free app download, with no Play Store.</p>
            <div className="client-home-steps">
              <Step n="1" title="Open Chrome">
                Go to app.eahosthub.co.za in Chrome on your Android phone.
              </Step>
              <Step n="2" title="Tap Download">
                Use the Download button on this page.
              </Step>
              <Step n="3" title="Tap Install">
                Chrome shows the install prompt. Tap Install.
              </Step>
              <Step n="4" title="Use the Chrome menu if needed">
                If the prompt is not there, tap the three-dot menu and choose Install app.
              </Step>
              <Step n="5" title="Open the home-screen icon">
                Open EA Host Hub from your home screen. After you sign in once, the app opens your desk.
              </Step>
            </div>
            <div className="landing-cta">
              <button type="button" className="landing-gradient" onClick={download}>
                Download
              </button>
            </div>
          </div>
        </section>

        <section id="ios" className="landing-section">
          <div className="landing-col">
            <p className="landing-pill">
              <i /> iPhone and iPad
            </p>
            <h2>Add the app on iPhone</h2>
            <p className="landing-lead">Use Safari. iPhone installs the app from the share menu, not the App Store.</p>
            <div className="client-home-steps">
              <Step n="1" title="Open Safari">
                Go to app.eahosthub.co.za in Safari.
              </Step>
              <Step n="2" title="Tap Share">
                Tap the Share icon at the bottom of Safari.
              </Step>
              <Step n="3" title="Add to Home Screen">
                Scroll down and tap Add to Home Screen.
              </Step>
              <Step n="4" title="Confirm">
                Tap Add. The EA Host Hub icon appears on your home screen.
              </Step>
              <Step n="5" title="Open the icon">
                Open the app from your home screen. After you sign in once, it opens your desk.
              </Step>
            </div>
          </div>
        </section>

        <section id="signup" className="landing-section">
          <div className="landing-col">
            <p className="landing-pill">
              <i /> Sign up
            </p>
            <h2>Sign up and pay</h2>
            <p className="landing-lead">
              Enter your name and email. After signup you pay the R400 once-off unlock. A super admin must approve you before you can log in with that email and the licence key from your mentor.
            </p>
            {!signup ? (
              <form className="client-home-form" onSubmit={startSignup}>
                <label>
                  Name
                  <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name" autoComplete="name" />
                </label>
                <label>
                  Email
                  <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email address" autoComplete="email" />
                </label>
                {error && <p className="landing-error">{error}</p>}
                <button type="submit" className="landing-gradient" disabled={busy}>
                  {busy ? "Sending" : "Continue to payment"}
                </button>
              </form>
            ) : (
              <div className="client-home-form">
                <div className="client-home-pay">
                  <p>App unlock</p>
                  <strong>R400 once-off</strong>
                  <span>Pay this fee, then wait for a super admin to approve {signup.email}.</span>
                </div>
                <p className="client-home-pay-note">
                  After approval, log in with {signup.email} and the licence key your mentor gave you. Unapproved signups cannot log in.
                </p>
                {error && <p className="landing-error">{error}</p>}
                <a className="landing-gradient" href={PAYSTACK_UNLOCK_URL}>
                  Pay the unlock
                </a>
                <button type="button" className="landing-outline" onClick={onSignIn}>
                  Log in
                </button>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
