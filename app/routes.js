//
// For guidance on how to create routes see:
// https://prototype-kit.service.gov.uk/docs/create-routes
//

/**
 * Purpose: Routes and request handling for the VALOUR prototype.
 * Used by: GOV.UK Prototype Kit (mounted automatically as part of the app).
 *
 * PRODUCTION:
 * - Replace all stub authentication with real authentication and session management.
 * - Replace SMTP email sending with GOV.UK Notify or a secure case-management/integration approach.
 * - Do not transmit sensitive personal data via email; use audited, secure channels.
 */

require("dotenv").config()

const govukPrototypeKit = require("govuk-prototype-kit")
const router = govukPrototypeKit.requests.setupRouter()

const path = require("path")
const nodemailer = require("nodemailer")

const directoryData = require(path.join(__dirname, "data", "directory-data.js"))
const centreData = require(path.join(__dirname, "data", "centre-data.js"))

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Normalises checkbox values from forms:
 * - Always returns an array
 * - Removes GOV.UK Prototype Kit "_unchecked" values
 */
const normaliseCheckboxValues = (val) => {
  const arr = Array.isArray(val) ? val : val ? [val] : []
  return arr.filter((v) => v && v !== "_unchecked")
}

/**
 * Basic auth gate for pages that require a signed-in user.
 *
 * PRODUCTION:
 * - Use a proper auth solution (e.g., One Login / internal IdP), server-side sessions,
 *   and CSRF protection where needed.
 */
const requireAuth = (req, res, next) => {
  if (!req.session?.data?.auth?.isSignedIn) {
    return res.redirect("/profile/sign-in-required")
  }
  return next()
}

const requireProfileComplete = (req, res, next) => {
  const signedIn = !!req.session?.data?.auth?.isSignedIn
  if (!signedIn) return next()

  const p = req.session.data.profile || {}
  if (!isProfileComplete(p)) {
    return res.redirect("/profile?edit=1&incomplete=1")
  }

  return next()
}

const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

/**
 * Loose check: counts digits only, expects 10+ digits.
 * (Kept intentionally permissive for prototype data entry.)
 */
const isValidUkPhoneLoose = (phone) => {
  const stripped = String(phone || "").replace(/[^\d]/g, "")
  return stripped.length >= 10
}

/**
 * Determines whether required profile fields exist.
 * (Used to decide when to offer/launch the support-needs flow.)
 */
function isProfileComplete (profile) {
  const p = profile || {}
  return Boolean(
    (p.firstName || "").trim() &&
      (p.lastName || "").trim() &&
      (p.email || "").trim() &&
      (p.phone || "").trim() &&
      ((p.sex || p.gender) || "").trim() &&
      (p.dobDay || "").trim() &&
      (p.dobMonth || "").trim() &&
      (p.dobYear || "").trim()
  )
}

/**
 * Start the support-needs journey only when:
 * - profile is complete
 * - and support-needs has not been completed or skipped
 */
const shouldStartSupportNeedsWizard = (sessionData) => {
  const data = sessionData || {}
  const profile = data.profile || {}
  const supportNeeds = profile.supportNeeds || {}

  if (!isProfileComplete(profile)) return false
  if (supportNeeds.completed || supportNeeds.skipped) return false

  return true
}

const getProviderById = (id) => directoryData.find((p) => p.id === id)

/**
 * V4 requirement: use first + last name (not preferred name) for handoffs.
 */
const getVeteranDisplayName = (profile) => {
  const first = String(profile?.firstName || "").trim()
  const last = String(profile?.lastName || "").trim()
  const full = `${first} ${last}`.trim()
  return full || "A veteran"
}

// -----------------------------------------------------------------------------
// Service taxonomy — support-needs wizard
// -----------------------------------------------------------------------------

/**
 * Taxonomy structure used by the support-needs wizard.
 * serviceType -> sub areas
 */
