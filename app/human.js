/* The optional "are you human" check (Cloudflare Turnstile), shared by the feedback form and the comments plugin.
   Keys come from .env (TURNSTILE_SITEKEY and TURNSTILE_SECRET). With no secret set the check is off. The secret never leaves this file. */
const siteKey = () => process.env.TURNSTILE_SITEKEY || "", secret = () => process.env.TURNSTILE_SECRET || "";
exports.sitekey = siteKey;
exports.required = () => !!secret();
exports.verify = async (token, remoteip) => {                         // true when the check is off or passed; false on any failure (including no answer within 5 seconds)
  if (!secret()) return true;
  try {
    const body = { secret: secret(), response: String(token || "").slice(0, 2048) }; if (remoteip) body.remoteip = String(remoteip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), signal: AbortSignal.timeout(5000) });
    return !!(await r.json()).success;
  } catch { return false; }
};
