import { initializeSite } from "./site.js";

const identity = await initializeSite();
if (document.body.dataset.requiresAuth !== "true" || identity) {
  if (document.querySelector("[data-dashboard]")) {
    const { initializeDashboard } = await import("./dashboard.js");
    initializeDashboard();
  }
  if (document.querySelector("[data-journey-view]")) {
    const { initializeJourney } = await import("./journey.js");
    initializeJourney();
  }
}