const taxonomy = {
  Health: ["Mental Health", "Physical Health", "Social Care", "Addiction Support"],
  Finance: ["Pensions", "Compensation", "Benefits", "Financial help", "Debt advice", "Funeral costs"],
  "Legal and justice": ["General legal advice", "Support for those in the justice system"],
  "Employment, education and training": [
    "Transition support",
    "Career advice and support for jobseekers",
    "Starting a business",
    "Apprenticeships",
    "Education and other training"
  ],
  Housing: ["Homelessness, crisis accommodation", "Supported housing", "Care homes", "Renting a home", "Buying a home"],
  "Families and children": ["Support for spouses and families", "Childcare and custody", "Support with relationships", "Domestic abuse"],
  "Community and social": ["Drop-in centres", "Leisure activities", "Volunteering opportunities", "LGBTQIA+ support", "Women veterans support"]
}

const slugify = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")

const taxonomyAreas = Object.keys(taxonomy)

const taxonomySlugs = taxonomyAreas.reduce((acc, areaName) => {
  acc[slugify(areaName)] = areaName
  return acc
}, {})

// -----------------------------------------------------------------------------
// Email (SMTP) — prototype sending only
// -----------------------------------------------------------------------------

/**
 * PRODUCTION:
 * - Do not send sensitive personal data by email.
 * - Use GOV.UK Notify (templates/audit) or a secure integration channel instead.
 * - Avoid storing/handling mailbox SMTP credentials inside an app process if possible.
 *
 * Prototype behaviour:
 * - Uses SMTP credentials from environment variables
 * - Sends from VALOUR_FROM to VALOUR_TO (test mailbox addresses)
 */

// Present but unused in this version; kept as a safe fallback value for future prototype iterations.
const FALLBACK_PROVIDER_EMAIL = "veteran-services@example.org"

const VALOUR_FROM = process.env.VALOUR_FROM || "valour.test@courtneyfamily.co.uk"
const VALOUR_TO = process.env.VALOUR_TO || "valour.test@courtneyfamily.co.uk"

const smtpTransporter = nodemailer.createTransport({
  host: process.env.VALOUR_SMTP_HOST,
  port: Number(process.env.VALOUR_SMTP_PORT || 587),
  secure: String(process.env.VALOUR_SMTP_SECURE || "false") === "true",
  auth: {
    user: process.env.VALOUR_SMTP_USER,
    pass: process.env.VALOUR_SMTP_PASS
  },
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000
})

const sendValourEmail = async ({ subject, text }) => {
  // Basic sanity: if creds are missing, fail with a clear error
  if (!process.env.VALOUR_SMTP_HOST || !process.env.VALOUR_SMTP_USER || !process.env.VALOUR_SMTP_PASS) {
    throw new Error("SMTP is not configured. Check VALOUR_SMTP_HOST/USER/PASS env vars.")
  }

  return smtpTransporter.sendMail({
    from: VALOUR_FROM,
    to: VALOUR_TO,
    subject,
    text
  })
}

// -----------------------------------------------------------------------------
// Globals available in all templates
// -----------------------------------------------------------------------------

router.use((req, res, next) => {
  req.session.data = req.session.data || {}
  req.session.data.auth = req.session.data.auth || { isSignedIn: false }
  req.session.data.profile = req.session.data.profile || {}
  req.session.data.hasChosenStartOption = req.session.data.hasChosenStartOption || false

  res.locals.directoryData = directoryData
  res.locals.auth = req.session.data.auth
  res.locals.profile = req.session.data.profile
  res.locals.currentUrl = req.originalUrl

  return next()
})

// -----------------------------------------------------------------------------
// Public pages
// -----------------------------------------------------------------------------

// Start page (optional entry page)
router.get("/start", (req, res) => {
  return res.render("start")
})

router.post("/start", (req, res) => {
  const choice = String(req.body.startChoice || "valour")

  req.session.data.hasChosenStartOption = true
  req.session.data.startChoice = choice 

  if (choice === "vws") {
    return res.redirect("https://www.gov.uk/government/groups/veterans-welfare-service")
  }

  return res.redirect("/")
})

router.get("/home", requireProfileComplete, (req, res) => {
  return res.redirect("/")
})

router.get("/", requireProfileComplete, (req, res) => {
  if (!req.session.data.hasChosenStartOption) {
    return res.redirect("/start")
}
  return res.render("index", { centreData })
})

