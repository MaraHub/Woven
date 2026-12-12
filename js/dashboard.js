import { formatLocale, getLocale, t } from "./i18n.js";
import { api } from "./api.js";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function notify(feedback, message) {
  feedback.textContent = message;
  const panel = feedback.closest("[data-dashboard-feedback]");
  if (panel) panel.hidden = false;
}

function emptyState(title, message, href, linkLabel) {
  const wrapper = element("div", "empty-state");
  wrapper.append(element("h3", "", title), element("p", "muted", message));
  if (href && linkLabel) {
    const link = element("a", "button button--small button--outline", linkLabel);
    link.href = href;
    wrapper.append(link);
  }
  return wrapper;
}

function formatAmount(value, currency = "EUR") {
  return new Intl.NumberFormat(formatLocale(), { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function greetingName(displayName) {
  const name = String(displayName || "").trim();
  const firstName = (name.includes("@") ? name.split("@", 1)[0].split(/[._+-]/, 1)[0] : name.split(/\s+/, 1)[0]) || "there";
  return firstName.charAt(0).toLocaleUpperCase() + firstName.slice(1);
}

function giftPlaceholder(label = t("A gift in the making")) {
  const placeholder = element("div", "gift-placeholder");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 80 80");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const shapes = [
    ["rect", { x: "13", y: "32", width: "54", height: "38", rx: "3" }],
    ["path", { d: "M10 25h60v12H10zM37 25h8v45h-8z" }],
    ["path", { d: "M40 25c-17 0-22-15-12-15 7 0 12 15 12 15Zm0 0c17 0 22-15 12-15-7 0-12 15-12 15Z" }],
  ];
  shapes.forEach(([tag, attributes]) => {
    const shape = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.entries(attributes).forEach(([key, value]) => shape.setAttribute(key, value));
    shape.setAttribute("stroke", "currentColor");
    shape.setAttribute("stroke-width", "2.5");
    shape.setAttribute("stroke-linejoin", "round");
    svg.append(shape);
  });
  placeholder.append(svg, element("span", "", label));
  return placeholder;
}

function journeyUrl(journey) {
  return new URL(journey.shareUrl || ("journey.html?id=" + encodeURIComponent(journey.id)), window.location.href).href;
}

async function shareJourney(journey, button, feedback) {
  try {
    let url = journeyUrl(journey);
    if (journey.visibility !== "unlisted") {
      const updated = await api("/api/journeys/" + encodeURIComponent(journey.id), {
        method: "PATCH",
        body: { visibility: "unlisted" },
      });
      url = new URL(updated.shareUrl, window.location.href).href;
      journey.visibility = "unlisted";
      journey.shareUrl = updated.shareUrl;
    }
    if (navigator.share) {
      await navigator.share({ title: journey.title, text: t(getLocale() === "el" ? "Έλα να κάνουμε αυτό το δώρο πραγματικότητα." : "Join me in making this gift happen."), url });
      feedback.textContent = t("Your gift idea is ready to share.");
    } else {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        const temporary = element("textarea", "share-copy-buffer");
        temporary.value = url;
        temporary.setAttribute("readonly", "");
        temporary.style.position = "fixed";
        temporary.style.opacity = "0";
        document.body.append(temporary);
        temporary.select();
        document.execCommand("copy");
        temporary.remove();
      }
      button.textContent = t("Link copied");
      feedback.textContent = t("Gift link copied to your clipboard.");
      window.setTimeout(() => { button.textContent = t("Share"); }, 2200);
    }
  } catch (error) {
    if (error.name !== "AbortError") notify(feedback, t(error.message || "We couldn't share this gift idea."));
  }
}

async function setSharing(id, visibility, feedback) {
  try {
    await api("/api/journeys/" + encodeURIComponent(id), { method: "PATCH", body: { visibility } });
    await loadDashboard(feedback);
  } catch (error) {
    notify(feedback, t(error.message));
  }
}

async function deleteJourney(journey, button, feedback) {
  if (!window.confirm(t("Delete gift idea “") + journey.title + t("”? This can't be undone."))) return;
  button.disabled = true;
  try {
    await api("/api/journeys/" + encodeURIComponent(journey.id), { method: "DELETE" });
    await loadDashboard(feedback);
  } catch (error) {
    notify(feedback, t(error.message));
    button.disabled = false;
  }
}

function journeyCard(journey, feedback) {
  const card = element("article", "dashboard-journey-card");
  const media = element("div", "dashboard-card-media");
  if (journey.productImage) {
    media.classList.add("dashboard-card-media--product");
    const image = document.createElement("img");
    image.src = journey.productImage;
    image.alt = journey.productTitle || journey.title || t("Gift item");
    image.loading = "lazy";
    image.onerror = () => { image.remove(); media.classList.remove("dashboard-card-media--product"); media.append(giftPlaceholder()); };
    media.append(image);
  } else {
    media.append(giftPlaceholder());
  }
  if (journey.productPrice != null) {
    media.append(element("span", "dashboard-product-price", formatAmount(journey.productPrice, journey.productCurrency || "EUR")));
  }
  card.append(media);

  const content = element("div", "dashboard-card-content");
  content.append(element("p", "eyebrow dashboard-card-kind", t(journey.kind || "Gift idea")));
  content.append(element("h3", "dashboard-card-title", journey.title));
  if (journey.productTitle) content.append(element("p", "dashboard-product-title", journey.productTitle));
  const summary = journey.description || (journey.productTitle
    ? t("A thoughtful gift you're looking forward to.")
    : t("A meaningful gift idea you're hoping to receive."));
  content.append(element("p", "dashboard-card-description", summary));

  if (Number(journey.targetAmount) > 0) {
    const raised = Number(journey.raisedAmount) || 0;
    const target = Number(journey.targetAmount);
    const progress = Math.min(100, Math.round((raised / target) * 100));
    const funding = element("div", "dashboard-card-funding");
    const amountLine = element("div", "dashboard-card-funding-copy");
    amountLine.append(element("span", "", formatAmount(raised)), element("span", "muted", t("of ") + formatAmount(target)));
    const track = element("div", "progress dashboard-card-progress");
    const fill = element("span");
    fill.style.width = progress + "%";
    track.append(fill);
    funding.append(amountLine, track);
    content.append(funding);
  }

  const contributors = Array.isArray(journey.contributors) ? journey.contributors : [];
  if (contributors.length) {
    const supporterBlock = element("div", "dashboard-supporters");
    supporterBlock.append(element("p", "eyebrow dashboard-supporters-label", t("Pledged by")));
    const list = element("ul", "dashboard-supporter-list");
    contributors.forEach((contributor) => {
      const item = element("li", "dashboard-supporter");
      if (contributor.imageUrl) {
        const photo = document.createElement("img");
        photo.className = "dashboard-supporter-photo";
        photo.src = contributor.imageUrl;
        photo.alt = "";
        photo.loading = "lazy";
        photo.onerror = () => photo.remove();
        item.append(photo);
      }
      item.append(element("span", "dashboard-supporter-name", contributor.displayName || t("Dwro member")));
      item.append(element("strong", "dashboard-supporter-amount", formatAmount(contributor.amount, journey.productCurrency || "EUR")));
      list.append(item);
    });
    supporterBlock.append(list);
    content.append(supporterBlock);
  }

  const footer = element("div", "dashboard-card-footer");
  const open = element("a", "text-link", t("View gift idea"));
  open.href = "journey.html?id=" + encodeURIComponent(journey.id);
  footer.append(open);

  const actions = element("div", "dashboard-card-actions");
  const share = element("button", "button button--small dashboard-share-button", "Share");
  share.type = "button";
  share.addEventListener("click", () => { void shareJourney(journey, share, feedback); });
  actions.append(share);

  if (journey.visibility === "unlisted" && journey.shareUrl) {
    const privateButton = element("button", "text-link dashboard-private-button", t("Make private"));
    privateButton.type = "button";
    privateButton.addEventListener("click", () => { void setSharing(journey.id, "private", feedback); });
    actions.append(privateButton);
  }

  const remove = element("button", "text-link journey-delete", Number(journey.contributionCount) > 0 ? t("Pledges received") : t("Delete"));
  remove.type = "button";
  remove.disabled = Number(journey.contributionCount) > 0;
  if (remove.disabled) {
    remove.title = t("Gift ideas with recorded pledges can't be deleted.");
    remove.setAttribute("aria-label", t("Delete unavailable for ") + journey.title + t("; pledges have been recorded"));
  } else {
    remove.addEventListener("click", () => { void deleteJourney(journey, remove, feedback); });
  }
  actions.append(remove);

  footer.append(actions);
  content.append(footer);
  card.append(content);
  return card;
}

function pledgeCard(contribution) {
  const card = element("article", "pledge-card");
  let media;
  if (contribution.productImage) {
    media = document.createElement("img");
    media.className = "pledge-card-image";
    media.src = contribution.productImage;
    media.alt = contribution.productTitle || contribution.journeyTitle || t("Gift item");
    media.loading = "lazy";
    media.onerror = () => { media.replaceWith(giftPlaceholder(t("A gift worth sharing"))); };
  } else {
    media = giftPlaceholder(t("A gift worth sharing"));
    media.classList.add("pledge-card-image");
  }
  const main = element("div", "pledge-card-main");
  main.append(element("p", "eyebrow", t("A pledge made")));
  main.append(element("h3", "pledge-card-title", contribution.productTitle || contribution.journeyTitle || t("A thoughtful gift")));
  if (contribution.productTitle && contribution.journeyTitle) {
    main.append(element("p", "muted pledge-card-journey", t("For ") + contribution.journeyTitle));
  }
  const meta = element("div", "pledge-card-meta");
  meta.append(element("strong", "pledge-card-amount", formatAmount(contribution.amount)));
  if (contribution.createdAt) {
    const date = new Date(contribution.createdAt);
    if (!Number.isNaN(date.getTime())) {
      meta.append(element("span", "muted", new Intl.DateTimeFormat(formatLocale(), { dateStyle: "medium" }).format(date)));
    }
  }
  main.append(meta);
  if (contribution.message) main.append(element("p", "pledge-card-message", "“" + contribution.message + "”"));
  if (contribution.journeyId) {
    const open = element("a", "text-link", t("View gift idea"));
    open.href = "journey.html?id=" + encodeURIComponent(contribution.journeyId);
    main.append(open);
  }
  card.append(media, main);
  return card;
}

async function loadDashboard(feedback) {
  const own = document.querySelector("[data-own-journeys]");
  const part = document.querySelector("[data-contributions]");
  const panel = feedback.closest("[data-dashboard-feedback]");
  if (panel) panel.hidden = true;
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
    if (journeys.length) journeys.forEach((journey) => own.append(journeyCard(journey, feedback)));
    else own.append(emptyState(t("Start with a gift idea."), t("Choose something you would love to receive, learn or experience."), "create-journey.html", t("Create your first gift idea")));

    part.replaceChildren();
    if (contributions.length) contributions.forEach((contribution) => part.append(pledgeCard(contribution)));
    else part.append(emptyState(t("Your first pledge starts with an invitation."), t("When someone shares a gift idea, you can choose whether to pledge. No payment is taken."), "how-it-works.html", t("How Dwro works")));
  } catch (error) {
    notify(feedback, t("We couldn't load your Dwro space. ") + t(error.message));
  }
}

export function initializeDashboard() {
  const dashboard = document.querySelector("[data-dashboard]");
  if (!dashboard) return;
  const feedback = dashboard.querySelector("[data-dashboard-feedback-message]");
  const retry = dashboard.querySelector("[data-dashboard-retry]");
  retry?.addEventListener("click", () => { void loadDashboard(feedback); });
  void loadDashboard(feedback);
}
