import { t } from "./i18n.js";
export async function api(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  const options = { method, headers, credentials: "same-origin" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  const response = await fetch(path, options);
  let payload = {};
  try { payload = await response.json(); } catch { /* use the status fallback below */ }
  if (!response.ok) {
    const error = new Error(t(payload.error || `The request failed (${response.status}).`));
    error.status = response.status;
    throw error;
  }
  return payload;
}