router.get("/help", requireProfileComplete, (req, res) => {
  const signedIn = !!req.session?.data?.auth?.isSignedIn
  const profile = req.session?.data?.profile || {}
  const supportNeeds = profile.supportNeeds || null

  return res.render("help", {
    directoryData,
    centreData,
    taxonomy,

    // Used by help page script
    signedIn,
    profileSupport: supportNeeds,
    profilePostcode: profile.homePostcode || ""
  })
})

router.get("/referrals", requireProfileComplete, (req, res) => res.render("referrals"))
router.get("/useful-links", requireProfileComplete, (req, res) => res.render("useful-links"))

// -----------------------------------------------------------------------------
// Authentication (prototype stub)
// -----------------------------------------------------------------------------

/**
 * PRODUCTION:
 * - Replace this stub with real auth flows and validated identity.
 * - Use a server-side session store (not in-memory) and CSRF protection.
 * - Do not accept user input as identity without verification.
 */
router.post("/auth/stub-login", (req, res) => {
  const govukId = (req.body.serviceNumber || "").trim()

  req.session.data.auth = {
    isSignedIn: true,
    subjectId: govukId || "stub-user", // later: One Login "sub"
    displayName: "Profile",
    govukId // explicit GOV.UK ID for the profile read-only field
  }

  req.session.data.profile = req.session.data.profile || {}

  // Seed GOV.UK ID into profile once (read-only on profile page)
  if (!req.session.data.profile.govukId && govukId) {
    req.session.data.profile.govukId = govukId
  }

  // Safe returnTo (prevents open redirects)
  const returnTo = typeof req.query?.returnTo === "string" ? req.query.returnTo : "/"
  const redirectTo = returnTo.startsWith("/") ? returnTo : "/"

  // First login / incomplete profile -> always go to profile
  const complete = isProfileComplete(req.session.data.profile)
  req.session.data.profile.isComplete = complete

  // Force edit mode on first login / incomplete profile
  if (!complete) return res.redirect("/profile?edit=1")

  return res.redirect(redirectTo)
})

router.get("/logout", (req, res) => {
  // Clear auth on sign out
  req.session.data.auth = { isSignedIn: false }

  // Prototype convenience: clear profile so you can test multiple journeys
  req.session.data.profile = {}

  return res.redirect("/")
})

// -----------------------------------------------------------------------------
// Profile
// -----------------------------------------------------------------------------

router.get("/profile", requireAuth, (req, res) => {
  // Legacy clean-up/migration to avoid old fields interfering
  const p = req.session.data.profile || {}

  if (!p.preferredName && p.fullName) p.preferredName = p.fullName
  if (!p.govukId && req.session.data.auth?.serviceNumber) p.govukId = req.session.data.auth.serviceNumber

  const complete = isProfileComplete(p)
  req.session.data.profile.isComplete = complete

  const editing = req.query?.edit === "1" || !complete

  return res.render("profile/profile", {
    values: p,
    saved: req.query?.saved === "1",
    editing,
    activeTab: req.query?.tab === "support" ? "support" : "details"
  })
})

// -----------------------------------------------------------------------------
// Support needs — optional guided journey
// -----------------------------------------------------------------------------

const ensureSupportNeeds = (req) => {
  req.session.data.profile = req.session.data.profile || {}
  req.session.data.profile.supportNeeds =
    req.session.data.profile.supportNeeds || {
      completed: false,
      skipped: false,
      selected: {},
      additionalInfo: ""
    }
  return req.session.data.profile.supportNeeds
}

const hasSavedSupportPrefs = (sn) => {
  if (!sn || !sn.selected) return false
  return Object.keys(sn.selected).some((k) => sn.selected[k] && sn.selected[k].needHelp)
}

const resetSupportNeeds = (sn) => {
  sn.completed = false
  sn.skipped = true
  sn.selected = {}
  sn.additionalInfo = ""
}

router.get("/profile/support-needs/additional-info", requireAuth, (req, res) => {
  const sn = ensureSupportNeeds(req)
  const fromWizard = String(req.query?.from || "") === "wizard"

  const lastArea = taxonomyAreas[taxonomyAreas.length - 1]
  const backHref = fromWizard
    ? `/profile/support-needs/${slugify(lastArea)}`
    : "/profile?tab=support"

  return res.render("profile/profile-support/additional-info", {
    backHref,
    additionalInfo: sn.additionalInfo || "",
    fromWizard
  })
})

