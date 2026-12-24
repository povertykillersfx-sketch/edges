export const PAYSTACK_UNLOCK_URL = "https://paystack.shop/pay/eahosthub";

const PENDING_KEY = "eahub.pending-signup";

export function redirectToPayment() {
  window.location.assign(PAYSTACK_UNLOCK_URL);
}

export function rememberPendingSignup(signup) {
  try {
    sessionStorage.setItem(
      PENDING_KEY,
      JSON.stringify({
        id: String(signup?.id || ""),
        name: String(signup?.holder || signup?.firstName || signup?.name || ""),
        email: String(signup?.email || "").trim(),
      })
    );
  } catch {
    // Private mode can block storage. The desk still keeps the pending signup.
  }
}

export function readPendingSignup() {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    const data = raw ? JSON.parse(raw) : null;
    const email = String(data?.email || "").trim();
    if (!email) return null;
    return {
      id: String(data?.id || ""),
      name: String(data?.name || ""),
      email,
    };
  } catch {
    return null;
  }
}

export function clearPendingSignup() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Ignore a blocked store.
  }
}
