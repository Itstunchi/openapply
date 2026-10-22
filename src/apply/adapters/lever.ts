import type { Job } from "../../types.js";
import { isLever } from "../detect.js";
import { fillCombobox, makeAdapter } from "./common.js";

/** Lever: li.application-question rows, card questions (radios, checkboxes, selects), invisible hCaptcha. */
export const lever = makeAdapter({
  name: "lever",
  matches: isLever,
  applyUrl(job: Job) {
    const u = job.applyUrl || job.url;
    return isLever(u) && !/\/apply\/?$/.test(u) ? `${u.replace(/\/$/, "")}/apply` : u;
  },
  scan: {
    root: "#application-form, form",
    container: "li.application-question, .application-additional",
    labelSel: ".application-label .text, .application-label",
    skip: "#hcaptchaResponseInput, .h-captcha",
  },
  async fill(page, field, value) {
    const el = page.locator(`[data-oa-key="${field.key}"]`).first();
    if (field.type !== "text" || !(await el.evaluate(e => e.classList.contains("location-input")))) return false;
    // Location autocomplete: results render as plain divs under .dropdown-results.
    await fillCombobox(page, el, value, false, ".dropdown-results > *");
    return true;
  },
  submitSel: "#btn-submit, button[data-qa='btn-submit']",
  successSel: "[data-qa='msg-submit-success'], .application-confirmation",
  successUrl: /\/thanks\/?(\?|$)/,
});