router.post("/profile/contact-preferences", requireAuth, (req, res) => {
  const body = req.body || {}

  // Only update contact preferences (don’t touch other profile fields)
  const contactPrefs = normaliseCheckboxValues(body.contactPrefs)

  req.session.data.profile = req.session.data.profile || {}
  req.session.data.profile.contactPrefs = contactPrefs

  return res.redirect("/profile?saved=1&tab=support")
})

router.post("/profile/support-needs/additional-info", requireAuth, (req, res) => {
  const sn = ensureSupportNeeds(req)
  const fromWizard = String(req.query?.from || "") === "wizard"

  sn.additionalInfo = String(req.body.additionalInfo || "").trim()

  // Mark the support needs section complete once they finish Additional info
  sn.completed = Object.keys(sn.selected || {}).length > 0 || !!sn.additionalInfo
  sn.skipped = !sn.completed

  return res.redirect("/profile?supportNeedsSaved=1&tab=support")
})

router.post("/profile/support-needs/start", requireAuth, (req, res) => {
  const sn = ensureSupportNeeds(req)
  const action = String(req.body.action || "continue")

  if (action === "skip") {
    // Do not mutate selected at all
    sn.completed = Object.keys(sn.selected || {}).length > 0
    sn.skipped = !sn.completed
    return res.redirect("/profile?tab=support")
  }

  // Start a fresh edit session
  sn._draftSelected = {}
  sn._editing = true

  const firstArea = taxonomyAreas[0]
  return res.redirect(`/profile/support-needs/${slugify(firstArea)}`)
})

router.get("/profile/support-needs/start", requireAuth, (req, res) => {
  const sn = ensureSupportNeeds(req)
  return res.render("profile/profile-support/area-start", {
    supportNeeds: sn,
    backHref: "/profile?tab=support"
  })
})

router.get("/profile/support-needs/:areaSlug", requireAuth, (req, res) => {
  const sn = ensureSupportNeeds(req)
  const areaSlug = String(req.params.areaSlug || "")
  const area = taxonomySlugs[areaSlug]

  if (!area) return res.redirect("/profile/support-needs/start")

  const idx = taxonomyAreas.indexOf(area)
  const prevArea = idx > 0 ? taxonomyAreas[idx - 1] : null
  const backHref = prevArea ? `/profile/support-needs/${slugify(prevArea)}` : "/profile/support-needs/start"

  const subAreas = taxonomy[area] || []

  const store = sn._editing ? sn._draftSelected || {} : sn.selected || {}
  const existing = store[area] || {}

  return res.render("profile/profile-support/area", {
    area,
    areaSlug,
    subAreas,
    backHref,
    needHelp: existing.needHelp ? "yes" : "no",
    selectedSubAreas: existing.subAreas || []
  })
})

router.post("/profile/support-needs/:areaSlug", requireAuth, (req, res) => {
  const sn = ensureSupportNeeds(req)
  const action = String(req.body.action || "continue")

  if (action === "skip") {
    // Do not mutate selected at all
    sn.completed = Object.keys(sn.selected || {}).length > 0
    sn.skipped = !sn.completed

    delete sn._draftSelected
    delete sn._editing

    return res.redirect("/profile/support-needs/additional-info?from=wizard")
  }

  const areaSlug = String(req.params.areaSlug || "")
  const area = taxonomySlugs[areaSlug]
  if (!area) return res.redirect("/profile/support-needs/start")

  const needHelp = String(req.body.needHelp || "no") === "yes"
  const subAreas = normaliseCheckboxValues(req.body.subAreas)

  // Write into the draft store if editing
  const target = sn._editing
    ? (sn._draftSelected = sn._draftSelected || {})
    : (sn.selected = sn.selected || {})

  if (!needHelp) {
    // Omit the area entirely (strong “remove” semantics)
    delete target[area]
  } else {
    target[area] = { needHelp: true, subAreas }
  }

  const idx = taxonomyAreas.indexOf(area)
  const nextArea = taxonomyAreas[idx + 1]

  if (nextArea) return res.redirect(`/profile/support-needs/${slugify(nextArea)}`)

  // End of wizard
  if (sn._editing) {
    sn.selected = sn._draftSelected || {}
    delete sn._draftSelected
    delete sn._editing
  }

  sn.completed = Object.keys(sn.selected || {}).length > 0
  sn.skipped = !sn.completed

  return res.redirect("/profile/support-needs/additional-info?from=wizard")
})

