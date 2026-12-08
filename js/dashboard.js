import { api } from "./api.js";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function emptyState(title, message, href, linkLabel) {
  const wrapper = element("div", "empty-state");
  wrapper.append(element("h3", "", title), element("p", "muted", message));
  if (href && linkLabel) {
    const link = element("a", "button button--small", linkLabel);
    link.href = href;
    wrapper.append(link);
  }
  return wrapper;
}

function formatAmount(amount) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(Number(amount) || 0);
}

function greetingName(displayName) {
  const name = String(displayName || "").trim();
  const firstName = (name.includes("@") ? name.split("@", 1)[0].split(/[._+-]/, 1)[0] : name.split(/\s+/, 1)[0]) || "there";
  return firstName.charAt(0).toLocaleUpperCase() + firstName.slice(1);
}

async function setSharing(id, visibility, feedback) {
  try {
    await api(`/api/journeys/${encodeURIComponent(id)}`, { method: "PATCH", body: { visibility } });
    await loadDashboard(feedback);
  } catch (error) {
    feedback.textContent = error.message;
  }
}

function journeyRow(journey, feedback) {
  const row = element("div", "list-row journey-row");
  const copy = element("div", "journey-row-copy");
  const title = element("strong", "", journey.title);
  const kind = element("span", "row-subcopy", journey.kind || "Personal journey");
  copy.append(title, kind);
  if (journey.productTitle) copy.append(element("span", "row-subcopy journey-product-label", `Linked item: ${journey.productTitle}`));

  const actions = element("div", "journey-actions");
  const open = element("a", "text-link", "Open");
  open.href = `journey.html?id=${encodeURIComponent(journey.id)}`;
  actions.append(open);

  if (journey.visibility === "unlisted" && journey.shareUrl) {
    const share = element("div", "journey-share");
    const input = document.createElement("input");
    input.value = new URL(journey.shareUrl, window.location.origin).href;
    input.readOnly = true;
    input.setAttribute("aria-label", `Private link for ${journey.title}`);
    const copyButton = element("button", "button button--small button--outline", "Copy link");
    copyButton.type = "button";
    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(input.value);
        copyButton.textContent = "Copied";
      } catch {
        input.focus();
        input.select();
        document.execCommand("copy");
        copyButton.textContent = "Copied";
      }
    });
    share.append(input, copyButton);
    actions.append(share);
    const privateButton = element("button", "text-link", "Make private");
    privateButton.type = "button";
    privateButton.addEventListener("click", () => { void setSharing(journey.id, "private", feedback); });
    actions.append(privateButton);
  } else {
    const shareButton = element("button", "text-link", "Enable link sharing");
    shareButton.type = "button";
    shareButton.addEventListener("click", () => { void setSharing(journey.id, "unlisted", feedback); });
    actions.append(shareButton);
  }

  const deleteButton = element("button", "text-link journey-delete", "Delete");
  deleteButton.type = "button";
  deleteButton.disabled = Number(journey.contributionCount) > 0;
  if (deleteButton.disabled) {
    deleteButton.title = "Journeys with recorded pledges can't be deleted.";
    deleteButton.setAttribute("aria-label", `Delete unavailable for ${journey.title}; pledges have been recorded`);
  } else {
    deleteButton.addEventListener("click", async () => {
      if (!window.confirm(`Delete “${journey.title}”? This can't be undone.`)) return;
      deleteButton.disabled = true;
      try {
        await api(`/api/journeys/${encodeURIComponent(journey.id)}`, { method: "DELETE" });
        await loadDashboard(feedback);
      } catch (error) {
        feedback.textContent = error.message;
        deleteButton.disabled = false;
      }
    });
  }
  actions.append(deleteButton);
  if (deleteButton.disabled) actions.append(element("span", "row-subcopy journey-delete-note", "Pledges recorded"));
  row.append(copy, actions);
  return row;
}

function contributionRow(contribution) {
  const row = element("div", "list-row");
  const text = element("div");
  const title = element("strong", "", contribution.journeyTitle || "A shared journey");
  const amount = element("div", "row-subcopy", `Your pledge: €${formatAmount(contribution.amount)}`);
  text.append(title, amount);
  row.append(text, element("span", "pill pill--gold", "Pledge"));
  return row;
}

async function loadDashboard(feedback) {
  const own = document.querySelector("[data-own-journeys]");
  const part = document.querySelector("[data-contributions]");
  feedback.textContent = "";
  try {
    const [journeyData, contributionData, profile] = await Promise.all([
      api("/api/journeys"),
      api("/api/contributions"),
      api("/api/me"),
    ]);
    const journeys = journeyData.journeys || [];
    const contributions = contributionData.contributions || [];
    document.querySelector("[data-own-count]").textContent = String(journeys.length);
    document.querySelector("[data-contribution-count]").textContent = String(contributions.length);
    document.querySelectorAll("[data-user-name]").forEach((node) => { node.textContent = greetingName(profile.displayName); });

    own.replaceChildren();
    if (journeys.length) journeys.forEach((journey) => own.append(journeyRow(journey, feedback)));
    else own.append(emptyState("Your next journey starts here.", "Think about something you'd love to experience, learn or make happen.", "create-journey.html", "Create a journey"));

    part.replaceChildren();
    if (contributions.length) contributions.forEach((contribution) => part.append(contributionRow(contribution)));
    else part.append(emptyState("Journeys you'll be part of.", "Open a journey someone has shared with you to record a pledge amount or message. Pledges are recorded only; no payment is taken.", "how-it-works.html", "How pledges work"));
  } catch (error) {
    feedback.textContent = `We couldn't load your WOVEN space. ${error.message}`;
  }
}

export function initializeDashboard() {
  const dashboard = document.querySelector("[data-dashboard]");
  if (!dashboard) return;
  const feedback = element("p", "journey-feedback");
  feedback.setAttribute("role", "status");
  feedback.setAttribute("aria-live", "polite");
  dashboard.querySelector(".dashboard-welcome").after(feedback);
  void loadDashboard(feedback);
}
