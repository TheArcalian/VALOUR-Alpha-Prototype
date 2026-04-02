//
// For guidance on how to add JavaScript see:
// https://prototype-kit.service.gov.uk/docs/adding-css-javascript-and-images
//

window.GOVUKPrototypeKit.documentReady(() => {
  // ============================================================
  // Shared utilities
  // ============================================================

  const milesBetween = (aLat, aLng, bLat, bLng) => {
    const R = 3958.8
    const toRad = (d) => (d * Math.PI) / 180
    const dLat = toRad(bLat - aLat)
    const dLng = toRad(bLng - aLng)
    const lat1 = toRad(aLat)
    const lat2 = toRad(bLat)
    const sinDLat = Math.sin(dLat / 2)
    const sinDLng = Math.sin(dLng / 2)
    const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng
    return 2 * R * Math.asin(Math.sqrt(h))
  }

  const normalisePostcode = (pc) => String(pc || "").trim().replace(/\s+/g, "").toUpperCase()

  const looksLikeUkPostcode = (raw) => {
    const v = String(raw || "").trim().toUpperCase()
    // Not perfect, but good enough to decide whether to try postcodes.io first
    return /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/.test(v)
  }

  const slugifyType = (s) =>
    String(s || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")

  // Help page serviceType select values (slugs) -> taxonomy keys (human labels)
  const SERVICE_TYPE_VALUE_TO_KEY = {
    health: "Health",
    finance: "Finance",
    "employment-education": "Employment, education and training",
    housing: "Housing",
    "families-children": "Families and children",
    "community-social": "Community and social",
    "legal-justice": "Legal and justice"
  }

  const SERVICE_TYPE_KEY_TO_VALUE = Object.entries(SERVICE_TYPE_VALUE_TO_KEY)
  .reduce((acc, [value, key]) => {
    acc[key] = value
    return acc
  }, {})

  /**
   * Geocode a UK location from either:
   * - a postcode (via postcodes.io)
   * - a town/city (via OpenStreetMap Nominatim)
   */
  const geocodeUkLocation = async (input) => {
    const raw = String(input || "").trim()
    if (!raw) throw new Error("Enter a postcode or town.")

    // 1) Postcodes.io first if it looks like a postcode, otherwise still try (cheap + accurate)
    try {
      const pc = normalisePostcode(raw)
      if (looksLikeUkPostcode(raw) || pc.length >= 5) {
        const url = `https://api.postcodes.io/postcodes/${encodeURIComponent(pc)}`
        const res = await fetch(url)
        const data = await res.json()

        if (res.ok && data.status === 200 && data.result) {
          return {
            lat: data.result.latitude,
            lng: data.result.longitude,
            formatted: data.result.postcode
          }
        }
      }
    } catch (e) {
      // Ignore and fall through to town search
    }

    // 2) Town/city lookup (UK only) via Nominatim
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=gb&q=${encodeURIComponent(
      raw
    )}`

    const res2 = await fetch(nominatimUrl, { headers: { Accept: "application/json" } })
    const places = await res2.json()

    if (!Array.isArray(places) || places.length === 0) {
      throw new Error("Enter a valid UK postcode or town.")
    }

    const place = places[0]
    const label = String(place.display_name || raw)
      .split(",")
      .slice(0, 2)
      .join(",")
      .trim()

    return {
      lat: Number(place.lat),
      lng: Number(place.lon),
      formatted: label || raw
    }
  }

  // ============================================================
  // Sliders: show value next to label
  // ============================================================
  const initRadiusSliders = () => {
    const bindRadiusSliderLabel = (slider) => {
      const outId = slider.getAttribute("data-radius-output")
      if (!outId) return
      const out = document.getElementById(outId)
      if (!out) return

      const update = () => {
        const val = Number(slider.value)
        out.textContent = val >= 100 ? "100+" : String(val)
      }

      slider.addEventListener("input", update)
      update()
    }

    document.querySelectorAll("input[type='range'][data-radius-output]").forEach(bindRadiusSliderLabel)
  }

  // ============================================================
  // HOME PAGE: Map + postcode/town search (Leaflet)
  // Only runs if #valourMap exists
  // ============================================================
  const initHomeMap = () => {
    const mapEl = document.getElementById("valourMap")
    if (!mapEl) return

    const errorEl = document.getElementById("valourSearchError")
    if (typeof window.L === "undefined") {
      if (errorEl) {
        errorEl.textContent = "Map library did not load. Check Leaflet is included in layouts/main.html."
        errorEl.hidden = false
      }
      return
    }

    const postcodeEl = document.getElementById("postcode")
    const radiusEl = document.getElementById("radius")
    const btnSearch = document.getElementById("valourSearchBtn")
    const btnClear = document.getElementById("valourClearBtn")
    const resultsEl = document.getElementById("valourResults")

    const SUPPORT_LOCATIONS = Array.isArray(window.__VALOUR_CENTRES__) ? window.__VALOUR_CENTRES__ : []

    const showError = (msg) => {
      if (!errorEl) return
      errorEl.textContent = msg
      errorEl.hidden = false
    }

    const clearError = () => {
      if (!errorEl) return
      errorEl.textContent = ""
      errorEl.hidden = true
    }

    const renderResults = (items, locationLabel) => {
      if (!resultsEl) return
      resultsEl.innerHTML = ""

      const hintLi = document.createElement("li")
      hintLi.className = "govuk-hint"
      hintLi.textContent = locationLabel
        ? `Showing ${items.length} Valour centres near ${locationLabel}.`
        : `Showing ${items.length} Valour centres.`
      resultsEl.appendChild(hintLi)

      if (!items.length) {
        const emptyLi = document.createElement("li")
        emptyLi.className = "govuk-body"
        emptyLi.textContent = "No Valour centres found within that radius."
        resultsEl.appendChild(emptyLi)
        return
      }

      items.forEach((item) => {
        const distanceLine = item.distance != null ? `${item.distance.toFixed(1)} miles away` : ""

        const contactBits = []
        if (item.address) contactBits.push(`<div><strong>Address:</strong> ${item.address}</div>`)
        if (item.phone) contactBits.push(`<div><strong>Phone:</strong> ${item.phone}</div>`)
        if (item.email) contactBits.push(`<div><strong>Email:</strong> ${item.email}</div>`)
        if (item.openingHours) contactBits.push(`<div><strong>Opening hours:</strong> ${item.openingHours}</div>`)

        const bookLink = item.appointmentUrl
          ? `<p class="govuk-body"><a class="govuk-link" href="${item.appointmentUrl}">Book an appointment</a></p>`
          : ""

        const li = document.createElement("li")
        li.innerHTML = `
          <div class="help-result">
            <h3 class="govuk-heading-s help-result__title">${item.name}</h3>
            ${distanceLine ? `<p class="govuk-body help-result__meta">${distanceLine}</p>` : ""}

            <details class="govuk-details" data-module="govuk-details">
              <summary class="govuk-details__summary">
                <span class="govuk-details__summary-text">More information</span>
              </summary>
              <div class="govuk-details__text">
                ${contactBits.length ? `<div class="govuk-body">${contactBits.join("")}</div>` : ""}
                ${bookLink}
              </div>
            </details>
          </div>
        `
        resultsEl.appendChild(li)
      })
    }

    const map = L.map("valourMap", { scrollWheelZoom: false }).setView([54.5, -3.0], 5)
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: "&copy; OpenStreetMap contributors"
    }).addTo(map)

    let locationMarker = null
    let radiusCircle = null
    const markersLayer = L.layerGroup().addTo(map)

    const renderCentres = (items) => {
      markersLayer.clearLayers()
      items.forEach((loc) => {
        L.marker([loc.lat, loc.lng]).addTo(markersLayer).bindPopup(`<strong>${loc.name}</strong>`)
      })
    }

    // Default state
    renderCentres(SUPPORT_LOCATIONS)
    renderResults(SUPPORT_LOCATIONS, null)

    const clearMap = () => {
      clearError()

      if (resultsEl) {
        resultsEl.innerHTML = `<li class="govuk-hint">Enter a postcode or town and search to see results.</li>`
      }

      if (locationMarker) {
        map.removeLayer(locationMarker)
        locationMarker = null
      }
      if (radiusCircle) {
        map.removeLayer(radiusCircle)
        radiusCircle = null
      }

      renderCentres(SUPPORT_LOCATIONS)
      map.setView([54.5, -3.0], 5)
      renderResults(SUPPORT_LOCATIONS, null)
    }

    if (btnSearch) {
      btnSearch.addEventListener("click", async () => {
        clearError()

        const locationInput = (postcodeEl ? postcodeEl.value : "") || ""
        if (!locationInput.trim()) return showError("Enter a postcode or town.")

        const radiusMiles = Number((radiusEl ? radiusEl.value : "") || 50)

        try {
          btnSearch.disabled = true
          btnSearch.textContent = "Searching…"

          const { lat, lng, formatted } = await geocodeUkLocation(locationInput)

          if (locationMarker) map.removeLayer(locationMarker)
          if (radiusCircle) map.removeLayer(radiusCircle)

          locationMarker = L.marker([lat, lng]).addTo(map).bindPopup(`Location: ${formatted}`)
          radiusCircle = L.circle([lat, lng], { radius: radiusMiles * 1609.344 }).addTo(map)

          map.fitBounds(radiusCircle.getBounds(), { padding: [20, 20] })

          const within = SUPPORT_LOCATIONS
            .map((loc) => ({ ...loc, distance: milesBetween(lat, lng, loc.lat, loc.lng) }))
            .filter((loc) => loc.distance <= radiusMiles)
            .sort((a, b) => a.distance - b.distance)

          markersLayer.clearLayers()
          within.forEach((loc) => {
            L.marker([loc.lat, loc.lng])
              .addTo(markersLayer)
              .bindPopup(`<strong>${loc.name}</strong><br>${loc.distance.toFixed(1)} miles`)
          })

          renderResults(within, formatted)
        } catch (e) {
          showError((e && e.message) || "Something went wrong. Try again.")
        } finally {
          btnSearch.disabled = false
          btnSearch.textContent = "Search"
        }
      })
    }

    if (btnClear) {
      btnClear.addEventListener("click", () => {
        if (postcodeEl) postcodeEl.value = ""
        if (radiusEl) radiusEl.value = "50"

        const outId = radiusEl ? radiusEl.getAttribute("data-radius-output") : null
        if (outId) {
          const out = document.getElementById(outId)
          if (out) out.textContent = "50"
        }

        clearMap()
      })
    }
  }

  // ============================================================
  // HELP PAGE: Filtering + List/Map views
  // Only runs if #helpResults exists
  // ============================================================
  const initHelpPage = () => {
    const helpResultsEl = document.getElementById("helpResults")
    if (!helpResultsEl) return

    const serviceTypeEl = document.getElementById("serviceType")
    const subAreaEl = document.getElementById("helpSubArea")
    const locationEl = document.getElementById("helpLocation")
    const radiusEl = document.getElementById("helpRadius")
    const btnSearch = document.getElementById("helpSearchBtn")
    const btnClear = document.getElementById("helpClearBtn")
    const errorEl = document.getElementById("helpError")
    const hintEl = document.getElementById("helpResultsHint")

    const viewListBtn = document.getElementById("viewListBtn")
    const viewMapBtn = document.getElementById("viewMapBtn")
    const helpViewList = document.getElementById("helpViewList")
    const helpViewMap = document.getElementById("helpViewMap")

    const showError = (msg) => {
      if (!errorEl) return
      errorEl.textContent = msg
      errorEl.hidden = false
    }

    const clearError = () => {
      if (!errorEl) return
      errorEl.textContent = ""
      errorEl.hidden = true
    }

    const getProviderType = () => {
      const checked = document.querySelector("input[name='providerType']:checked")
      return checked ? checked.value : ""
    }

    // Provider type info ("i" buttons)
    const providerInfoEl = document.getElementById("providerInfo")
    const providerInfoButtons = document.querySelectorAll("[data-valour-provider-info]")

    const PROVIDER_INFO_COPY = {
      statutory:
        "Statutory organisations are public services (for example the NHS, local councils or other government bodies).",
      "non-statutory":
        "Non-statutory organisations are independent providers (for example charities, community groups or other non-government organisations)."
    }

    let providerInfoOpenFor = null

    const closeProviderInfo = () => {
      providerInfoOpenFor = null
      if (providerInfoEl) {
        providerInfoEl.textContent = ""
        providerInfoEl.hidden = true
      }
      providerInfoButtons.forEach((b) => b.setAttribute("aria-expanded", "false"))
    }

    const openProviderInfo = (key, btn) => {
      providerInfoOpenFor = key
      if (providerInfoEl) {
        providerInfoEl.textContent = PROVIDER_INFO_COPY[key] || ""
        providerInfoEl.hidden = false
      }
      providerInfoButtons.forEach((b) => b.setAttribute("aria-expanded", b === btn ? "true" : "false"))
    }

    providerInfoButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-valour-provider-info")
        if (!key) return

        if (providerInfoOpenFor === key) closeProviderInfo()
        else openProviderInfo(key, btn)
      })
    })

    // Directory dataset + taxonomy (page context)
    const DIRECTORY = Array.isArray(window.__VALOUR_SERVICES__) ? window.__VALOUR_SERVICES__ : []
    const TAXONOMY = window.__VALOUR_TAXONOMY__ || {}

    // ----------------------------
    // Tailored vs all-services mode (signed-in users)
    // ----------------------------
    const profileSupport = window.__VALOUR_PROFILE_SUPPORT__ || {}

    const helpModeToggle = document.getElementById("helpModeToggle")
    const useProfileBtn = document.getElementById("useProfileFiltersBtn")
    const useAllBtn = document.getElementById("useAllServicesBtn")

    const hasProfileFilters = Boolean(
      window.__VALOUR_SIGNED_IN__ &&
        profileSupport &&
        profileSupport.completed &&
        profileSupport.selected &&
        Object.keys(profileSupport.selected).length
    )

    let helpMode = "all" // "profile" or "all"

    const setHelpMode = (mode) => {
      helpMode = mode === "profile" ? "profile" : "all"
      if (useProfileBtn) useProfileBtn.setAttribute("aria-pressed", helpMode === "profile" ? "true" : "false")
      if (useAllBtn) useAllBtn.setAttribute("aria-pressed", helpMode === "all" ? "true" : "false")
    }

    const getSelectedProfileFilters = () => {
      const selected = profileSupport && profileSupport.selected ? profileSupport.selected : {}

      const serviceTypes = Object.keys(selected)
        .filter((k) => selected[k] && selected[k].needHelp)
        // Convert profile keys (human labels) to canonical select values
        .map((k) => SERVICE_TYPE_KEY_TO_VALUE[k] || slugifyType(k))

      const subAreas = []
      Object.keys(selected).forEach((k) => {
        if (!selected[k] || !selected[k].needHelp) return
        const subs = Array.isArray(selected[k].subAreas) ? selected[k].subAreas : []
        subs.forEach((s) => subAreas.push(s))
      })

      return { serviceTypes, subAreas }
    }

    const applyProfileFilters = (items) => {
      if (!Array.isArray(items)) return []
      if (!window.__VALOUR_SIGNED_IN__ || helpMode !== "profile" || !hasProfileFilters) return items

      const { serviceTypes, subAreas } = getSelectedProfileFilters()
      if (!serviceTypes.length && !subAreas.length) return items

      return items.filter((s) => {
        if (s && s.alwaysShow) return true

        const serviceTypeSlug = slugifyType(s.serviceType)
        if (serviceTypes.length && !serviceTypes.includes(serviceTypeSlug)) return false

        if (subAreas.length && s.serviceSubArea && !subAreas.includes(s.serviceSubArea)) return false

        return true
      })
    }

    const getProfileKeyFromSlug = (slug) => {
      const selected = (profileSupport && profileSupport.selected) ? profileSupport.selected : {}

      // Preferred: map canonical value -> label key
      const key = SERVICE_TYPE_VALUE_TO_KEY[String(slug || "")]
      if (key && selected[key]) return key

      // Fallback: old behaviour (keeps prototype resilient)
      for (const k of Object.keys(selected)) {
        if (slugifyType(k) === slug) return k
      }
      return null
    }

    // ----------------------------
    // Rendering
    // ----------------------------
    const renderList = (items, locationLabel) => {
      helpResultsEl.innerHTML = ""
      const signedIn = !!window.__VALOUR_SIGNED_IN__

      if (!items.length) {
        helpResultsEl.innerHTML = `<p class="govuk-body">No services found for your filters.</p>`
        if (hintEl) hintEl.textContent = "Try changing your filters or increasing the radius."
        return
      }

      if (hintEl) {
        if (helpMode === "profile" && window.__VALOUR_SIGNED_IN__) {
          hintEl.textContent = `Showing ${items.length} services based on your profile.`
        } else {
          hintEl.textContent = locationLabel
            ? `Showing ${items.length} services near ${locationLabel}.`
            : `Showing ${items.length} services based on your filters.`
        }
      }

      const groupedItems = [
        {
          key: "statutory",
          title: "Statutory providers",
          items: items.filter((item) => item.providerType === "statutory")
        },
        {
          key: "non-statutory",
          title: "Non-statutory providers",
          items: items.filter((item) => item.providerType === "non-statutory")
        }
      ]

      const renderProviderSection = (group) => {
        if (!group.items.length) return

        helpResultsEl.insertAdjacentHTML(
          "beforeend",
          `
            <div class="help-results-section">
              <div class="help-results-section__heading">
                <h3 class="govuk-heading-s help-results-section__title">${group.title}</h3>
                <button
                  type="button"
                  class="valour-info-button"
                  data-valour-results-provider-info="${group.key}"
                  aria-controls="providerInfo-${group.key}"
                  aria-expanded="false"
                >
                  <span class="govuk-visually-hidden">What does ${group.title.toLowerCase()} mean?</span>
                  i
                </button>
              </div>
              <div id="providerInfo-${group.key}" class="govuk-hint help-results-section__info" hidden>
                ${PROVIDER_INFO_COPY[group.key] || ""}
              </div>
            </div>
          `
        )

        for (const item of group.items) {
          const contacts = []
          if (item.address) contacts.push(`<div><strong>Address:</strong> ${item.address}</div>`)
          if (item.phone) contacts.push(`<div><strong>Phone:</strong> ${item.phone}</div>`)
          if (item.email) contacts.push(`<div><strong>Email:</strong> ${item.email}</div>`)

          let actionLink = ""
          if (item.website) {
            if (item.disableHandoff) {
              actionLink = `<p class="govuk-body"><a class="govuk-link" href="${item.website}" target="_blank" rel="noopener noreferrer">Visit provider website</a></p>`
            } else if (signedIn) {
              actionLink = `<p class="govuk-body"><a class="govuk-link" href="/handoff/${encodeURIComponent(
                item.id
              )}">Contact this service</a></p>`
            } else {
              actionLink = `<p class="govuk-body"><a class="govuk-link" href="${item.website}" target="_blank" rel="noopener noreferrer">Visit provider website</a></p>`
            }
          }

          helpResultsEl.insertAdjacentHTML(
            "beforeend",
            `
              <div class="help-result">
                <h3 class="govuk-heading-s help-result__title">${item.name}</h3>
                <p class="govuk-body help-result__meta">
                  ${item.distance != null ? `${item.distance.toFixed(1)} miles away` : ""}
                </p>

                <details class="govuk-details" data-module="govuk-details">
                  <summary class="govuk-details__summary">
                    <span class="govuk-details__summary-text">More information</span>
                  </summary>
                  <div class="govuk-details__text">
                    <p class="govuk-body">${item.description || ""}</p>
                    ${contacts.length ? `<div class="govuk-body">${contacts.join("")}</div>` : ""}
                    ${actionLink}
                  </div>
                </details>
              </div>
            `
          )
        }
      }

      for (const group of groupedItems) {
        renderProviderSection(group)
      }
    }

    helpResultsEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-valour-results-provider-info]")
      if (!btn) return

      const key = btn.getAttribute("data-valour-results-provider-info")
      const panel = document.getElementById(`providerInfo-${key}`)
      if (!panel) return

      const expanded = btn.getAttribute("aria-expanded") === "true"
      btn.setAttribute("aria-expanded", expanded ? "false" : "true")
      panel.hidden = expanded
    })

    // ----------------------------
    // Help map view (Leaflet)
    // ----------------------------
    const helpMapEl = document.getElementById("helpMap")
    let helpMap = null
    let helpMarkers = null
    let helpLocationMarker = null
    let helpRadiusCircle = null

    // Remember last bounds so we can apply them when the map is visible
    let helpLastBounds = null

    const ensureHelpMap = () => {
      if (!helpMapEl) return false
      if (typeof window.L === "undefined") return false
      if (helpMap) return true

      helpMap = L.map("helpMap", { scrollWheelZoom: false }).setView([54.5, -3.0], 5)

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 18,
        attribution: "&copy; OpenStreetMap contributors"
      }).addTo(helpMap)

      helpMarkers = L.layerGroup().addTo(helpMap)
      return true
    }

    const renderHelpMap = (items, centre) => {
      if (!ensureHelpMap()) return

      helpMarkers.clearLayers()

      if (helpLocationMarker) {
        helpMap.removeLayer(helpLocationMarker)
        helpLocationMarker = null
      }
      if (helpRadiusCircle) {
        helpMap.removeLayer(helpRadiusCircle)
        helpRadiusCircle = null
      }

      items.forEach((s) => {
        if (s.lat == null || s.lng == null) return

        const contactHref = `/handoff/${encodeURIComponent(s.id)}`
        const distanceLine = s.distance != null ? `<br>${s.distance.toFixed(1)} miles` : ""

        L.marker([s.lat, s.lng])
          .addTo(helpMarkers)
          .bindPopup(
            `<strong>${s.name}</strong>${distanceLine}<br><a class="govuk-link" href="${contactHref}">Contact this service</a>`
          )
      })

      helpLastBounds = null

      if (centre && centre.lat && centre.lng) {
        const radiusMiles = Number((radiusEl ? radiusEl.value : "") || 50)

        helpLocationMarker = L.marker([centre.lat, centre.lng])
          .addTo(helpMap)
          .bindPopup(`Location: ${centre.formatted}`)

        helpRadiusCircle = L.circle([centre.lat, centre.lng], { radius: radiusMiles * 1609.344 }).addTo(helpMap)

        helpLastBounds = helpRadiusCircle.getBounds()
      }

      const mapIsVisible = helpViewMap && helpViewMap.hidden === false
      if (!mapIsVisible) return

      if (helpLastBounds) {
        helpMap.fitBounds(helpLastBounds, { padding: [20, 20], maxZoom: 12 })
      } else {
        helpMap.setView([54.5, -3.0], 5)
      }

      window.setTimeout(() => helpMap.invalidateSize(true), 0)
    }

    // ----------------------------
    // List/Map toggle
    // ----------------------------
    const setHelpView = (view) => {
      const isMap = view === "map"
      if (helpViewList) helpViewList.hidden = isMap
      if (helpViewMap) helpViewMap.hidden = !isMap

      if (viewListBtn) viewListBtn.setAttribute("aria-pressed", isMap ? "false" : "true")
      if (viewMapBtn) viewMapBtn.setAttribute("aria-pressed", isMap ? "true" : "false")

      if (isMap && helpMap) {
        window.setTimeout(() => {
          helpMap.invalidateSize(true)
          if (helpLastBounds) helpMap.fitBounds(helpLastBounds, { padding: [20, 20], maxZoom: 12 })
        }, 0)
      }
    }

    if (viewListBtn) {
      viewListBtn.addEventListener("click", (e) => {
        e.preventDefault()
        setHelpView("list")
      })
    }

    if (viewMapBtn) {
      viewMapBtn.addEventListener("click", (e) => {
        e.preventDefault()
        setHelpView("map")
      })
    }

    // ----------------------------
    // Initial render (no location)
    // ----------------------------
    const renderInitial = () => {
      clearError()

      const providerType = getProviderType()
      const serviceType = (serviceTypeEl ? serviceTypeEl.value : "") || ""
      const subArea = (subAreaEl ? subAreaEl.value : "") || ""

      let results = applyProfileFilters(DIRECTORY)
        .filter((s) => (serviceType ? s.serviceType === serviceType : true))
        .filter((s) => (subArea ? s.serviceSubArea === subArea : true))
        .filter((s) => (providerType ? s.providerType === providerType : true))
        .map((s) => ({ ...s, distance: null }))

      results.sort((a, b) => a.name.localeCompare(b.name))

      renderList(results, null)
      renderHelpMap(results, null)
    }

    // ----------------------------
    // Help mode toggle (signed-in users)
    // Default is always "all services".
    // ----------------------------
    if (helpModeToggle && window.__VALOUR_SIGNED_IN__) {
      helpModeToggle.hidden = false
    }

    const originalServiceTypeOptionsHTML = serviceTypeEl ? serviceTypeEl.innerHTML : ""
    const PROFILE_POSTCODE = String(window.__VALOUR_PROFILE_POSTCODE__ || "").trim()

    const setProviderTypeAll = () => {
      const allRadio = document.getElementById("provider-all")
      if (allRadio) allRadio.checked = true
    }

    const updateTailoredServiceTypeOptions = () => {
      if (!serviceTypeEl) return

      const selected = profileSupport && profileSupport.selected ? profileSupport.selected : {}
      const allowedKeys = Object.keys(selected).filter((k) => selected[k] && selected[k].needHelp)

      const allowedValues = allowedKeys.map((k) => SERVICE_TYPE_KEY_TO_VALUE[k] || slugifyType(k))

      const labelByValue = {}
      const tmp = document.createElement("select")
      tmp.innerHTML = originalServiceTypeOptionsHTML
      Array.prototype.forEach.call(tmp.options, (opt) => {
        labelByValue[String(opt.value || "")] = opt.textContent
      })

      let html = '<option value="">All selected service types</option>'
      allowedValues.forEach((value) => {
        const label = labelByValue[value] || value
        html += `<option value="${value}">${label}</option>`
      })

      serviceTypeEl.innerHTML = html

      if (serviceTypeEl.value && !allowedValues.includes(serviceTypeEl.value)) {
        serviceTypeEl.value = ""
      }
    }


    const updateAllServiceTypeOptions = () => {
      if (!serviceTypeEl) return
      const current = serviceTypeEl.value
      serviceTypeEl.innerHTML = originalServiceTypeOptionsHTML
      if (current) serviceTypeEl.value = current
    }

    const populateSubAreasForMode = () => {
      if (!subAreaEl) return

      // Base reset
      subAreaEl.innerHTML = '<option value="">All sub-areas</option>'

      if (!serviceTypeEl) {
        subAreaEl.disabled = true
        return
      }

      const rawType = String(serviceTypeEl.value || "").trim()

      // Tailored mode: only show selected sub-areas for chosen service type
      if (window.__VALOUR_SIGNED_IN__ && helpMode === "profile" && hasProfileFilters) {
        if (!rawType) {
          subAreaEl.disabled = true
          return
        }

        const selected = profileSupport && profileSupport.selected ? profileSupport.selected : {}
        const profileKey = getProfileKeyFromSlug(rawType)

        let subs = []
        if (
          profileKey &&
          selected[profileKey] &&
          selected[profileKey].needHelp &&
          Array.isArray(selected[profileKey].subAreas)
        ) {
          subs = selected[profileKey].subAreas
        }

        if (!subs.length) {
          subAreaEl.disabled = true
          return
        }

        // De-dupe while preserving order
        const seen = {}
        subs.forEach((label) => {
          const key = String(label)
          if (seen[key]) return
          seen[key] = true

          const opt = document.createElement("option")
          opt.value = label
          opt.textContent = label
          subAreaEl.appendChild(opt)
        })

        subAreaEl.disabled = false
        return
      }

      // All-services mode: use taxonomy (rawType is slug like "housing")
      const taxonomyKey = SERVICE_TYPE_VALUE_TO_KEY[rawType] || rawType
      const subs = Array.isArray(TAXONOMY[taxonomyKey]) ? TAXONOMY[taxonomyKey] : []

      if (!rawType || subs.length === 0) {
        subAreaEl.disabled = true
        return
      }

      subs.forEach((label) => {
        const opt = document.createElement("option")
        opt.value = label
        opt.textContent = label
        subAreaEl.appendChild(opt)
      })

      subAreaEl.disabled = false
    }

    const populateSubAreas = populateSubAreasForMode

    if (serviceTypeEl) {
      serviceTypeEl.addEventListener("change", () => {
        if (subAreaEl) subAreaEl.value = ""
        populateSubAreas()
      })
    }

    // Apply pre-population from home tiles (?serviceType=...)
    const qs = new URLSearchParams(window.location.search || "")
    const preServiceType = String(qs.get("serviceType") || "").trim()

    setHelpMode("all")

    if (preServiceType && serviceTypeEl) {
      serviceTypeEl.value = preServiceType
    }

    populateSubAreas()

    if (useAllBtn) {
      useAllBtn.addEventListener("click", () => {
        setHelpMode("all")
        updateAllServiceTypeOptions()
        populateSubAreas()
        renderInitial()
      })
    }

    const doSearch = async () => {
      clearError()

      const locationRaw = ((locationEl ? locationEl.value : "") || "").trim()
      const radiusMiles = Number((radiusEl ? radiusEl.value : "") || 50)
      const providerType = getProviderType()
      const serviceType = (serviceTypeEl ? serviceTypeEl.value : "") || ""
      const subArea = (subAreaEl ? subAreaEl.value : "") || ""

      if (btnSearch) {
        btnSearch.disabled = true
        btnSearch.textContent = "Searching…"
      }

      try {
        let results = applyProfileFilters(DIRECTORY)
          .filter((s) => (serviceType ? s.serviceType === serviceType : true))
          .filter((s) => (subArea ? s.serviceSubArea === subArea : true))
          .filter((s) => (providerType ? s.providerType === providerType : true))

        // No location => show filtered results, no distance/radius cutdown
        if (!locationRaw) {
          results = results.map((s) => ({ ...s, distance: null }))
          results.sort((a, b) => a.name.localeCompare(b.name))
          renderList(results, null)
          renderHelpMap(results, null)
          return
        }

        // Location provided => distance + radius filter
        const { lat, lng, formatted } = await geocodeUkLocation(locationRaw)

        results = results
          .filter((s) => s.lat != null && s.lng != null)
          .map((s) => ({ ...s, distance: milesBetween(lat, lng, s.lat, s.lng) }))
          .filter((s) => s.distance <= radiusMiles)
          .sort((a, b) => a.distance - b.distance)

        renderList(results, formatted)
        renderHelpMap(results, { lat, lng, formatted })
      } catch (e) {
        showError((e && e.message) || "Something went wrong. Try again.")
      } finally {
        if (btnSearch) {
          btnSearch.disabled = false
          btnSearch.textContent = "Search"
        }
      }
    }

    if (useProfileBtn) {
      useProfileBtn.addEventListener("click", () => {
        if (!hasProfileFilters) {
          window.location.href = "/profile/support-needs/start"
          return
        }

        setHelpMode("profile")

        updateTailoredServiceTypeOptions()
        if (serviceTypeEl) serviceTypeEl.value = ""
        if (subAreaEl) {
          subAreaEl.value = ""
          subAreaEl.disabled = true
          subAreaEl.innerHTML = '<option value="">All sub-areas</option>'
        }

        populateSubAreas()

        // Auto-fill postcode + radius (100 miles) and reset provider type to All
        if (locationEl && PROFILE_POSTCODE) locationEl.value = PROFILE_POSTCODE
        if (radiusEl) {
          radiusEl.value = "100"
          const outId = radiusEl.getAttribute("data-radius-output")
          if (outId) {
            const outEl = document.getElementById(outId)
            if (outEl) outEl.textContent = "100+"
          }
        }

        setProviderTypeAll()
        doSearch()
      })
    }

    // Initial render (no location)
    renderInitial()

    if (btnSearch) btnSearch.addEventListener("click", doSearch)

    if (locationEl) {
      locationEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault()
          doSearch()
        }
      })
    }

    if (btnClear) {
      btnClear.addEventListener("click", () => {
        clearError()

        if (locationEl) locationEl.value = ""
        if (radiusEl) radiusEl.value = "50"
        if (serviceTypeEl) serviceTypeEl.value = ""
        if (subAreaEl) {
          subAreaEl.value = ""
          subAreaEl.disabled = true
          subAreaEl.innerHTML = '<option value="">All sub-areas</option>'
        }

        const outId = radiusEl ? radiusEl.getAttribute("data-radius-output") : null
        if (outId) {
          const out = document.getElementById(outId)
          if (out) out.textContent = "50"
        }

        const all = document.getElementById("provider-all")
        if (all) all.checked = true

        setHelpView("list")
        setHelpMode("all")
        updateAllServiceTypeOptions()
        populateSubAreas()
        renderInitial()
      })
    }
  }

  // ============================================================
  // PROFILE PAGE: View toggle (details vs support/preferences)
  // Only runs if #profileTabDetailsBtn exists
  // ============================================================
  const initProfileToggle = () => {
    const detailsBtn = document.getElementById("profileTabDetailsBtn")
    const supportBtn = document.getElementById("profileTabSupportBtn")
    const detailsView = document.getElementById("profileViewDetails")
    const supportView = document.getElementById("profileViewSupport")

    if (!detailsBtn || !supportBtn || !detailsView || !supportView) return

    const setTab = (tab) => {
      const showSupport = tab === "support"
      detailsView.hidden = showSupport
      supportView.hidden = !showSupport

      detailsBtn.setAttribute("aria-pressed", showSupport ? "false" : "true")
      supportBtn.setAttribute("aria-pressed", showSupport ? "true" : "false")
    }

    detailsBtn.addEventListener("click", (e) => {
      e.preventDefault()
      setTab("details")
    })

    supportBtn.addEventListener("click", (e) => {
      e.preventDefault()
      setTab("support")
    })

    const params = new URLSearchParams(window.location.search)
    if (params.get("tab") === "support" || params.get("supportNeedsSaved") === "1") {
      setTab("support")
    } else {
      setTab("details")
    }
  }

  // ============================================================
  // Login drawer
  // ============================================================
  const initLoginDrawer = () => {
    const triggers = document.querySelectorAll("[data-valour-profile-trigger]")
    const drawer = document.getElementById("valour-login-drawer")
    const overlay = document.querySelector("[data-valour-drawer-overlay]")
    if (!triggers.length || !drawer || !overlay) return

    const openClass = "valour-drawer--open"
    const bodyOpenClass = "valour-drawer-open"
    const transitionMs = 220
    let lastFocus = null

    const openDrawer = () => {
      lastFocus = document.activeElement

      overlay.hidden = false
      drawer.hidden = false

      requestAnimationFrame(() => {
        drawer.classList.add(openClass)
        document.body.classList.add(bodyOpenClass)
      })

      const preferredFocus =
        drawer.querySelector("#serviceNumber") ||
        drawer.querySelector('input[name="serviceNumber"]') ||
        drawer.querySelector('input[type="text"], input[type="email"], input, select, textarea')

      const fallbackFocus = drawer.querySelector(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      )

      const focusEl = preferredFocus || fallbackFocus
      if (focusEl) focusEl.focus()
    }

    const closeDrawer = () => {
      drawer.classList.remove(openClass)
      document.body.classList.remove(bodyOpenClass)

      window.setTimeout(() => {
        drawer.hidden = true
        overlay.hidden = true
        if (lastFocus && lastFocus.focus) lastFocus.focus()
      }, transitionMs)
    }

    triggers.forEach((trigger) => {
      trigger.addEventListener("click", (e) => {
        const href = trigger.getAttribute("href") || ""
        const isSignedOut = href === "/login"

        // Signed in: let the link behave normally (e.g. /profile)
        if (!isSignedOut) return

        // Signed out: open drawer instead of navigating
        e.preventDefault()
        openDrawer()
      })
    })

    overlay.addEventListener("click", closeDrawer)

    drawer.querySelectorAll("[data-valour-drawer-close]").forEach((btn) => {
      btn.addEventListener("click", closeDrawer)
    })

    document.addEventListener("keydown", (e) => {
      if (drawer.hidden) return
      if (e.key === "Escape") {
        e.preventDefault()
        closeDrawer()
      }
    })
  }

  // ============================================================
  // Initialise
  // ============================================================
  initRadiusSliders()
  initHomeMap()
  initHelpPage()
  initProfileToggle()
  initLoginDrawer()
})