router.get("/profile/sign-in-required", (req, res) =>
  res.render("profile/profile-sign-in-required")
)

router.post("/profile/save", requireAuth, (req, res) => {
  const body = req.body || {}

  // Honour which tab the user saved from
  const returnTab = String(body.profileEditTab || "").trim() === "support" ? "support" : "details"
  const redirectSuffix = returnTab === "support" ? "&tab=support" : ""

  const values = {
    firstName: String(body.firstName || "").trim(),
    lastName: String(body.lastName || "").trim(),
    preferredName: String(body.preferredName || "").trim(),
    email: String(body.email || "").trim(),
    phone: String(body.phone || "").trim(),
    sex: String(body.sex || body.gender || "").trim(),
    dobDay: String(body["dob-day"] || "").trim(),
    dobMonth: String(body["dob-month"] || "").trim(),
    dobYear: String(body["dob-year"] || "").trim(),

    homePostcode: String(body.homePostcode || "").trim(),

    // GOV.UK ID is read-only on the profile page; it is set during sign-in.
    govukId: String(req.session.data.auth.govukId || "").trim(),

    serviceNumber: String(body.serviceNumber || "").trim(),
    yearsServed: String(body.yearsServed || "").trim(),
    branchService: String(body.branchService || "").trim(),

    contactPrefs: normaliseCheckboxValues(body.contactPrefs)
  }

  const errors = {}

  /**
   * Validation behaviour:
   * - Details tab save: enforce required fields
   * - Support tab save: allow partial profile; validate email/phone only if provided
   *
   * (This matches existing prototype behaviour.)
   */
  const validateAllFields = returnTab !== "support"

  if (validateAllFields) {
    if (!values.firstName) errors.firstName = "Enter your first name"
    if (!values.lastName) errors.lastName = "Enter your last name"
    if (!values.preferredName) errors.preferredName = "Enter your preferred name"
    if (!values.sex) errors.sex = "Select your sex"

    if (!values.dobDay || !values.dobMonth || !values.dobYear) {
      errors.dob = "Enter your date of birth"
    }

    if (!values.email) {
      errors.email = "Enter your email address"
    } else if (!isValidEmail(values.email)) {
      errors.email = "Enter an email address in the correct format, like name@example.com"
    }

    if (!values.phone) errors.phone = "Enter your phone number"
  } else {
    if (values.email && !isValidEmail(values.email)) {
      errors.email = "Enter an email address in the correct format, like name@example.com"
    }

    // Optional stricter phone validation if you ever want it:
    // if (values.phone && !isValidUkPhoneLoose(values.phone)) {
    //   errors.phone = "Enter a phone number in the correct format"
    // }
  }

  const errorList = Object.keys(errors).map((key) => {
    const text = errors[key]
    const hrefMap = {
      firstName: "#firstName",
      lastName: "#lastName",
      preferredName: "#preferredName",
      sex: "#sex",
      dob: "#dob-day",
      email: "#email",
      phone: "#phone"
    }
    return { text, href: hrefMap[key] || "#profileForm" }
  })

  if (errorList.length) {
    return res.status(400).render("profile/profile", {
      errors,
      errorList,
      values,
      saved: false,
      editing: true,
      // IMPORTANT: the template expects activeTab
      activeTab: returnTab
    })
  }

  // Persist values (merge so support-needs flags etc. are not lost)
  req.session.data.profile = {
    ...(req.session.data.profile || {}),
    ...values
  }

  req.session.data.profile.gender = values.sex

  // Maintain existing behaviour: kick off support needs wizard if appropriate
  if (shouldStartSupportNeedsWizard(req.session.data)) {
    return res.redirect("/profile/support-needs/start?from=profile-save&tab=support")
  }

  // Redirect back to the same tab the user saved from
  return res.redirect(`/profile?saved=1${redirectSuffix}`)
})

// -----------------------------------------------------------------------------
// Handoffs – Cold / Mid / Warm
// -----------------------------------------------------------------------------

