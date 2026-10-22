import type { Job } from "../../types.js";
import { isAshby } from "../detect.js";
import { makeAdapter } from "./common.js";

/** Ashby: .ashby-application-form-field-entry rows, yes/no buttons, async location combobox, EEO survey radios. */
export const ashby = makeAdapter({
  name: "ashby",
  matches: isAshby,
  applyUrl(job: Job) {
    const u = job.applyUrl || job.url;
    return isAshby(u) && !/\/application\/?$/.test(u) ? `${u.replace(/\/$/, "")}/application` : u;
  },
  async prepare(page) {
    // The posting opens on the overview tab on some boards.
    const tab = page.locator("#job-application-form");
    if (await tab.count()) await tab.first().click().catch(() => {});
    // The form body is fetched after load ("Fetching application form").
    await page.locator(".ashby-application-form-field-entry").first().waitFor({ timeout: 20_000 }).catch(() => {});
  },
  scan: {
    root: "#form, .ashby-application-form-container",
    container: ".ashby-application-form-field-entry, fieldset.ashby-application-form-input-radio-group, fieldset.ashby-application-form-input-checkbox-group",
    labelSel: ".ashby-application-form-question-title",
    skip: "[class*='ashby-application-form-autofill'], [name='communicationConsent']",
    requiredSel: ".ashby-application-form-question-title[class*='_required']",
    yesno: ".ashby-application-form-input-yesno",
  },
  submitSel: ".ashby-application-form-submit-button",
  successSel: ".ashby-application-form-success-container",
});
