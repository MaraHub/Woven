import { api } from "./api.js";
import { getAuthContext, getSafeReturnPath } from "./auth.js";

const navItems = [
  ["Our Story", "our-story.html"],
  ["For Families", "for-families.html"],
  ["How It Works", "how-it-works.html"],
];

function renderShell() {
  const nav = navItems.map(([label, href]) => `<a href="${href}">${label}</a>`).join("");
  const header = `
    <header class="site-header">
      <div class="container header-inner">
        <a class="brand" href="index.html" aria-label="WOVEN home"><img src="assets/woven-wordmark.png" alt="WOVEN"></a>
        <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="primary-navigation"><span class="sr-only">Toggle navigation</span><span></span><span></span></button>
        <nav class="primary-nav" id="primary-navigation" aria-label="Main navigation">${nav}</nav>
        <div class="header-actions"><a class="sign-in" href="sign-in.html">Sign in</a><a class="button button--small" href="create-account.html">Create account</a></div>
      </div>
    </header>`;
  const footer = `
    <footer class="site-footer">
      <div class="container footer-inner">
        <span>© <span data-current-year></span> WOVEN</span>
        <span>A different way to gift.</span>
        <a href="our-story.html">Our story</a>
      </div>
    </footer>`;

  document.querySelector("[data-site-header]")?.insertAdjacentHTML("afterbegin", header);
  document.querySelector("[data-site-footer]")?.insertAdjacentHTML("afterbegin", footer);
  document.querySelectorAll("[data-current-year]").forEach((el) => { el.textContent = new Date().getFullYear(); });

  const currentPage = window.location.pathname.split("/").pop() || "index.html";
  document.querySelectorAll(".primary-nav a").forEach((link) => {
    if (link.getAttribute("href") === currentPage) link.setAttribute("aria-current", "page");
  });

  const toggle = document.querySelector(".menu-toggle");
  const navigation = document.querySelector("#primary-navigation");
  if (toggle && navigation) {
    const closeMenu = () => {
      toggle.setAttribute("aria-expanded", "false");
      navigation.classList.remove("is-open");
    };
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!open));
      navigation.classList.toggle("is-open", !open);
    });
    navigation.addEventListener("click", (event) => {
      if (event.target.closest("a")) closeMenu();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeMenu();
    });
  }
}

function configureProviderLinks() {
  const next = getSafeReturnPath();
  const postLogin = encodeURIComponent(new URL(next, window.location.origin).href);
  document.querySelectorAll("[data-auth-provider]").forEach((link) => {
    const provider = link.dataset.authProvider;
    if (provider === "google") {
      link.href = `/.auth/login/${provider}?post_login_redirect_uri=${postLogin}`;
    }
  });
}

function updateHeaderForUser() {
  const actions = document.querySelector(".header-actions");
  if (actions) {
    actions.innerHTML = '<a class="sign-in" href="dashboard.html">Your WOVEN space</a><a class="button button--small" href="dashboard.html">Open dashboard</a>';
  }
}

function setFormFeedback(form, message) {
  const feedback = form.querySelector("[data-form-feedback]");
  if (feedback) feedback.textContent = message;
}

function bindJourneyForm() {
  const form = document.querySelector("[data-journey-form]");
  if (!form) return;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    const fields = Object.fromEntries(new FormData(form));
    const body = {
      title: fields.title,
      kind: fields.kind,
      description: fields.description,
      productUrl: fields.productUrl,
      targetAmount: fields.targetAmount,
      visibility: fields.share ? "unlisted" : "private",
    };
    button.disabled = true;
    setFormFeedback(form, "Saving your journey…");
    try {
      await api("/api/journeys", { method: "POST", body });
      window.location.assign("dashboard.html?created=1");
    } catch (error) {
      setFormFeedback(form, error.message);
      button.disabled = false;
    }
  });
}

function bindContributionAmountOptions() {
  const amountButtons = document.querySelectorAll("[data-amount]");
  amountButtons.forEach((button) => button.addEventListener("click", () => {
    amountButtons.forEach((item) => item.setAttribute("aria-pressed", "false"));
    button.setAttribute("aria-pressed", "true");
    const field = document.querySelector("#contribution-amount");
    if (field) field.value = button.dataset.amount;
  }));
}

function observeJourneyScene() {
  const scene = document.querySelector("[data-scroll-scene]");
  if (!scene) return;
  if (!("IntersectionObserver" in window)) {
    scene.classList.add("is-visible");
    return;
  }
  const observer = new IntersectionObserver((entries, currentObserver) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        currentObserver.unobserve(entry.target);
      }
    });
  }, { threshold: .15 });
  observer.observe(scene);
}

async function initializeIdentity() {
  const identity = await getAuthContext();
  const authPage = document.body.dataset.authEntry === "true";
  if (identity) {
    updateHeaderForUser();
    try {
      const { displayName } = await api("/api/me");
      document.querySelectorAll("[data-user-name]").forEach((el) => { el.textContent = displayName || "there"; });
    } catch {
      document.querySelectorAll("[data-user-name]").forEach((el) => { el.textContent = "there"; });
    }
    if (authPage) window.location.replace(getSafeReturnPath());
  } else if (document.body.dataset.requiresAuth === "true") {
    const next = `${window.location.pathname}${window.location.search}`;
    window.location.replace(`/sign-in.html?next=${encodeURIComponent(next)}`);
  }
  return identity;
}

export async function initializeSite() {
  renderShell();
  configureProviderLinks();
  bindJourneyForm();
  bindContributionAmountOptions();
  observeJourneyScene();
  return initializeIdentity();
}