/**
 * PRODUCTION:
 * - Enforce consent and data minimisation.
 * - Use secure, audited channels for handoff information.
 * - Avoid email for sensitive data; use case management / secure portals / API integrations.
 */
router.get("/handoff/:providerId", requireProfileComplete, (req, res) => {
  const provider = getProviderById(req.params.providerId)
  if (!provider) return res.redirect("/help")

  // Signed out: cold handoff only (go straight to website)
  if (!req.session.data?.auth?.isSignedIn) {
    return res.redirect(provider.website || "/help")
  }

  return res.render("handoff/handoff-options", {
    provider,
    websiteLabel: "Veteran Services"
  })
})

// Handle radio selection on options page
router.post("/handoff/:providerId/options", requireAuth, (req, res) => {
  const provider = getProviderById(req.params.providerId)
  if (!provider) return res.redirect("/help")

  const choice = req.body && req.body.contactMethod ? String(req.body.contactMethod) : ""

  // 1) Contact yourself
  if (choice === "self") {
    return res.redirect(provider.website || "/help")
  }

  // 2) Contact through VALOUR (minimal info)
  if (choice === "mid") {
    // Preserve POST so the existing /mid handler runs
    return res.redirect(`/handoff/${provider.id}/mid`)
  }

  // 3) Contact through VALOUR (choose what to share)
  if (choice === "warm") {
    return res.redirect(`/handoff/${provider.id}/share`)
  }

  // No selection – re-render with an error message
  return res.status(400).render("handoff/handoff-options", {
    provider,
    websiteLabel: "Veteran Services",
    error: "Select how you want to contact this service"
  })
})

// Mid handoff: minimal info, send email from VALOUR mailbox (no mailto)
router.get("/handoff/:providerId/mid", requireAuth, (req, res) => {
  const provider = getProviderById(req.params.providerId)
  if (!provider) return res.redirect("/help")

  const p = req.session.data.profile || {}
  const display = getVeteranDisplayName(p)

  return res.render("handoff/handoff-mid", {
    provider,
    websiteLabel: "Veteran Services",
    handoffType: "mid",
    sharedSummary: {
      name: display,
      email: p.email || "",
      phone: p.phone || ""
    }
  })
})

router.post("/handoff/:providerId/mid/send", requireAuth, async (req, res) => {
  const provider = getProviderById(req.params.providerId)
  if (!provider) return res.redirect("/help")

  const p = req.session.data.profile || {}
  const display = getVeteranDisplayName(p)

  const subject = `VALOUR handoff (minimal) – ${display}`
  const text = `Hello,

${display} is trying to contact you through VALOUR.

Contact details:
Name: ${display}
Email: ${p.email || ""}
Phone: ${p.phone || ""}

Please contact them directly.

Note: Email is not a secure channel. Please avoid sharing sensitive personal information by email.

Sent via VALOUR (prototype).`

  try {
    await sendValourEmail({ subject, text })

    return res.render("handoff/handoff-sent", {
      provider,
      websiteLabel: "Veteran Services",
      handoffType: "mid",
      sharedSummary: { name: display, email: p.email || "", phone: p.phone || "" },
      sentTo: VALOUR_TO,
      sentFrom: VALOUR_FROM
    })
  } catch (e) {
    return res.status(500).render("handoff/handoff-sent", {
      provider,
      websiteLabel: "Veteran Services",
      handoffType: "mid",
      sharedSummary: { name: display, email: p.email || "", phone: p.phone || "" },
      sentTo: VALOUR_TO,
      sentFrom: VALOUR_FROM,
      sendError: e?.message || "We could not send the email right now. Check SMTP settings and try again."
    })
  }
})

// Warm handoff step 1: choose what to share
router.get("/handoff/:providerId/share", requireAuth, (req, res) => {
  const provider = getProviderById(req.params.providerId)
  if (!provider) return res.redirect("/help")

  const defaults = ["shareEmail", "sharePhone"]

  return res.render("handoff/handoff-warm", {
    provider,
    websiteLabel: "Veteran Services",
    selected: defaults,
    errors: {},
    errorList: []
  })
})

