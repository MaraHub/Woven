import { formatLocale, getLocale, t } from "./i18n.js";
import { api } from "./api.js";

function amount(value) {
  return new Intl.NumberFormat(formatLocale(), { maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function showError(message) {
  const error = document.querySelector("[data-journey-error]");
  error.hidden = false;
  error.textContent = message;
  document.querySelector("[data-journey-view]").hidden = true;
}

function updateProgress(journey) {
  const progress = document.querySelector("[data-journey-progress]");
  if (!journey.targetAmount || journey.targetAmount <= 0) return;
  progress.hidden = false;
  document.querySelector("[data-raised-amount]").textContent = amount(journey.raisedAmount);
  document.querySelector("[data-target-amount]").textContent = amount(journey.targetAmount);
  document.querySelector("[data-contribution-total]").textContent = String(journey.contributionCount || 0);
  const ratio = Math.min(100, Math.round((journey.raisedAmount / journey.targetAmount) * 100));
  const bar = document.querySelector("[data-progress-bar]");
  bar.setAttribute("aria-valuenow", String(ratio));
  document.querySelector("[data-progress-fill]").style.width = `${ratio}%`;
  const remaining = Math.max(0, Number(journey.targetAmount) - Number(journey.raisedAmount || 0));
  const remainingButton = document.querySelector("[data-amount-remaining]");
  if (remainingButton) {
    remainingButton.hidden = remaining < 1;
    remainingButton.dataset.amount = remaining.toFixed(2);
    remainingButton.textContent = getLocale() === "el" ? `${new Intl.NumberFormat(formatLocale(), { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(remaining)} απομένουν` : `${new Intl.NumberFormat(formatLocale(), { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(remaining)} left`;
    remainingButton.setAttribute("aria-label", getLocale() === "el" ? `Συνεισέφερε το υπόλοιπο ποσό των ${amount(remaining)} ευρώ` : `Pledge the remaining ${amount(remaining)} euros`);
  }
}

function bindContributionForm(journey) {
  const form = document.querySelector("[data-contribution-form]");
  const feedback = document.querySelector("[data-contribution-feedback]");
  form.querySelector('[name="journeyId"]').value = journey.id;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    const fields = Object.fromEntries(new FormData(form));
    button.disabled = true;
    feedback.textContent = t("Saving your pledge…");
    try {
      await api("/api/contributions", {
        method: "POST",
        body: { journeyId: fields.journeyId, amount: fields.amount, message: fields.message },
      });
      feedback.textContent = t("Your pledge is saved. No payment has been taken.");
      journey.raisedAmount = Number(journey.raisedAmount || 0) + Number(fields.amount);
      journey.contributionCount = Number(journey.contributionCount || 0) + 1;
      updateProgress(journey);
      form.elements.message.value = "";
    } catch (error) {
      feedback.textContent = t(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

export async function initializeJourney() {
  const view = document.querySelector("[data-journey-view]");
  if (!view) return;
  const id = new URLSearchParams(window.location.search).get("id");
  if (!id) {
    showError(t("Open a gift idea from your Dwro space or use the private link shared with you."));
    return;
  }

  try {
    const { journey } = await api(`/api/journeys/${encodeURIComponent(id)}`);
    document.title = getLocale() === "el" ? `${journey.title} | Ιδέα για δώρο | Dwro` : `${journey.title} | Dwro`;
    document.querySelector("[data-journey-title]").textContent = journey.title;
    document.querySelector("[data-journey-kind]").textContent = t(journey.kind || "Shared gift idea");
    document.querySelector("[data-journey-summary]").textContent = journey.description || t("A gift idea shared with the people who care.");
    document.querySelector("[data-journey-description-heading]").textContent = getLocale() === "el" ? "Γιατί αυτή η ιδέα έχει σημασία." : `Why ${journey.title.toLocaleLowerCase()} matters.`;
    document.querySelector("[data-journey-description]").textContent = journey.description || (getLocale() === "el" ? "Αυτή η ιδέα για δώρο είναι μια πρόσκληση να συμμετάσχεις σε κάτι ουσιαστικό." : "This gift idea is an invitation to be part of something meaningful.");
    document.querySelector("[data-journey-owner]").textContent = journey.ownerName || (getLocale() === "el" ? "κάποιο άτομο" : "someone");
    if (journey.productUrl) {
      const preview = document.querySelector("[data-product-preview]");
      const productLink = document.querySelector("[data-product-link]");
      productLink.href = journey.productResolvedUrl || journey.productUrl;
      const productTitle = document.querySelector("[data-product-title]");
      productTitle.textContent = journey.productTitle || t("View product");
      if (journey.productImage) {
        const image = document.querySelector("[data-product-image]");
        image.src = journey.productImage;
        image.alt = journey.productTitle ? "Photo of " + journey.productTitle : t("Linked product");
        image.hidden = false;
      }
      if (journey.productPrice != null) {
        const price = document.querySelector("[data-product-price]");
        price.textContent = new Intl.NumberFormat(formatLocale(), { style: "currency", currency: journey.productCurrency || "EUR" }).format(Number(journey.productPrice));
        price.hidden = false;
      }
      preview.hidden = false;
    }
    view.hidden = false;
    updateProgress(journey);

    const form = document.querySelector("[data-contribution-form]");
    const ownerNote = document.querySelector("[data-owner-note]");
    const privateNote = document.querySelector("[data-private-note]");
    ownerNote.hidden = !journey.isOwner;
    privateNote.hidden = !journey.isOwner || journey.visibility !== "private";
    form.hidden = false;
    bindContributionForm(journey);
  } catch (error) {
    showError(error.status === 404 ? t("This gift idea is private, unavailable, or its link has been turned off.") : t(error.message));
  }
}
