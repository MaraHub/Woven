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
    const link = element("a", "button button--small button--outline", linkLabel);
    link.href = href;
    wrapper.append(link);
  }
  return wrapper;
}

function formatAmount(value, currency = "EUR") {
  return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function greetingName(displayName) {
  const name = String(displayName || "").trim();
  const firstName = (name.includes("@") ? name.split("@", 1)[0].split(/[._+-]/, 1)[0] : name.split(/\s+/, 1)[0]) || "there";
  return firstName.charAt(0).toLocaleUpperCase() + firstName.slice(1);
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
      await navigator.share({ title: journey.title, text: "Join me on this WOVEN journey.", url });
      feedback.textContent = "Your journey is ready to share.";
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
      button.textContent = "Link copied";
      feedback.textContent = "Journey link copied to your clipboard.";
      window.setTimeout(() => { button.textContent = "Share"; }, 2200);
    }
  } catch (error) {
    if (error.name !== "AbortError") feedback.textContent = error.message || "We couldn't share this journey.";
  }
}

async function setSharing(id, visibility, feedback) {
  try {
    await api("/api/journeys/" + encodeURIComponent(id), { method: "PATCH", body: { visibility } });
    await loadDashboard(feedback);
  } catch (error) {
    feedback.textContent = error.message;
  }
}

async function deleteJourney(journey, button, feedback) {
  if (!window.confirm("Delete “" + journey.title + "”? This can't be undone.")) return;
  button.disabled = true;
  try {
    await api("/api/journeys/" + encodeURIComponent(journey.id), { method: "DELETE" });
    await loadDashboard(feedback);
  } catch (error) {
    feedback.textContent = error.message;
    button.disabled = false;
  }
}

function journeyCard(journey, feedback) {
  const card = element("article", "dashboard-journey-card");
  const media = element("div", "dashboard-card-media");
  const image = document.createElement("img");
  image.src = journey.productImage || "assets/journey-landscape.webp";
  image.alt = journey.productImage ? (journey.productTitle || journey.title) : "WOVEN landscape";
  image.loading = "lazy";
  image.onerror = () => { image.onerror = null; image.src = "assets/journey-landscape.webp"; };
  media.append(image);
  if (journey.productPrice != null) {
    media.append(element("span", "dashboard-product-price", formatAmount(journey.productPrice, journey.productCurrency || "EUR")));
  }
  card.append(media);

  const content = element("div", "dashboard-card-content");
  content.append(element("p", "eyebrow dashboard-card-kind", journey.kind || "Personal journey"));
  content.append(element("h3", "dashboard-card-title", journey.title));
  if (journey.productTitle) content.append(element("p", "dashboard-product-title", journey.productTitle));
  const summary = journey.description || (journey.productTitle
    ? "A little inspiration for this journey."
    : "A possibility you're making room for.");
  content.append(element("p", "dashboard-card-description", summary));

  if (Number(journey.targetAmount) > 0) {
    const raised = Number(journey.raisedAmount) || 0;
    const target = Number(journey.targetAmount);
    const progress = Math.min(100, Math.round((raised / target) * 100));
    const funding = element("div", "dashboard-card-funding");
    const amountLine = element("div", "dashboard-card-funding-copy");
    amountLine.append(element("span", "", formatAmount(raised)), element("span", "muted", "of " + formatAmount(target)));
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
    supporterBlock.append(element("p", "eyebrow dashboard-supporters-label", "Pledged by"));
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
      item.append(element("span", "dashboard-supporter-name", contributor.displayName || "WOVEN member"));
      item.append(element("strong", "dashboard-supporter-amount", formatAmount(contributor.amount, journey.productCurrency || "EUR")));
      list.append(item);
    });
    supporterBlock.append(list);
    content.append(supporterBlock);
  }

  const footer = element("div", "dashboard-card-footer");
  const open = element("a", "text-link", "View journey");
  open.href = "journey.html?id=" + encodeURIComponent(journey.id);
  footer.append(open);

  const actions = element("div", "dashboard-card-actions");
  const share = element("button", "button button--small dashboard-share-button", "Share");
  share.type = "button";
  share.addEventListener("click", () => { void shareJourney(journey, share, feedback); });
  actions.append(share);

  if (journey.visibility === "unlisted" && journey.shareUrl) {
    const privateButton = element("button", "text-link dashboard-private-button", "Make private");
    privateButton.type = "button";
    privateButton.addEventListener("click", () => { void setSharing(journey.id, "private", feedback); });
    actions.append(privateButton);
  }

  const remove = element("button", "text-link journey-delete", Number(journey.contributionCount) > 0 ? "Pledges received" : "Delete");
  remove.type = "button";
  remove.disabled = Number(journey.contributionCount) > 0;
  if (remove.disabled) {
    remove.title = "Journeys with recorded pledges can't be deleted.";
    remove.setAttribute("aria-label", "Delete unavailable for " + journey.title + "; pledges have been recorded");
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
  const image = document.createElement("img");
  image.className = "pledge-card-image";
  image.src = contribution.productImage || "assets/journey-landscape.webp";
  image.alt = contribution.productImage ? (contribution.productTitle || contribution.journeyTitle || "Journey") : "WOVEN landscape";
  image.loading = "lazy";
  image.onerror = () => { image.onerror = null; image.src = "assets/journey-landscape.webp"; };
  const main = element("div", "pledge-card-main");
  main.append(element("p", "eyebrow", "A pledge made"));
  main.append(element("h3", "pledge-card-title", contribution.productTitle || contribution.journeyTitle || "A shared journey"));
  if (contribution.productTitle && contribution.journeyTitle) {
    main.append(element("p", "muted pledge-card-journey", "For " + contribution.journeyTitle));
  }
  const meta = element("div", "pledge-card-meta");
  meta.append(element("strong", "pledge-card-amount", formatAmount(contribution.amount)));
  if (contribution.createdAt) {
    const date = new Date(contribution.createdAt);
    if (!Number.isNaN(date.getTime())) {
      meta.append(element("span", "muted", new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date)));
    }
  }
  main.append(meta);
  if (contribution.message) main.append(element("p", "pledge-card-message", "“" + contribution.message + "”"));
  if (contribution.journeyId) {
    const open = element("a", "text-link", "Visit journey");
    open.href = "journey.html?id=" + encodeURIComponent(contribution.journeyId);
    main.append(open);
  }
  card.append(image, main);
  return card;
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
    if (journeys.length) journeys.forEach((journey) => own.append(journeyCard(journey, feedback)));
    else own.append(emptyState("Your next journey starts here.", "A place for an experience, a skill, or something you hope to make happen.", "create-journey.html", "Create your first journey"));

    part.replaceChildren();
    if (contributions.length) contributions.forEach((contribution) => part.append(pledgeCard(contribution)));
    else part.append(emptyState("Your generosity starts with a story.", "Open a shared journey to record a pledge. Pledges are saved as support; no payment is taken.", "how-it-works.html", "How WOVEN works"));
  } catch (error) {
    feedback.textContent = "We couldn't load your WOVEN space. " + error.message;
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