// Warm handoff step 2: validate selection + send email (human-readable, no JSON)
router.post("/handoff/:providerId/warm", requireAuth, async (req, res) => {
  const provider = getProviderById(req.params.providerId)
  if (!provider) return res.redirect("/help")

  const p = req.session.data.profile || {}
  const display = getVeteranDisplayName(p)

  const selected = Array.isArray(req.body.share) ? req.body.share : req.body.share ? [req.body.share] : []

  const shareEmail = selected.includes("shareEmail")
  const sharePhone = selected.includes("sharePhone")

  const errors = {}
  if (!shareEmail && !sharePhone) {
    errors.share = "Select at least one way for the provider to contact you (email or phone)"
  }

  const errorList = Object.entries(errors).map(([key, text]) => {
    const hrefMap = { share: "#share" }
    return { text, href: hrefMap[key] || "#handoffShareForm" }
  })

  if (errorList.length) {
    return res.status(400).render("handoff/handoff-warm", {
      provider,
      websiteLabel: "Veteran Services",
      values: p,
      selected,
      errors,
      errorList
    })
  }

  // Build “Further details” (only include fields user selected)
  const furtherDetails = []

  if (selected.includes("sharePostcode") && (p.homePostcode || "").trim()) {
    furtherDetails.push(`Home postcode: ${(p.homePostcode || "").trim()}`)
  }
  if (selected.includes("shareServiceNumber") && (p.serviceNumber || "").trim()) {
    furtherDetails.push(`Service number: ${(p.serviceNumber || "").trim()}`)
  }
  if (selected.includes("shareYearsServed") && (p.yearsServed || "").trim()) {
    furtherDetails.push(`Years served: ${(p.yearsServed || "").trim()}`)
  }
  if (selected.includes("shareBranchService") && (p.branchService || "").trim()) {
    furtherDetails.push(`Branch / service: ${(p.branchService || "").trim()}`)
  }
  if (selected.includes("shareContactPrefs") && Array.isArray(p.contactPrefs) && p.contactPrefs.length) {
    furtherDetails.push(`Contact preferences: ${p.contactPrefs.join(", ")}`)
  }
  
  const additionalInfo = (p.supportNeeds?.additionalInfo || "").trim()
  if (selected.includes("shareAdditionalInfo") && additionalInfo) {
    furtherDetails.push(`Additional info: ${additionalInfo}`)
  }

  const subject = `VALOUR handoff (warm) – ${display}`

  const text = `Hello,

${display} is trying to contact you through VALOUR.

Contact details:
Name: ${display}
${shareEmail ? `Email: ${p.email || ""}` : ""}
${sharePhone ? `Phone: ${p.phone || ""}` : ""}

${furtherDetails.length ? `Further details:\n${furtherDetails.map((l) => `- ${l}`).join("\n")}\n` : ""}

Please contact them directly.

Note: Email is not a secure channel. Please avoid sharing sensitive personal information by email.

Sent via VALOUR (prototype).`

  try {
    await sendValourEmail({ subject, text })

    return res.render("handoff/handoff-sent", {
      provider,
      websiteLabel: "Veteran Services",
      handoffType: "warm",
      sharedSummary: {
        name: display,
        email: shareEmail ? p.email || "" : null,
        phone: sharePhone ? p.phone || "" : null
      },
      furtherDetails,
      sentTo: VALOUR_TO,
      sentFrom: VALOUR_FROM
    })
  } catch (e) {
    return res.status(500).render("handoff/handoff-sent", {
      provider,
      websiteLabel: "Veteran Services",
      handoffType: "warm",
      sharedSummary: {
        name: display,
        email: shareEmail ? p.email || "" : null,
        phone: sharePhone ? p.phone || "" : null
      },
      furtherDetails,
      sentTo: VALOUR_TO,
      sentFrom: VALOUR_FROM,
      sendError: e?.message || "We could not send the email right now. Check SMTP settings and try again."
    })
  }
})

// -----------------------------------------------------------------------------
// Debug
// -----------------------------------------------------------------------------

router.get("/debug", (req, res) => {
  return res.json({
    directoryCount: Array.isArray(directoryData) ? directoryData.length : null,
    auth: req.session.data?.auth || null,
    profile: req.session.data?.profile || null
  })
})

module.exports = router
