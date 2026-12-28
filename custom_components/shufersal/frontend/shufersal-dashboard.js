/**
 * Shufersal Online — Built-in Home Assistant Search & Barcode Scanner Card,
 * Compact RTL Live Cart Card, Dashboard Strategies & Status Badge (v1.2.2).
 *
 * Provides:
 *  - Custom card         `custom:shufersal-scanner-card` (Hebrew RTL live search, product images & barcode scanner)
 *  - Custom card         `custom:shufersal-cart-card` (Hebrew RTL live cart with thumbnails, links, attribution, qty controls & bulk delete)
 *  - Dashboard strategy  `custom:shufersal`  (Settings -> Dashboards -> Add -> Community dashboards)
 *  - View strategy       `custom:shufersal`  (Drop a Shufersal Shopping tab into any dashboard)
 *  - Section strategy    `custom:shufersal`  (Add Section -> Automatic -> Community sections, HA 2026.11+)
 *  - Status badge        `custom:shufersal-status-badge` (Single dynamic pill for Home view)
 *
 * Uses 100% native Home Assistant cards (version-gated for HA 2025.8–2026.12+)
 * and pure DOM APIs (zero HTML string injection, zero external CDN dependencies).
 */

const DOMAIN = "shufersal";
const DOCS_URL = "https://github.com/agrafi/ha-shufersal";
const SHUFERSAL_CART_URL = "https://www.shufersal.co.il/online/he/cart";
const SHUFERSAL_PRODUCT_URL_PREFIX = "https://www.shufersal.co.il/online/he/p/";
const DEFAULT_SCANNER_TITLE = "חיפוש והוספה לעגלת שופרסל";
const DEFAULT_CART_TITLE = "העגלה בשופרסל";
const ENTITY_ID_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const SAFE_NAV_PATH_RE = /^\/(?!\/)[^\s"'<>\\\x00-\x1f\x7f]*$/;
const SAFE_IMAGE_URL_RE = /^https:\/\/[^\s"'<>\\\x00-\x1f\x7f]+$/;
const NUMERIC_BARCODE_RE = /^\d{8,13}$/;
const HA_VERSION_RE = /^(\d{4})\.(\d{1,2})/;
const SCAN_COOLDOWN_MS = 2500;
const SEARCH_DEBOUNCE_MS = 350;
const CART_QTY_DEBOUNCE_MS = 350;
const ADD_BTN_SUCCESS_MS = 1200;
const SEARCH_RESULT_LIMIT = 20;
const BARCODE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"];

const BADGE_COLOR_VARS = {
  red: "var(--red-color, #db4437)",
  amber: "var(--amber-color, #ffa600)",
  blue: "var(--blue-color, #039be5)",
  green: "var(--green-color, #43a047)",
  "blue-grey": "var(--blue-grey-color, #607d8b)",
};

const BADGE_WATCH_ROLES = [
  "session_active",
  "has_active_order",
  "active_order",
  "cart_items",
  "cart_total",
];

const SCANNER_WATCH_ROLES = ["session_active", "cart_items", "cart_total"];

const KNOWN_ROLES = new Set([
  "shufersal_cart",
  "cart_total",
  "cart_savings",
  "cart_items",
  "active_order",
  "selected_delivery_slot",
  "last_scanned_product",
  "learned_products",
  "session_active",
  "has_active_order",
  "sync_shopping_list",
  "refresh_cart",
  "import_order_history",
]);

function isValidEntityId(id) {
  return typeof id === "string" && ENTITY_ID_RE.test(id);
}

function isSafeNavPath(path) {
  return typeof path === "string" && SAFE_NAV_PATH_RE.test(path);
}

function isSafeImageUrl(url) {
  return typeof url === "string" && SAFE_IMAGE_URL_RE.test(url.trim());
}

function isSafeHttpsUrl(url) {
  return typeof url === "string" && SAFE_IMAGE_URL_RE.test(url.trim());
}

function resolveProductUrl(productUrl, code) {
  if (typeof productUrl === "string" && productUrl.trim() !== "") {
    const trimmed = productUrl.trim();
    return isSafeHttpsUrl(trimmed) ? trimmed : null;
  }
  const cleanCode = cleanLabel(code, "");
  if (!cleanCode) return null;
  const candidate = `${SHUFERSAL_PRODUCT_URL_PREFIX}${encodeURIComponent(cleanCode)}`;
  return isSafeHttpsUrl(candidate) ? candidate : null;
}

function formatAttribution(addedBy, updatedBy) {
  const added = cleanLabel(addedBy, "");
  if (!added) return "";
  let updaters = [];
  if (Array.isArray(updatedBy)) {
    updaters = updatedBy.map((u) => cleanLabel(u, "")).filter(Boolean);
  } else if (typeof updatedBy === "string") {
    const single = cleanLabel(updatedBy, "");
    if (single) updaters = [single];
  }
  if (updaters.length > 0) {
    return `הוסיף: ${added} · עדכן: ${updaters.join(", ")}`;
  }
  return `הוסיף: ${added}`;
}

function isNumericBarcode(text) {
  return typeof text === "string" && NUMERIC_BARCODE_RE.test(text.trim());
}

function cleanLabel(text, fallback = "") {
  const s = String(text ?? "").replace(/[\x00-\x1f\x7f]/g, "").trim();
  return s || fallback;
}

function slugifyPath(raw, fallback = "shufersal") {
  const slug = cleanLabel(raw, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || fallback;
}

function parseShekelNumber(val) {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "string" && ["unknown", "unavailable", "none"].includes(val.toLowerCase())) {
    return null;
  }
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function formatShekels(val) {
  const num = parseShekelNumber(val);
  return num === null ? null : `₪${num.toFixed(2)}`;
}

function formatShekelsHe(val) {
  const num = parseShekelNumber(val);
  return num === null ? null : `${num.toFixed(2)} ₪`;
}

function sortSearchResults(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item && typeof item === "object")
    .slice()
    .sort((a, b) => Number(Boolean(b.previously_ordered)) - Number(Boolean(a.previously_ordered)));
}

function haAtLeast(hass, major, minor) {
  const ver = hass?.config?.version;
  if (typeof ver !== "string") return false;
  const m = ver.match(HA_VERSION_RE);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return y > major || (y === major && mo >= minor);
}

function detectCapabilities(hass) {
  return {
    tileGraphs: haAtLeast(hass, 2025, 9),
    shortcut: haAtLeast(hass, 2026, 5),
  };
}

function makeActionCard(caps, opts) {
  const {
    label,
    description,
    icon,
    color,
    tap_action,
    columns = 12,
    rows = 1,
    vertical = false,
    visibility,
  } = opts;
  const vis = visibility?.length ? { visibility } : {};
  if (caps.shortcut) {
    const useVert = vertical || columns < 6;
    const useRows = useVert ? Math.max(rows, 2) : rows;
    return {
      type: "shortcut",
      label,
      ...(description && !useVert ? { description } : {}),
      icon,
      color,
      ...(useVert ? { vertical: true } : {}),
      grid_options: { columns, rows: useRows },
      tap_action,
      ...vis,
    };
  }
  return {
    type: "button",
    name: label,
    icon,
    show_name: true,
    show_icon: true,
    grid_options: { columns, rows: Math.max(rows, 1) },
    tap_action,
    ...vis,
  };
}

function inferRole(entityId, entry, stateObj) {
  const tk = entry?.translation_key;
  if (typeof tk === "string" && KNOWN_ROLES.has(tk)) {
    return tk;
  }
  if (!isValidEntityId(entityId)) return null;
  const attrs = stateObj?.attributes || {};
  const domain = entityId.split(".", 1)[0];

  if (domain === "todo") {
    if (
      entityId === "todo.shufersal_cart" ||
      entityId.endsWith("_shufersal_cart") ||
      entityId.endsWith("_cart")
    ) {
      return "shufersal_cart";
    }
  }
  if (domain === "binary_sensor") {
    if (
      entityId.endsWith("_session_active") ||
      attrs.device_class === "connectivity" ||
      "session_valid" in attrs
    ) {
      return "session_active";
    }
    if (
      entityId.endsWith("_has_active_order") ||
      "order_id" in attrs ||
      "order_code" in attrs ||
      "active_count" in attrs
    ) {
      return "has_active_order";
    }
  }
  if (domain === "sensor") {
    if (entityId.endsWith("_cart_savings") || entityId.includes("savings")) {
      return "cart_savings";
    }
    if (entityId.endsWith("_cart_total") || attrs.device_class === "monetary") {
      return "cart_total";
    }
    if (
      entityId.endsWith("_cart_items") ||
      "items_count" in attrs ||
      "line_count" in attrs ||
      "lines" in attrs
    ) {
      return "cart_items";
    }
    if (
      entityId.endsWith("_active_order") ||
      "order_status" in attrs ||
      "order_code" in attrs ||
      "active_count" in attrs
    ) {
      return "active_order";
    }
    if (entityId.endsWith("_selected_delivery_slot") || entityId.endsWith("_delivery_slot")) {
      return "selected_delivery_slot";
    }
    if (
      entityId.endsWith("_last_scanned_product") ||
      entityId.endsWith("_last_scanned") ||
      "barcode" in attrs ||
      "destination" in attrs
    ) {
      return "last_scanned_product";
    }
    if (entityId.endsWith("_learned_products")) {
      return "learned_products";
    }
  }
  if (domain === "button") {
    if (entityId.endsWith("_sync_shopping_list") || entityId.endsWith("_sync_shopping_list_to_cart")) {
      return "sync_shopping_list";
    }
    if (entityId.endsWith("_refresh_cart")) return "refresh_cart";
    if (entityId.endsWith("_import_order_history")) return "import_order_history";
  }
  return null;
}

function discoverAccounts(hass) {
  const entities = hass?.entities || {};
  const devices = hass?.devices || {};
  const states = hass?.states || {};
  const byDevice = new Map();
  let hadUnresolved = false;

  for (const [key, entry] of Object.entries(entities)) {
    if (!entry || entry.platform !== DOMAIN) continue;
    if (entry.disabled_by || entry.hidden_by || entry.hidden) continue;
    const entityId = isValidEntityId(entry.entity_id) ? entry.entity_id : key;
    if (!isValidEntityId(entityId)) continue;

    const devId = String(entry.device_id || "default");
    if (!byDevice.has(devId)) {
      const dev = Object.hasOwn(devices, devId) ? devices[devId] : null;
      const devName = cleanLabel(dev?.name_by_user || dev?.name, "Shufersal");
      const entryId =
        dev?.primary_config_entry ||
        (Array.isArray(dev?.config_entries) ? dev.config_entries[0] : null) ||
        null;
      byDevice.set(devId, {
        deviceId: devId,
        entryId,
        name: devName,
        roles: {},
      });
    }
    const acct = byDevice.get(devId);
    const stateObj = Object.hasOwn(states, entityId) ? states[entityId] : undefined;
    const role = inferRole(entityId, entry, stateObj);
    if (!role) {
      if (!stateObj) hadUnresolved = true;
      continue;
    }
    acct.roles[role] = entityId;
  }

  const list = Array.from(byDevice.values()).filter((a) => Object.keys(a.roles).length > 0);
  list.sort((a, b) => a.name.localeCompare(b.name));
  list._hadUnresolved = hadUnresolved;
  return list;
}

const _discoveryCache = new WeakMap();

function discoverAccountsCached(hass) {
  const entities = hass?.entities;
  const devices = hass?.devices;
  if (!entities || typeof entities !== "object") {
    return discoverAccounts(hass);
  }
  const cached = _discoveryCache.get(entities);
  if (
    cached &&
    cached.devices === devices &&
    (!cached.list._hadUnresolved || cached.states === hass?.states)
  ) {
    return cached.list;
  }
  const list = discoverAccounts(hass);
  _discoveryCache.set(entities, { devices, states: hass?.states, list });
  return list;
}

function selectAccount(accounts, deviceId) {
  if (!accounts.length) return null;
  if (typeof deviceId === "string" && deviceId.trim()) {
    const found = accounts.find((a) => a.deviceId === deviceId.trim());
    if (found) return found;
  }
  return accounts[0];
}

function shouldRegenerateStrategy(oldHass, newHass) {
  if (!oldHass || !newHass) return true;
  if (oldHass.entities !== newHass.entities || oldHass.devices !== newHass.devices) return true;
  if (oldHass.config?.version !== newHass.config?.version) return true;
  if (oldHass.states === newHass.states) return false;

  const entities = newHass.entities || {};
  const oldStates = oldHass.states || {};
  const newStates = newHass.states || {};
  for (const [key, entry] of Object.entries(entities)) {
    if (!entry || entry.platform !== DOMAIN || entry.disabled_by || entry.hidden_by || entry.hidden) {
      continue;
    }
    const eid = entry.entity_id || key;
    if (!oldStates[eid] && newStates[eid]) return true;
  }
  return false;
}

async function callServiceWithResponse(hass, domain, service, serviceData = {}, returnResponse = true) {
  if (!hass) throw new Error("Home Assistant connection is not ready.");
  if (typeof hass.callWS === "function") {
    try {
      const res = await hass.callWS({
        type: "call_service",
        domain,
        service,
        service_data: serviceData,
        ...(returnResponse ? { return_response: true } : {}),
      });
      return res && typeof res === "object" && "response" in res ? res.response : res;
    } catch (err) {
      const code = err?.code;
      const msg = String(err?.message || "");
      const unsupported = code === "unknown_command" || msg.includes("return_response");
      if (unsupported && typeof hass.callService === "function") {
        const res = await hass.callService(domain, service, serviceData, undefined, true, returnResponse);
        return res && typeof res === "object" && "response" in res ? res.response : res;
      }
      throw err;
    }
  }
  if (typeof hass.callService === "function") {
    const res = await hass.callService(domain, service, serviceData, undefined, true, returnResponse);
    return res && typeof res === "object" && "response" in res ? res.response : res;
  }
  throw new Error("Home Assistant service API is unavailable.");
}

function buildEmptyViewBody() {
  return {
    type: "sections",
    max_columns: 2,
    sections: [
      {
        type: "grid",
        column_span: 2,
        cards: [
          {
            type: "heading",
            heading: "Shufersal Shopping",
            icon: "mdi:cart-outline",
            heading_style: "title",
          },
          {
            type: "markdown",
            content:
              "No Shufersal Online account was found yet.\n\nGo to **Settings → Devices & services → Add integration → Shufersal** to connect your account. This dashboard updates automatically once connected.",
            grid_options: { columns: 12, rows: "auto" },
          },
        ],
      },
    ],
  };
}

function buildAccountViewBody(account, caps) {
  const r = account.roles;
  const badges = [];
  if (r.cart_total) {
    badges.push({ type: "entity", entity: r.cart_total, name: "Cart Total", color: "green" });
  }
  if (r.cart_items) {
    badges.push({ type: "entity", entity: r.cart_items, name: "Cart Items", color: "blue" });
  }
  if (r.active_order) {
    const orderBadge = {
      type: "entity",
      entity: r.active_order,
      name: "Active Order",
      color: "indigo",
    };
    if (r.has_active_order) {
      orderBadge.visibility = [{ condition: "state", entity: r.has_active_order, state: "on" }];
    }
    badges.push(orderBadge);
  }
  if (r.session_active) {
    badges.push({ type: "entity", entity: r.session_active, name: "Session" });
  }

  const sections = [];

  // Conditional full-width Session Expired / Attention banner
  if (r.session_active) {
    const alertCards = [
      {
        type: "heading",
        heading: "Session Expired — Attention Required",
        icon: "mdi:alert-octagon-outline",
        heading_style: "title",
      },
      {
        type: "tile",
        entity: r.session_active,
        name: "Shufersal Session",
        color: "red",
        grid_options: { columns: 6, rows: 1 },
      },
      {
        type: "markdown",
        content:
          "Your Shufersal Online session expired. Open **Settings → Devices & services → Shufersal** to re-authenticate and resume live cart updates.",
        grid_options: { columns: 6, rows: "auto" },
      },
    ];
    sections.push({
      type: "grid",
      column_span: 3,
      background: true,
      visibility: [{ condition: "state", entity: r.session_active, state_not: "on" }],
      cards: alertCards,
    });
  }

  // Section 1: Search & Scan Card + Cart Total / Savings / Items tiles
  const scannerCards = [
    {
      type: "heading",
      heading: "Search & Scan",
      icon: "mdi:barcode-scan",
      heading_style: "title",
    },
    {
      type: "custom:shufersal-scanner-card",
      title: DEFAULT_SCANNER_TITLE,
      ...(account.deviceId && account.deviceId !== "default" ? { device_id: account.deviceId } : {}),
      grid_options: { columns: 12, rows: "auto" },
    },
  ];
  const statCount = [r.cart_total, r.cart_savings, r.cart_items].filter(Boolean).length;
  const statCols = statCount === 3 ? 4 : statCount === 2 ? 6 : 12;
  if (r.cart_total) {
    scannerCards.push({
      type: "tile",
      entity: r.cart_total,
      name: "Cart Total",
      color: "green",
      grid_options: { columns: statCols, rows: 1 },
    });
  }
  if (r.cart_savings) {
    scannerCards.push({
      type: "tile",
      entity: r.cart_savings,
      name: "Cart Savings",
      color: "teal",
      grid_options: { columns: statCols, rows: 1 },
    });
  }
  if (r.cart_items) {
    scannerCards.push({
      type: "tile",
      entity: r.cart_items,
      name: "Cart Items",
      color: "blue",
      grid_options: { columns: statCols, rows: 1 },
    });
  }
  sections.push({ type: "grid", background: true, cards: scannerCards });

  // Section 2: Live Shufersal Cart (custom:shufersal-cart-card) + Refresh Cart
  const cartCards = [
    {
      type: "heading",
      heading: "Live Shufersal Cart",
      icon: "mdi:cart",
      heading_style: "title",
      ...(r.cart_items
        ? { badges: [{ type: "entity", entity: r.cart_items, show_state: true, color: "blue" }] }
        : {}),
    },
  ];
  if (r.cart_items || r.shufersal_cart) {
    cartCards.push({
      type: "custom:shufersal-cart-card",
      title: DEFAULT_CART_TITLE,
      ...(r.cart_items ? { entity: r.cart_items } : {}),
      ...(account.deviceId && account.deviceId !== "default" ? { device_id: account.deviceId } : {}),
      grid_options: { columns: 12, rows: "auto" },
    });
  }
  if (r.refresh_cart) {
    cartCards.push(
      makeActionCard(caps, {
        label: "Refresh Cart",
        description: "Pull latest cart items & total",
        icon: "mdi:refresh",
        color: "blue-grey",
        columns: 12,
        rows: 1,
        tap_action: {
          action: "perform-action",
          perform_action: "button.press",
          target: { entity_id: r.refresh_cart },
        },
      })
    );
  }
  sections.push({ type: "grid", background: true, cards: cartCards });

  // Section 3: Orders & Delivery
  const orderCards = [
    {
      type: "heading",
      heading: "Orders & Delivery",
      icon: "mdi:truck-delivery-outline",
      heading_style: "title",
      ...(r.has_active_order
        ? { badges: [{ type: "entity", entity: r.has_active_order, show_state: false, color: "blue" }] }
        : {}),
    },
  ];
  if (r.active_order) {
    orderCards.push({
      type: "tile",
      entity: r.active_order,
      name: "Active Order",
      color: "blue",
      grid_options: { columns: 12, rows: 1 },
    });
  }
  if (r.selected_delivery_slot) {
    orderCards.push({
      type: "tile",
      entity: r.selected_delivery_slot,
      name: "Delivery Slot",
      color: "indigo",
      grid_options: { columns: 12, rows: 1 },
    });
  }
  if (r.learned_products) {
    orderCards.push({
      type: "tile",
      entity: r.learned_products,
      name: "Learned Products",
      color: "teal",
      grid_options: { columns: 12, rows: 1 },
    });
  }
  if (r.import_order_history) {
    orderCards.push(
      makeActionCard(caps, {
        label: "Import Order History",
        description: "Build personal barcode & favorites catalog",
        icon: "mdi:history",
        color: "amber",
        columns: 12,
        rows: 1,
        tap_action: {
          action: "perform-action",
          perform_action: "button.press",
          target: { entity_id: r.import_order_history },
        },
      })
    );
  }
  sections.push({ type: "grid", background: true, cards: orderCards });

  return {
    type: "sections",
    max_columns: 3,
    badges,
    sections,
  };
}

function buildCompactSection(account, config, caps) {
  if (!account) {
    return {
      type: "grid",
      cards: [
        { type: "heading", heading: "Shufersal Shopping", icon: "mdi:cart-outline", heading_style: "title" },
        {
          type: "markdown",
          content: "_No Shufersal Online account configured._",
          grid_options: { columns: 12, rows: "auto" },
        },
      ],
    };
  }
  const r = account.roles;
  const heading = {
    type: "heading",
    heading: cleanLabel(config?.title, account.name || "Shufersal Shopping"),
    icon: "mdi:cart-outline",
    heading_style: "title",
  };
  if (isSafeNavPath(config?.navigation_path)) {
    heading.tap_action = { action: "navigate", navigation_path: config.navigation_path };
  }
  const hBadges = [];
  if (r.cart_items) hBadges.push({ type: "entity", entity: r.cart_items, show_state: true, color: "blue" });
  if (r.session_active) hBadges.push({ type: "entity", entity: r.session_active, show_state: false });
  if (hBadges.length) heading.badges = hBadges;

  const cards = [
    heading,
    {
      type: "custom:shufersal-scanner-card",
      title: DEFAULT_SCANNER_TITLE,
      ...(account.deviceId && account.deviceId !== "default" ? { device_id: account.deviceId } : {}),
      grid_options: { columns: 12, rows: "auto" },
    },
  ];
  const hasBoth = Boolean(r.cart_total && r.cart_items);
  if (r.cart_total) {
    cards.push({
      type: "tile",
      entity: r.cart_total,
      name: "Cart Total",
      color: "green",
      grid_options: { columns: hasBoth ? 6 : 12, rows: 1 },
    });
  }
  if (r.cart_items) {
    cards.push({
      type: "tile",
      entity: r.cart_items,
      name: "Cart Items",
      color: "blue",
      grid_options: { columns: hasBoth ? 6 : 12, rows: 1 },
    });
  }
  if (r.active_order) {
    cards.push({
      type: "tile",
      entity: r.active_order,
      name: "Active Order",
      color: "indigo",
      grid_options: { columns: 12, rows: 1 },
    });
  }
  if (r.refresh_cart) {
    cards.push(
      makeActionCard(caps, {
        label: "Refresh Cart",
        icon: "mdi:refresh",
        color: "blue-grey",
        columns: 12,
        rows: 1,
        tap_action: {
          action: "perform-action",
          perform_action: "button.press",
          target: { entity_id: r.refresh_cart },
        },
      })
    );
  }
  return { type: "grid", background: true, cards };
}

function uniqueDashboardViewPath(name, index, total, used) {
  const base = total === 1 ? "shufersal" : slugifyPath(name, `shufersal-${index + 1}`);
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${n++}`;
  }
  used.add(candidate);
  return candidate;
}

function computeBadgeState(account, hass, customName) {
  const baseName = cleanLabel(customName, "Shufersal");
  if (!account) {
    return {
      icon: "mdi:cart-outline",
      color: "blue-grey",
      label: baseName,
      value: "Not set up",
      entityId: null,
    };
  }
  const r = account.roles;
  const states = hass?.states || {};
  const st = (eid) => (eid && Object.hasOwn(states, eid) ? states[eid]?.state : undefined);

  const sessionState = st(r.session_active);
  if (r.session_active && sessionState !== "on") {
    return {
      icon: "mdi:cart-off",
      color: "red",
      label: baseName,
      value: "Session Expired",
      entityId: r.session_active,
    };
  }

  const hasOrder = st(r.has_active_order) === "on";
  if (hasOrder) {
    const orderVal = st(r.active_order);
    const display =
      orderVal && !["unknown", "unavailable", "none", "idle", ""].includes(String(orderVal).toLowerCase())
        ? cleanLabel(orderVal, "Active")
        : "Active";
    return {
      icon: "mdi:truck-delivery-outline",
      color: "blue",
      label: `${baseName} Order`,
      value: display,
      entityId: r.active_order || r.has_active_order,
    };
  }

  const rawItems = st(r.cart_items);
  const itemsNum = rawItems !== undefined ? Number(rawItems) : NaN;
  const totalFormatted = formatShekels(st(r.cart_total));
  const rawTotalNum = st(r.cart_total) !== undefined ? Number(st(r.cart_total)) : NaN;

  const hasItems = (Number.isFinite(itemsNum) && itemsNum > 0) || (Number.isFinite(rawTotalNum) && rawTotalNum > 0);
  if (hasItems) {
    let val;
    if (Number.isFinite(itemsNum) && itemsNum > 0 && totalFormatted) {
      val = `${Math.trunc(itemsNum)} · ${totalFormatted}`;
    } else if (totalFormatted) {
      val = totalFormatted;
    } else {
      val = `${Math.trunc(itemsNum)} item${Math.trunc(itemsNum) === 1 ? "" : "s"}`;
    }
    return {
      icon: "mdi:cart",
      color: "green",
      label: baseName,
      value: val,
      entityId: r.cart_total || r.cart_items || r.shufersal_cart || null,
    };
  }

  return {
    icon: "mdi:cart-outline",
    color: "blue-grey",
    label: baseName,
    value: "Empty Cart",
    entityId: r.shufersal_cart || r.cart_items || r.session_active || null,
  };
}

function stopMediaStream(stream) {
  if (stream && typeof stream.getTracks === "function") {
    for (const track of stream.getTracks()) {
      if (track && typeof track.stop === "function") {
        track.stop();
      }
    }
  }
}

class ShufersalScannerCard extends HTMLElement {
  static getStubConfig() {
    return {
      type: "custom:shufersal-scanner-card",
      title: DEFAULT_SCANNER_TITLE,
    };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "title", selector: { text: {} } },
        { name: "device_id", selector: { device: { integration: DOMAIN } } },
        { name: "default_quantity", selector: { number: { min: 1, max: 20, mode: "box" } } },
        { name: "show_camera", selector: { boolean: {} } },
        { name: "sound_enabled", selector: { boolean: {} } },
      ],
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {
      title: DEFAULT_SCANNER_TITLE,
      default_quantity: 1,
      show_camera: true,
      sound_enabled: true,
    };
    this._hass = null;
    this._soundEnabled = true;
    this._cameraActive = false;
    this._camGen = 0;
    this._mediaStream = null;
    this._detector = null;
    this._scanTimer = null;
    this._scanBusy = false;
    this._lastScannedCode = null;
    this._lastScannedAt = 0;
    this._pendingUnknownBarcode = null;
    this._audioCtx = null;
    this._searchTimer = null;
    this._searchGen = 0;
    this._btnTimers = new Set();

    this._cachedAccount = null;
    this._lastEntities = null;
    this._lastDevices = null;
    this._lastSummaryRefs = null;
    this._lastSummarySig = "";

    this._buildDom();
  }

  getCardSize() {
    return 5;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  setConfig(config) {
    const next = {
      title: DEFAULT_SCANNER_TITLE,
      default_quantity: 1,
      show_camera: true,
      sound_enabled: true,
      ...(config || {}),
    };
    const qty = Number(next.default_quantity);
    next.default_quantity = Number.isInteger(qty) && qty >= 1 && qty <= 99 ? qty : 1;
    this._config = next;
    this._soundEnabled = next.sound_enabled !== false;
    this._cachedAccount = null;
    this._lastEntities = null;
    this._lastSummaryRefs = null;
    this._lastSummarySig = "";

    this._titleEl.textContent = cleanLabel(next.title, DEFAULT_SCANNER_TITLE);
    this._camBtn.style.display = next.show_camera === false ? "none" : "inline-flex";
    this._syncSoundButton();
    this._updateSummaryPill();
  }

  set hass(hass) {
    this._hass = hass;
    this._updateSummaryPill();
  }

  disconnectedCallback() {
    this._stopCamera();
    this._cancelSearchDebounce();
    this._searchGen++;
    for (const t of this._btnTimers) {
      clearTimeout(t);
    }
    this._btnTimers.clear();
    if (this._audioCtx && typeof this._audioCtx.close === "function") {
      try {
        this._audioCtx.close();
      } catch {
        // ignore audio context cleanup errors
      }
      this._audioCtx = null;
    }
  }

  _defaultQuantity() {
    const q = Number(this._config?.default_quantity);
    return Number.isInteger(q) && q >= 1 && q <= 99 ? q : 1;
  }

  _cancelSearchDebounce() {
    if (this._searchTimer !== null) {
      clearTimeout(this._searchTimer);
      this._searchTimer = null;
    }
  }

  _buildDom() {
    const style = document.createElement("style");
    style.textContent =
      ":host{display:block;direction:rtl}" +
      "ha-card{padding:14px;display:flex;flex-direction:column;gap:12px;direction:rtl;" +
      "font-family:var(--paper-font-body1_-_font-family,inherit);color:var(--primary-text-color);box-sizing:border-box}" +
      ".hdr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}" +
      ".hdr-start{display:flex;align-items:center;gap:8px;min-width:0}" +
      ".hdr-icon{color:#E30613;--mdc-icon-size:22px;flex-shrink:0}" +
      ".title{font-size:16px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".hdr-end{display:flex;align-items:center;gap:6px;flex-wrap:wrap}" +
      ".pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:9999px;" +
      "font-size:12px;font-weight:600;background:var(--secondary-background-color,rgba(127,127,127,.12));" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.2))}" +
      ".dot{width:8px;height:8px;border-radius:50%;background:var(--blue-grey-color,#607d8b);flex-shrink:0}" +
      ".dot.ok{background:var(--green-color,#43a047)}" +
      ".dot.err{background:var(--red-color,#db4437)}" +
      ".icon-btn{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;" +
      "border-radius:50%;border:1px solid var(--divider-color,rgba(127,127,127,.25));" +
      "background:transparent;color:var(--primary-text-color);cursor:pointer;padding:0;flex-shrink:0}" +
      ".icon-btn:focus-visible,.btn:focus-visible,.qty-btn:focus-visible,input:focus-visible{" +
      "outline:2px solid var(--primary-color,#03a9f4);outline-offset:1px}" +
      ".btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 12px;" +
      "border-radius:10px;border:1px solid var(--divider-color,rgba(127,127,127,.28));" +
      "background:var(--secondary-background-color,rgba(127,127,127,.1));color:var(--primary-text-color);" +
      "font-size:13px;font-weight:600;cursor:pointer;min-height:40px;box-sizing:border-box;white-space:nowrap;" +
      "transition:transform .08s ease,background-color .15s ease,border-color .15s ease}" +
      ".btn.primary{background:#E30613;border-color:#E30613;color:#fff}" +
      ".btn.added-ok{background:var(--green-color,#43a047);border-color:var(--green-color,#43a047);color:#fff}" +
      ".btn.secondary{background:var(--primary-color,#03a9f4);border-color:var(--primary-color,#03a9f4);color:#fff}" +
      ".btn.checkout{min-height:32px;padding:4px 10px;font-size:12px;border-radius:9999px;" +
      "color:#E30613;border-color:rgba(227,6,19,.35);background:rgba(227,6,19,.07)}" +
      ".btn.checkout ha-icon{--mdc-icon-size:15px}" +
      ".btn[disabled],.qty-btn[disabled]{opacity:.5;cursor:not-allowed}" +
      ".btn:active:not([disabled]),.qty-btn:active:not([disabled]),.icon-btn:active:not([disabled]){transform:scale(0.92)}" +
      ".unified-bar{display:flex;gap:8px;align-items:stretch}" +
      "@media(max-width:420px){.unified-bar{flex-wrap:wrap}}" +
      ".search-in{flex:1 1 180px;min-width:0;padding:10px 12px;border-radius:10px;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.35));background:var(--card-background-color,transparent);" +
      "color:var(--primary-text-color);font-size:15px;min-height:44px;box-sizing:border-box}" +
      ".cam-btn,.search-btn{min-height:44px;flex-shrink:0}" +
      ".cam-btn ha-icon,.search-btn ha-icon{--mdc-icon-size:19px}" +
      ".cam-box{display:none;position:relative;border-radius:10px;overflow:hidden;background:#000;max-height:240px}" +
      ".cam-box.active{display:block}" +
      ".cam-box video{width:100%;max-height:240px;object-fit:cover;display:block}" +
      ".cam-guide{position:absolute;inset:20% 10%;border:2px solid rgba(255,255,255,.75);border-radius:8px;pointer-events:none}" +
      ".cam-msg{display:none;font-size:12px;color:var(--secondary-text-color);background:var(--secondary-background-color,rgba(127,127,127,.1));" +
      "padding:8px 10px;border-radius:8px}" +
      ".cam-msg.visible{display:block}" +
      ".search-status{display:none;font-size:12px;color:var(--secondary-text-color);padding:0 2px}" +
      ".search-status.visible{display:block}" +
      ".results-list{display:flex;flex-direction:column;gap:8px;max-height: 460px; overflow-y: auto; overscroll-behavior: contain; padding-inline-end: 2px;}" +
      ".prod-row{display:flex;align-items:center;gap:10px;padding:10px;border-radius:12px;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.22));" +
      "background:var(--ha-card-background,var(--card-background-color,#fff));box-sizing:border-box}" +
      ".prod-row.prev-ordered{border-color:rgba(245,158,11,.55);background:rgba(245,158,11,.06)}" +
      ".prod-row.oos{opacity:.68}" +
      ".prod-thumb-link{display:inline-flex;flex-shrink:0;text-decoration:none;border-radius:10px}" +
      ".prod-thumb{width:56px;height:56px;border-radius:10px;overflow:hidden;flex-shrink:0;" +
      "display:flex;align-items:center;justify-content:center;background:var(--secondary-background-color,rgba(127,127,127,.1))}" +
      ".thumb-img{width:100%;height:100%;object-fit:contain;display:block;background:#fff}" +
      ".thumb-fallback{--mdc-icon-size:28px;color:var(--secondary-text-color);display:inline-flex}" +
      ".prod-info{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:3px}" +
      ".prod-badges{display:flex;flex-wrap:wrap;gap:4px}" +
      ".badge{display:inline-flex;align-items:center;padding:2px 8px;border-radius:9999px;font-size:11px;font-weight:700;line-height:1.25}" +
      ".badge.prev-badge{background:rgba(255,193,7,.22);color:var(--primary-text-color);border:1px solid rgba(255,166,0,.6)}" +
      ".badge.oos-badge{background:rgba(219,68,55,.15);color:var(--red-color,#db4437)}" +
      ".badge.weight-badge{background:rgba(3,155,229,.15);color:var(--blue-color,#039be5)}" +
      ".prod-name{font-size:14px;font-weight:600;line-height:1.3;word-break:break-word}" +
      ".prod-name-link{display:inline-flex;align-items:center;gap:4px;color:inherit;text-decoration:none;max-width:100%}" +
      ".prod-name-link:hover{text-decoration:underline;color:var(--primary-color,#03a9f4)}" +
      ".ext-icon{--mdc-icon-size:13px;opacity:.55;flex-shrink:0;display:inline-flex}" +
      ".prod-sub{font-size:12px;color:var(--secondary-text-color);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".prod-price{font-size:14px;font-weight:700;color:var(--primary-text-color)}" +
      ".prod-ctrl{display:flex;flex-direction:column;align-items:stretch;gap:6px;flex-shrink:0}" +
      ".qty-stepper{display:inline-flex;align-items:center;justify-content:center;gap:2px;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.28));border-radius:8px;padding:2px}" +
      ".qty-btn{width:30px;height:30px;border:none;border-radius:6px;background:transparent;" +
      "color:var(--primary-text-color);font-size:16px;font-weight:700;cursor:pointer;" +
      "display:inline-flex;align-items:center;justify-content:center;padding:0}" +
      ".qty-val{min-width:22px;text-align:center;font-size:13px;font-weight:600}" +
      ".add-btn{min-height:36px;padding:6px 12px;font-size:13px;font-weight:700}" +
      ".banner{display:none;padding:10px 12px;border-radius:10px;border:1px solid var(--divider-color,rgba(127,127,127,.25));" +
      "flex-direction:column;gap:4px}" +
      ".banner.visible{display:flex}" +
      ".banner.cart{border-color:var(--green-color,#43a047);background:rgba(67,160,71,.1)}" +
      ".banner.fallback{border-color:var(--amber-color,#ffa600);background:rgba(255,166,0,.12)}" +
      ".banner.error{border-color:var(--red-color,#db4437);background:rgba(219,68,55,.1)}" +
      ".banner-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}" +
      ".banner-name{font-size:14px;font-weight:600;word-break:break-word}" +
      ".banner-price{font-size:13px;font-weight:600;white-space:nowrap}" +
      ".dest-badge{display:inline-flex;align-items:center;padding:2px 8px;border-radius:9999px;font-size:11px;font-weight:600;width:fit-content}" +
      ".banner.cart .dest-badge{background:var(--green-color,#43a047);color:#fff}" +
      ".banner.fallback .dest-badge{background:var(--amber-color,#ffa600);color:#111}" +
      ".banner.error .dest-badge{background:var(--red-color,#db4437);color:#fff}" +
      ".banner-msg{font-size:12px;color:var(--secondary-text-color)}" +
      ".learn-box{display:none;flex-direction:column;gap:8px;padding:10px;border-radius:10px;" +
      "background:var(--secondary-background-color,rgba(127,127,127,.08));border:1px solid var(--divider-color,rgba(127,127,127,.25))}" +
      ".learn-box.visible{display:flex}" +
      ".learn-hdr{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:600}" +
      ".learn-results{display:flex;flex-direction:column;gap:6px}" +
      ".learn-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:10px;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.25));background:var(--ha-card-background,var(--card-background-color,#fff));" +
      "color:var(--primary-text-color);cursor:pointer;text-align:start;width:100%;box-sizing:border-box}" +
      ".learn-item:hover{border-color:#E30613}" +
      ".toast{display:none;font-size:13px;font-weight:600;padding:8px 12px;border-radius:10px;" +
      "background:rgba(67,160,71,.15);border:1px solid rgba(67,160,71,.4);color:var(--primary-text-color)}" +
      ".toast.visible{display:block}" +
      ".toast.error{background:rgba(219,68,55,.12);border-color:rgba(219,68,55,.4)}";

    const card = document.createElement("ha-card");
    card.setAttribute("dir", "rtl");
    this._card = card;

    // Header
    const hdr = document.createElement("div");
    hdr.className = "hdr";

    const hdrStart = document.createElement("div");
    hdrStart.className = "hdr-start";
    const hdrIcon = document.createElement("ha-icon");
    hdrIcon.className = "hdr-icon";
    hdrIcon.setAttribute("icon", "mdi:cart-plus");
    this._titleEl = document.createElement("span");
    this._titleEl.className = "title";
    this._titleEl.textContent = DEFAULT_SCANNER_TITLE;
    hdrStart.append(hdrIcon, this._titleEl);

    const hdrEnd = document.createElement("div");
    hdrEnd.className = "hdr-end";

    this._summaryPill = document.createElement("div");
    this._summaryPill.className = "pill";
    this._sessionDot = document.createElement("span");
    this._sessionDot.className = "dot";
    this._summaryText = document.createElement("span");
    this._summaryText.textContent = "העגלה מוכנה";
    this._summaryPill.append(this._sessionDot, this._summaryText);

    this._openCartBtn = document.createElement("button");
    this._openCartBtn.type = "button";
    this._openCartBtn.className = "btn checkout";
    const openIcon = document.createElement("ha-icon");
    openIcon.setAttribute("icon", "mdi:open-in-new");
    const openLbl = document.createElement("span");
    openLbl.textContent = "לתשלום בשופרסל";
    this._openCartBtn.append(openIcon, openLbl);
    this._openCartBtn.addEventListener("click", () => {
      if (typeof window !== "undefined" && typeof window.open === "function") {
        window.open(SHUFERSAL_CART_URL, "_blank", "noopener,noreferrer");
      }
    });

    this._soundBtn = document.createElement("button");
    this._soundBtn.type = "button";
    this._soundBtn.className = "icon-btn";
    this._soundBtn.setAttribute("aria-label", "הפעלה או השתקה של צליל סריקה");
    this._soundIcon = document.createElement("ha-icon");
    this._soundBtn.appendChild(this._soundIcon);
    this._soundBtn.addEventListener("click", () => {
      this._soundEnabled = !this._soundEnabled;
      this._syncSoundButton();
    });

    hdrEnd.append(this._summaryPill, this._openCartBtn, this._soundBtn);
    hdr.append(hdrStart, hdrEnd);

    // Unified RTL search + camera scan bar
    this._form = document.createElement("form");
    this._form.className = "unified-bar";

    this._searchInput = document.createElement("input");
    this._searchInput.type = "text";
    this._searchInput.className = "search-in";
    this._searchInput.setAttribute("dir", "rtl");
    this._searchInput.setAttribute("autocomplete", "off");
    this._searchInput.setAttribute("aria-label", "חפש מוצר בשופרסל או הקלד ברקוד");
    this._searchInput.placeholder = "חפש מוצר בשופרסל או הקלד ברקוד...";
    this._barcodeInput = this._searchInput;

    this._searchInput.addEventListener("input", () => this._onSearchInput());

    this._camBtn = document.createElement("button");
    this._camBtn.type = "button";
    this._camBtn.className = "btn cam-btn";
    this._camBtn.setAttribute("aria-label", "סריקת מצלמה");
    this._camBtnIcon = document.createElement("ha-icon");
    this._camBtnIcon.setAttribute("icon", "mdi:camera");
    this._camBtnLabel = document.createElement("span");
    this._camBtnLabel.textContent = "סריקה";
    this._camBtn.append(this._camBtnIcon, this._camBtnLabel);
    this._camBtn.addEventListener("click", () => {
      if (this._cameraActive) {
        this._stopCamera();
      } else {
        this._startCamera();
      }
    });

    this._searchBtn = document.createElement("button");
    this._searchBtn.type = "submit";
    this._searchBtn.className = "btn primary search-btn";
    this._searchBtn.setAttribute("aria-label", "חיפוש");
    const searchIcon = document.createElement("ha-icon");
    searchIcon.setAttribute("icon", "mdi:magnify");
    const searchLbl = document.createElement("span");
    searchLbl.textContent = "חיפוש";
    this._searchBtn.append(searchIcon, searchLbl);
    this._submitBtn = this._searchBtn;

    this._form.append(this._searchInput, this._camBtn, this._searchBtn);
    this._form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      this._handleUnifiedSubmit();
    });

    // Camera message & video preview
    this._camMsg = document.createElement("div");
    this._camMsg.className = "cam-msg";

    this._camBox = document.createElement("div");
    this._camBox.className = "cam-box";
    this._video = document.createElement("video");
    this._video.setAttribute("autoplay", "");
    this._video.setAttribute("playsinline", "");
    this._video.setAttribute("muted", "");
    this._video.muted = true;
    const guide = document.createElement("div");
    guide.className = "cam-guide";
    this._camBox.append(this._video, guide);

    // Toast feedback
    this._toast = document.createElement("div");
    this._toast.className = "toast";
    this._toast.setAttribute("role", "status");

    // Live scan result banner
    this._banner = document.createElement("div");
    this._banner.className = "banner";
    this._banner.setAttribute("role", "status");
    const bannerTop = document.createElement("div");
    bannerTop.className = "banner-top";
    this._bannerName = document.createElement("span");
    this._bannerName.className = "banner-name";
    this._bannerName.setAttribute("dir", "auto");
    this._bannerPrice = document.createElement("span");
    this._bannerPrice.className = "banner-price";
    bannerTop.append(this._bannerName, this._bannerPrice);

    this._bannerBadge = document.createElement("span");
    this._bannerBadge.className = "dest-badge";
    this._bannerMsg = document.createElement("span");
    this._bannerMsg.className = "banner-msg";
    this._bannerMsg.setAttribute("dir", "auto");
    this._banner.append(bannerTop, this._bannerBadge, this._bannerMsg);

    // Live search status & results list
    this._searchStatusEl = document.createElement("div");
    this._searchStatusEl.className = "search-status";
    this._searchStatusEl.setAttribute("role", "status");

    this._resultsEl = document.createElement("div");
    this._resultsEl.className = "results-list";

    // Inline Unknown Barcode -> Search & Remember helper
    this._learnBox = document.createElement("div");
    this._learnBox.className = "learn-box";
    const learnHdr = document.createElement("div");
    learnHdr.className = "learn-hdr";
    this._learnTitle = document.createElement("span");
    this._learnTitle.textContent = "ברקוד לא מוכר — חיפוש ושמירה";
    const learnClose = document.createElement("button");
    learnClose.type = "button";
    learnClose.className = "btn";
    learnClose.textContent = "סגור";
    learnClose.addEventListener("click", () => this._hideLearnBox());
    learnHdr.append(this._learnTitle, learnClose);

    this._learnForm = document.createElement("form");
    this._learnForm.className = "unified-bar";
    this._learnInput = document.createElement("input");
    this._learnInput.type = "text";
    this._learnInput.className = "search-in";
    this._learnInput.setAttribute("dir", "rtl");
    this._learnInput.setAttribute("aria-label", "חיפוש מוצר לשיוך ברקוד");
    this._learnInput.placeholder = "חפש שם מוצר לשיוך הברקוד...";
    this._learnBtn = document.createElement("button");
    this._learnBtn.type = "submit";
    this._learnBtn.className = "btn secondary";
    this._learnBtn.textContent = "חפש";
    this._learnForm.append(this._learnInput, this._learnBtn);
    this._learnForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      this._runLearnSearch(cleanLabel(this._learnInput.value, ""));
    });

    this._learnStatus = document.createElement("div");
    this._learnStatus.className = "banner-msg";
    this._learnResults = document.createElement("div");
    this._learnResults.className = "learn-results";
    this._learnBox.append(learnHdr, this._learnForm, this._learnStatus, this._learnResults);

    card.append(
      hdr,
      this._form,
      this._camMsg,
      this._camBox,
      this._toast,
      this._banner,
      this._searchStatusEl,
      this._resultsEl,
      this._learnBox
    );
    this.shadowRoot.append(style, card);
    this._syncSoundButton();
  }

  _syncSoundButton() {
    this._soundIcon.setAttribute("icon", this._soundEnabled ? "mdi:volume-high" : "mdi:volume-off");
    this._soundBtn.setAttribute("aria-pressed", String(this._soundEnabled));
  }

  _resolveEntryId() {
    if (typeof this._config?.entry_id === "string" && this._config.entry_id.trim()) {
      return this._config.entry_id.trim();
    }
    const acct =
      this._cachedAccount ||
      (this._hass ? selectAccount(discoverAccountsCached(this._hass), this._config?.device_id) : null);
    return acct?.entryId || null;
  }

  _updateSummaryPill() {
    const hass = this._hass;
    if (!hass) return;

    if (
      hass.entities !== this._lastEntities ||
      hass.devices !== this._lastDevices ||
      this._cachedAccount === null
    ) {
      this._lastEntities = hass.entities;
      this._lastDevices = hass.devices;
      this._cachedAccount = selectAccount(discoverAccountsCached(hass), this._config.device_id);
      this._lastSummaryRefs = null;
    }

    const acct = this._cachedAccount;
    const states = hass.states || {};
    if (acct && this._lastSummaryRefs) {
      let changed = false;
      for (let i = 0; i < SCANNER_WATCH_ROLES.length; i++) {
        const eid = acct.roles[SCANNER_WATCH_ROLES[i]];
        const cur = eid && Object.hasOwn(states, eid) ? states[eid] : undefined;
        if (cur !== this._lastSummaryRefs[i]) {
          changed = true;
          break;
        }
      }
      if (!changed) return;
    }
    if (acct) {
      this._lastSummaryRefs = SCANNER_WATCH_ROLES.map((rk) => {
        const eid = acct.roles[rk];
        return eid && Object.hasOwn(states, eid) ? states[eid] : undefined;
      });
    }

    let dotClass = "dot";
    let text = "העגלה מוכנה";
    if (acct) {
      const r = acct.roles;
      const sess = r.session_active && Object.hasOwn(states, r.session_active) ? states[r.session_active]?.state : undefined;
      if (sess === "on") dotClass = "dot ok";
      else if (r.session_active && sess !== "on") dotClass = "dot err";

      const itemsRaw = r.cart_items && Object.hasOwn(states, r.cart_items) ? states[r.cart_items]?.state : undefined;
      const itemsNum = itemsRaw !== undefined ? Number(itemsRaw) : NaN;
      const totalStr = formatShekelsHe(
        r.cart_total && Object.hasOwn(states, r.cart_total) ? states[r.cart_total]?.state : undefined
      );

      const parts = [];
      if (Number.isFinite(itemsNum) && itemsNum >= 0) {
        parts.push(`${Math.trunc(itemsNum)} פריטים`);
      }
      if (totalStr) parts.push(totalStr);
      if (parts.length) {
        text = parts.join(" · ");
      } else if (r.session_active && sess !== "on") {
        text = "החיבור פג תוקף";
      }
    }

    const sig = `${dotClass}|${text}`;
    if (sig === this._lastSummarySig) return;
    this._lastSummarySig = sig;
    this._sessionDot.className = dotClass;
    this._summaryText.textContent = text;
  }

  _playTone(kind) {
    if (!this._soundEnabled) return;
    const Ctor =
      (typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext)) ||
      globalThis.AudioContext;
    if (typeof Ctor !== "function") return;
    try {
      if (!this._audioCtx) this._audioCtx = new Ctor();
      const ctx = this._audioCtx;
      if (ctx.state === "suspended" && typeof ctx.resume === "function") {
        ctx.resume();
      }
      const beep = (freq, startOffset, duration, type = "sine") => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.value = freq;
        gain.gain.value = 0.14;
        osc.connect(gain);
        gain.connect(ctx.destination);
        const t = ctx.currentTime + startOffset;
        osc.start(t);
        osc.stop(t + duration);
      };
      if (kind === "cart") {
        beep(880, 0, 0.12, "sine");
      } else if (kind === "fallback") {
        beep(520, 0, 0.09, "sine");
        beep(640, 0.11, 0.09, "sine");
      } else {
        beep(200, 0, 0.22, "sawtooth");
      }
    } catch {
      // ignore Web Audio restrictions
    }
  }

  _setSearchStatus(msg) {
    this._searchStatusEl.textContent = msg || "";
    this._searchStatusEl.className = msg ? "search-status visible" : "search-status";
  }

  _clearSearchResults() {
    this._searchGen++;
    this._resultsEl.textContent = "";
    this._setSearchStatus("");
  }

  _onSearchInput() {
    this._cancelSearchDebounce();
    const raw = cleanLabel(this._searchInput.value, "");
    if (raw.length < 2) {
      this._clearSearchResults();
      return;
    }
    if (isNumericBarcode(raw)) {
      return;
    }
    this._searchTimer = setTimeout(() => {
      this._searchTimer = null;
      this._runLiveSearch(raw);
    }, SEARCH_DEBOUNCE_MS);
  }

  async _handleUnifiedSubmit() {
    this._cancelSearchDebounce();
    const raw = cleanLabel(this._searchInput.value, "");
    if (!raw) return null;
    if (isNumericBarcode(raw)) {
      this._searchInput.value = "";
      this._clearSearchResults();
      const res = await this._handleBarcode(raw, this._defaultQuantity());
      if (typeof this._searchInput.focus === "function") {
        this._searchInput.focus();
      }
      return res;
    }
    return this._runLiveSearch(raw);
  }

  async _runLiveSearch(query) {
    const q = cleanLabel(query, "");
    if (!q || !this._hass) return [];
    const gen = ++this._searchGen;
    this._setSearchStatus("מחפש בשופרסל...");
    try {
      const entryId = this._resolveEntryId();
      const resp = await callServiceWithResponse(this._hass, DOMAIN, "search_products", {
        query: q,
        limit: SEARCH_RESULT_LIMIT,
        ...(entryId ? { entry_id: entryId } : {}),
      });
      if (gen !== this._searchGen || this.isConnected === false) return [];
      const results = sortSearchResults(resp?.results);
      if (!results.length) {
        this._resultsEl.textContent = "";
        this._setSearchStatus("לא נמצאו מוצרים מתאימים. נסה מילת חיפוש אחרת.");
        return [];
      }
      this._setSearchStatus(`נמצאו ${results.length} מוצרים`);
      this._renderSearchResults(results);
      return results;
    } catch (err) {
      if (gen !== this._searchGen || this.isConnected === false) return [];
      this._resultsEl.textContent = "";
      this._setSearchStatus(`שגיאה בחיפוש: ${cleanLabel(err?.message, "שגיאה לא ידועה")}`);
      return [];
    }
  }

  _createProductThumb(imageUrl, altText) {
    const box = document.createElement("div");
    box.className = "prod-thumb";

    const fallback = document.createElement("ha-icon");
    fallback.className = "thumb-fallback";
    fallback.setAttribute("icon", "mdi:package-variant-closed");

    if (isSafeImageUrl(imageUrl)) {
      const safeUrl = imageUrl.trim();
      const img = document.createElement("img");
      img.className = "thumb-img";
      img.src = safeUrl;
      img.setAttribute("src", safeUrl);
      img.alt = altText;
      img.setAttribute("alt", altText);
      img.loading = "lazy";
      img.setAttribute("loading", "lazy");
      img.referrerPolicy = "no-referrer";
      img.setAttribute("referrerpolicy", "no-referrer");

      fallback.style.display = "none";
      img.addEventListener("error", () => {
        img.style.display = "none";
        fallback.style.display = "inline-flex";
      });
      box.append(img, fallback);
    } else {
      box.appendChild(fallback);
    }
    return box;
  }

  _renderSearchResults(items) {
    this._resultsEl.textContent = "";
    const sorted = sortSearchResults(items);

    for (const item of sorted) {
      const code = cleanLabel(item.code || item.sku, "");
      if (!code) continue;
      const name = cleanLabel(item.name, code);
      const isPrev = item.previously_ordered === true;
      const outOfStock = item.in_stock === false;
      const sellingMethod = item.selling_method ? String(item.selling_method).trim().toUpperCase() : "BY_UNIT";
      const isByWeight = sellingMethod !== "BY_UNIT";
      const unavailable = outOfStock || isByWeight;

      const row = document.createElement("div");
      row.className = `prod-row${isPrev ? " prev-ordered" : ""}${outOfStock ? " oos" : ""}`;

      const prodUrl = resolveProductUrl(item.product_url, code);
      const thumb = this._createProductThumb(item.image_url, name);
      let thumbNode = thumb;
      if (prodUrl) {
        const thumbLink = document.createElement("a");
        thumbLink.className = "prod-thumb-link";
        thumbLink.href = prodUrl;
        thumbLink.setAttribute("href", prodUrl);
        thumbLink.target = "_blank";
        thumbLink.setAttribute("target", "_blank");
        thumbLink.rel = "noopener noreferrer";
        thumbLink.setAttribute("rel", "noopener noreferrer");
        thumbLink.setAttribute("aria-label", name);
        thumbLink.appendChild(thumb);
        thumbNode = thumbLink;
      }

      const info = document.createElement("div");
      info.className = "prod-info";

      if (isPrev || outOfStock || isByWeight) {
        const badges = document.createElement("div");
        badges.className = "prod-badges";
        if (isPrev) {
          const bPrev = document.createElement("span");
          bPrev.className = "badge prev-badge";
          bPrev.textContent = "⭐ מהזמנות קודמות";
          badges.appendChild(bPrev);
        }
        if (outOfStock) {
          const bOos = document.createElement("span");
          bOos.className = "badge oos-badge";
          bOos.textContent = "אזל מהמלאי";
          badges.appendChild(bOos);
        }
        if (isByWeight) {
          const bWeight = document.createElement("span");
          bWeight.className = "badge weight-badge";
          bWeight.textContent = "לפי משקל";
          badges.appendChild(bWeight);
        }
        info.appendChild(badges);
      }

      const nameEl = document.createElement("div");
      nameEl.className = "prod-name";
      nameEl.setAttribute("dir", "auto");
      if (prodUrl) {
        const nameLink = document.createElement("a");
        nameLink.className = "prod-name-link";
        nameLink.href = prodUrl;
        nameLink.setAttribute("href", prodUrl);
        nameLink.target = "_blank";
        nameLink.setAttribute("target", "_blank");
        nameLink.rel = "noopener noreferrer";
        nameLink.setAttribute("rel", "noopener noreferrer");
        const nameText = document.createElement("span");
        nameText.textContent = name;
        const extIcon = document.createElement("ha-icon");
        extIcon.className = "ext-icon";
        extIcon.setAttribute("icon", "mdi:open-in-new");
        nameLink.append(nameText, extIcon);
        nameEl.appendChild(nameLink);
      } else {
        nameEl.textContent = name;
      }
      info.appendChild(nameEl);

      const subParts = [];
      if (item.brand) subParts.push(cleanLabel(item.brand));
      if (item.unit_description) subParts.push(cleanLabel(item.unit_description));
      if (subParts.length) {
        const subEl = document.createElement("div");
        subEl.className = "prod-sub";
        subEl.setAttribute("dir", "auto");
        subEl.textContent = subParts.join(" · ");
        info.appendChild(subEl);
      }

      const priceStr = cleanLabel(item.price_text, "") || formatShekelsHe(item.price) || "";
      if (priceStr) {
        const priceEl = document.createElement("div");
        priceEl.className = "prod-price";
        priceEl.textContent = priceStr;
        info.appendChild(priceEl);
      }

      const ctrl = document.createElement("div");
      ctrl.className = "prod-ctrl";

      let qty = this._defaultQuantity();
      const stepper = document.createElement("div");
      stepper.className = "qty-stepper";

      const decBtn = document.createElement("button");
      decBtn.type = "button";
      decBtn.className = "qty-btn qty-dec";
      decBtn.setAttribute("aria-label", "הפחת כמות");
      decBtn.textContent = "-";
      decBtn.disabled = unavailable;

      const qtyVal = document.createElement("span");
      qtyVal.className = "qty-val";
      qtyVal.textContent = String(qty);

      const incBtn = document.createElement("button");
      incBtn.type = "button";
      incBtn.className = "qty-btn qty-inc";
      incBtn.setAttribute("aria-label", "הוסף כמות");
      incBtn.textContent = "+";
      incBtn.disabled = unavailable;

      decBtn.addEventListener("click", () => {
        if (qty > 1) {
          qty -= 1;
          qtyVal.textContent = String(qty);
        }
      });
      incBtn.addEventListener("click", () => {
        if (qty < 99) {
          qty += 1;
          qtyVal.textContent = String(qty);
        }
      });

      stepper.append(decBtn, qtyVal, incBtn);

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn primary add-btn";
      addBtn.textContent = "+ הוסף";
      addBtn.disabled = unavailable;
      addBtn.addEventListener("click", () => {
        this._addProductToCart({ ...item, code, name }, qty, addBtn);
      });

      ctrl.append(stepper, addBtn);
      row.append(thumbNode, info, ctrl);
      this._resultsEl.appendChild(row);
    }
  }

  async _addProductToCart(item, quantity = 1, triggerBtn = null) {
    if (!this._hass || !item) return null;
    const code = cleanLabel(item.code || item.sku, "");
    if (!code) return null;
    const qty = Math.max(1, Math.min(99, Math.trunc(Number(quantity) || 1)));

    if (triggerBtn) {
      if (triggerBtn._resetTimer) {
        clearTimeout(triggerBtn._resetTimer);
        this._btnTimers.delete(triggerBtn._resetTimer);
        triggerBtn._resetTimer = null;
      }
      triggerBtn.disabled = true;
      triggerBtn.className = "btn primary add-btn";
      triggerBtn.textContent = "מוסיף...";
    }

    try {
      const entryId = this._resolveEntryId();
      const resp = await callServiceWithResponse(this._hass, DOMAIN, "add_to_cart", {
        product_code: code,
        quantity: qty,
        increment: true,
        ...(entryId ? { entry_id: entryId } : {}),
      });
      this._playTone("cart");
      this._showToast("נוסף לעגלה ✓");
      this._updateSummaryPill();
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.className = "btn primary add-btn added-ok";
        triggerBtn.textContent = "נוסף ✓";
        const t = setTimeout(() => {
          this._btnTimers.delete(t);
          if (triggerBtn._resetTimer === t) {
            triggerBtn._resetTimer = null;
            triggerBtn.className = "btn primary add-btn";
            triggerBtn.textContent = "+ הוסף";
          }
        }, ADD_BTN_SUCCESS_MS);
        triggerBtn._resetTimer = t;
        this._btnTimers.add(t);
      }
      return resp;
    } catch (err) {
      this._playTone("error");
      this._showToast(`שגיאה: ${cleanLabel(err?.message, "לא ניתן להוסיף לעגלה")}`, true);
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.className = "btn primary add-btn";
        triggerBtn.textContent = "+ הוסף";
      }
      return null;
    }
  }

  _showCameraMessage(msg) {
    this._camMsg.textContent = msg;
    this._camMsg.className = msg ? "cam-msg visible" : "cam-msg";
  }

  async _startCamera() {
    this._showCameraMessage("");
    const media = typeof navigator !== "undefined" ? navigator.mediaDevices : null;
    const Detector =
      (typeof window !== "undefined" && window.BarcodeDetector) || globalThis.BarcodeDetector;

    if (!media || typeof media.getUserMedia !== "function" || typeof Detector !== "function") {
      this._showCameraMessage(
        "סריקת מצלמה אינה זמינה בדפדפן זה או בחיבור שאינו HTTPS. ניתן לחפש מוצר או להקליד ברקוד למעלה."
      );
      if (typeof this._searchInput.focus === "function") {
        this._searchInput.focus();
      }
      return;
    }

    const gen = (this._camGen = (this._camGen || 0) + 1);
    if (this._camBtn) this._camBtn.disabled = true;

    let stream = null;
    try {
      const detector = new Detector({ formats: BARCODE_FORMATS });
      stream = await media.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
      });
      if (gen !== this._camGen || this.isConnected === false) {
        stopMediaStream(stream);
        return;
      }
      this._detector = detector;
      this._mediaStream = stream;
      this._video.srcObject = stream;
      if (typeof this._video.play === "function") {
        await this._video.play();
      }
      if (gen !== this._camGen || this.isConnected === false) {
        stopMediaStream(stream);
        if (this._mediaStream === stream) {
          this._mediaStream = null;
          this._detector = null;
          if (this._video) this._video.srcObject = null;
        }
        return;
      }
      this._cameraActive = true;
      this._camBox.className = "cam-box active";
      this._camBtnLabel.textContent = "עצור סריקה";
      this._camBtnIcon.setAttribute("icon", "mdi:camera-off");
      this._scheduleCameraScan();
    } catch (err) {
      stopMediaStream(stream);
      if (gen === this._camGen) {
        this._stopCamera();
        this._showCameraMessage(
          `לא ניתן להפעיל סריקת מצלמה: ${cleanLabel(err?.message, "אין הרשאה או מצלמה אינה זמינה")}.`
        );
        if (typeof this._searchInput.focus === "function") {
          this._searchInput.focus();
        }
      }
    } finally {
      if (gen === this._camGen && this._camBtn) {
        this._camBtn.disabled = false;
      }
    }
  }

  _stopCamera() {
    this._camGen = (this._camGen || 0) + 1;
    this._cameraActive = false;
    if (this._camBtn) {
      this._camBtn.disabled = false;
    }
    if (this._scanTimer !== null) {
      clearTimeout(this._scanTimer);
      this._scanTimer = null;
    }
    stopMediaStream(this._mediaStream);
    this._mediaStream = null;
    this._detector = null;
    if (this._video) {
      this._video.srcObject = null;
    }
    if (this._camBox) {
      this._camBox.className = "cam-box";
    }
    if (this._camBtnLabel) {
      this._camBtnLabel.textContent = "סריקה";
    }
    if (this._camBtnIcon) {
      this._camBtnIcon.setAttribute("icon", "mdi:camera");
    }
  }

  _scheduleCameraScan() {
    if (!this._cameraActive) return;
    this._scanTimer = setTimeout(async () => {
      this._scanTimer = null;
      if (!this._cameraActive || !this._detector) return;
      try {
        const codes = await this._detector.detect(this._video);
        if (Array.isArray(codes) && codes.length > 0) {
          const val = cleanLabel(codes[0]?.rawValue, "");
          if (val) {
            await this._handleBarcode(val, this._defaultQuantity());
          }
        }
      } catch {
        // ignore transient frame decode errors
      }
      if (this._cameraActive) {
        this._scheduleCameraScan();
      }
    }, 220);
  }

  _isWithinCooldown(barcode, now = Date.now()) {
    return (
      this._lastScannedCode === barcode &&
      now - this._lastScannedAt < SCAN_COOLDOWN_MS
    );
  }

  async _handleBarcode(barcode, quantity = 1, opts = {}) {
    const code = cleanLabel(barcode, "");
    if (!code) return null;
    const now = typeof opts.now === "number" ? opts.now : Date.now();
    if (!opts.bypassCooldown && this._isWithinCooldown(code, now)) {
      return null;
    }
    if (this._scanBusy) return null;

    this._lastScannedCode = code;
    this._lastScannedAt = now;
    this._scanBusy = true;
    this._searchBtn.disabled = true;

    try {
      const entryId = this._resolveEntryId();
      const resp = await callServiceWithResponse(this._hass, DOMAIN, "scan_barcode", {
        barcode: code,
        quantity,
        ...(entryId ? { entry_id: entryId } : {}),
      });
      this._renderScanResult(code, resp);
      return resp;
    } catch (err) {
      this._playTone("error");
      this._setBanner(
        "error",
        code,
        null,
        "שגיאה",
        cleanLabel(err?.message, "לא ניתן לסרוק את הברקוד.")
      );
      return null;
    } finally {
      this._scanBusy = false;
      this._searchBtn.disabled = false;
    }
  }

  _setBanner(kind, title, priceStr, badgeText, message) {
    this._banner.className = `banner visible ${kind}`;
    this._bannerName.textContent = title;
    this._bannerPrice.textContent = priceStr || "";
    this._bannerBadge.textContent = badgeText;
    this._bannerMsg.textContent = message || "";
  }

  _renderScanResult(barcode, resp) {
    if (!resp || typeof resp !== "object") {
      this._playTone("cart");
      this._setBanner("cart", barcode, null, "נוסף לעגלת שופרסל", "הברקוד נשלח לשופרסל.");
      return;
    }

    const status = String(resp.status || "");
    const dest = String(resp.destination || "");
    const name = cleanLabel(resp.product_name, cleanLabel(resp.barcode, barcode));
    const priceStr = formatShekelsHe(resp.price);
    const msg = cleanLabel(resp.message_he, cleanLabel(resp.message, ""));

    const isError = status === "error" || status === "failed_fallback" || dest === "none";
    const isBoth = dest === "both" || status === "added_to_both";
    const isCart =
      isBoth ||
      dest === "shufersal_cart" ||
      dest === "cart" ||
      status === "added_to_cart" ||
      status === "added";

    if (isError) {
      this._playTone("error");
      this._setBanner("error", name, priceStr, "שגיאה", msg || "שגיאה לא צפויה.");
      return;
    }

    if (isCart) {
      this._playTone("cart");
      const cartBadge = isBoth ? "נוסף לעגלה ולרשימה" : "נוסף לעגלת שופרסל";
      this._setBanner("cart", name, priceStr, cartBadge, msg);
      if (this._pendingUnknownBarcode === barcode) {
        this._hideLearnBox();
      }
      return;
    }

    this._playTone("fallback");
    this._setBanner("fallback", name, priceStr, "נשמר לרשימת הקניות", msg);

    if (status === "fallback_unknown" || status === "unknown_added_to_shopping_list") {
      this._showLearnBox(cleanLabel(resp.barcode, barcode), Array.isArray(resp.candidates) ? resp.candidates : []);
    }
  }

  _showLearnBox(barcode, candidates = []) {
    this._pendingUnknownBarcode = barcode;
    this._learnTitle.textContent = `ברקוד לא מוכר ${barcode} — חיפוש ושמירה`;
    this._learnBox.className = "learn-box visible";
    this._learnInput.value = "";
    this._learnStatus.textContent = candidates.length
      ? "בחר מוצר מתאים לשיוך הברקוד והוספה לעגלה:"
      : "חפש מוצר בשופרסל כדי לשמור את הברקוד לסריקות הבאות:";
    this._renderLearnCandidates(candidates);
  }

  _hideLearnBox() {
    this._pendingUnknownBarcode = null;
    this._learnBox.className = "learn-box";
    this._learnResults.textContent = "";
    this._learnStatus.textContent = "";
  }

  async _runLearnSearch(query) {
    if (!query) return;
    this._learnBtn.disabled = true;
    this._learnStatus.textContent = "מחפש בקטלוג שופרסל...";
    this._learnResults.textContent = "";
    try {
      const entryId = this._resolveEntryId();
      const resp = await callServiceWithResponse(this._hass, DOMAIN, "search_products", {
        query,
        limit: SEARCH_RESULT_LIMIT,
        ...(entryId ? { entry_id: entryId } : {}),
      });
      const results = sortSearchResults(resp?.results);
      if (!results.length) {
        this._learnStatus.textContent = "לא נמצאו מוצרים מתאימים. נסה מילת חיפוש אחרת.";
        return;
      }
      this._learnStatus.textContent = "בחר מוצר לשיוך הברקוד והוספה לעגלה:";
      this._renderLearnCandidates(results);
    } catch (err) {
      this._learnStatus.textContent = `שגיאה בחיפוש: ${cleanLabel(err?.message, "שגיאה לא ידועה")}`;
    } finally {
      this._learnBtn.disabled = false;
    }
  }

  _renderLearnCandidates(items) {
    this._learnResults.textContent = "";
    for (const item of sortSearchResults(items)) {
      const code = cleanLabel(item.code || item.sku, "");
      const name = cleanLabel(item.name, code || "מוצר");
      if (!code) continue;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "learn-item";

      const thumb = this._createProductThumb(item.image_url, name);

      const meta = document.createElement("div");
      meta.className = "prod-info";
      if (item.previously_ordered === true) {
        const bPrev = document.createElement("span");
        bPrev.className = "badge prev-badge";
        bPrev.textContent = "⭐ מהזמנות קודמות";
        meta.appendChild(bPrev);
      }
      const nm = document.createElement("span");
      nm.className = "prod-name";
      nm.setAttribute("dir", "auto");
      nm.textContent = name;

      const subParts = [];
      if (item.brand) subParts.push(cleanLabel(item.brand));
      if (item.unit_description) subParts.push(cleanLabel(item.unit_description));
      if (item.in_stock === false) subParts.push("אזל מהמלאי");
      const sub = document.createElement("span");
      sub.className = "prod-sub";
      sub.setAttribute("dir", "auto");
      sub.textContent = subParts.join(" · ");
      meta.append(nm, sub);

      const price = document.createElement("span");
      price.className = "prod-price";
      price.textContent = cleanLabel(item.price_text, "") || formatShekelsHe(item.price) || "";

      btn.append(thumb, meta, price);
      btn.addEventListener("click", () => this._learnAndAdd(code, name));
      this._learnResults.appendChild(btn);
    }
  }

  async _learnAndAdd(productCode, productName) {
    const barcode = this._pendingUnknownBarcode;
    if (!barcode) return;
    this._learnStatus.textContent = `שומר שיוך עבור ${productName}...`;
    try {
      const entryId = this._resolveEntryId();
      await callServiceWithResponse(this._hass, DOMAIN, "learn_barcode", {
        barcode,
        product_code: productCode,
        product_name: productName,
        ...(entryId ? { entry_id: entryId } : {}),
      });
      this._hideLearnBox();
      await this._handleBarcode(barcode, this._defaultQuantity(), { bypassCooldown: true });
    } catch (err) {
      this._playTone("error");
      this._learnStatus.textContent = `לא ניתן לשמור ברקוד: ${cleanLabel(err?.message, "שגיאה לא ידועה")}`;
    }
  }

  _showToast(msg, isError = false) {
    this._toast.textContent = msg;
    this._toast.className = msg ? `toast visible${isError ? " error" : ""}` : "toast";
  }
}

class ShufersalCartCard extends HTMLElement {
  static getStubConfig() {
    return {
      type: "custom:shufersal-cart-card",
      title: DEFAULT_CART_TITLE,
    };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "title", selector: { text: {} } },
        { name: "device_id", selector: { device: { integration: DOMAIN } } },
        { name: "entity", selector: { entity: { domain: "sensor", integration: DOMAIN } } },
      ],
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = { title: DEFAULT_CART_TITLE };
    this._hass = null;
    this._selectedCodes = new Set();
    this._optimisticQty = new Map();
    this._pendingTimers = new Map();
    this._inFlight = new Set();
    this._removing = new Set();
    this._itemGen = new Map();
    this._inFlightGen = new Map();
    this._serverQtyByCode = new Map();
    this._toastTimer = null;
    this._cachedAccount = null;
    this._lastEntities = null;
    this._lastDevices = null;
    this._lastCartEntityId = null;
    this._lastCartStateObj = undefined;
    this._renderCount = 0;

    this._buildDom();
  }

  getCardSize() {
    return 4;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  setConfig(config) {
    const next = {
      title: DEFAULT_CART_TITLE,
      ...(config || {}),
    };
    this._config = next;
    this._cachedAccount = null;
    this._lastEntities = null;
    this._lastDevices = null;
    this._lastCartEntityId = null;
    this._lastCartStateObj = undefined;
    this._titleEl.textContent = cleanLabel(next.title, DEFAULT_CART_TITLE);
    if (this._hass) {
      this._render();
    }
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  disconnectedCallback() {
    for (const timerId of this._pendingTimers.values()) {
      clearTimeout(timerId);
    }
    this._pendingTimers.clear();
    if (this._toastTimer !== null) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
  }

  _buildDom() {
    const style = document.createElement("style");
    style.textContent =
      ":host{display:block;direction:rtl;text-align:right}" +
      "@keyframes shufersal-spin{to{transform:rotate(360deg)}}" +
      "ha-card{padding:12px 14px;display:flex;flex-direction:column;gap:8px;direction:rtl;text-align:right;" +
      "font-family:var(--paper-font-body1_-_font-family,inherit);color:var(--primary-text-color);box-sizing:border-box}" +
      ".cart-hdr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}" +
      ".cart-hdr-start{display:flex;align-items:center;gap:8px;min-width:0}" +
      ".cart-hdr-icon{color:#E30613;--mdc-icon-size:20px;flex-shrink:0}" +
      ".cart-title{font-size:15px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".count-badge{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;" +
      "padding:0 7px;border-radius:9999px;font-size:12px;font-weight:700;" +
      "background:var(--secondary-background-color,rgba(127,127,127,.15));color:var(--primary-text-color);" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.22));box-sizing:border-box}" +
      ".bulk-delete-btn{display:none;align-items:center;justify-content:center;gap:5px;padding:6px 12px;" +
      "border-radius:8px;border:1px solid #E30613;background:#E30613;color:#fff;font-size:12px;font-weight:700;" +
      "cursor:pointer;white-space:nowrap;transition:transform .08s ease}" +
      ".bulk-delete-btn.visible{display:inline-flex}" +
      ".bulk-delete-btn[disabled]{opacity:.55;cursor:not-allowed}" +
      ".cart-status{display:none;font-size:12px;font-weight:600;padding:8px 10px;border-radius:8px;" +
      "background:rgba(219,68,55,.14);border:1px solid var(--red-color,#db4437);color:var(--red-color,#db4437)}" +
      ".cart-status.visible{display:block}" +
      ".cart-empty{display:none;padding:18px 10px;text-align:center;font-size:13px;color:var(--secondary-text-color)}" +
      ".cart-empty.visible{display:block}" +
      ".cart-list{display:flex;flex-direction:column;gap:4px}" +
      ".cart-row{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.18));" +
      "background:var(--ha-card-background,var(--card-background-color,#fff));box-sizing:border-box;" +
      "transition:opacity .15s ease}" +
      ".row.pending{opacity:.78}" +
      ".row.removing{opacity:.42}" +
      ".cart-check{width:16px;height:16px;margin:0;cursor:pointer;flex-shrink:0;accent-color:#E30613}" +
      ".cart-thumb{width:36px;height:36px;border-radius:6px;overflow:hidden;flex-shrink:0;" +
      "display:flex;align-items:center;justify-content:center;" +
      "background:var(--secondary-background-color,rgba(127,127,127,.1))}" +
      ".cart-thumb-img{width:100%;height:100%;object-fit:contain;display:block;background:#fff}" +
      ".cart-thumb-fallback{--mdc-icon-size:20px;color:var(--secondary-text-color);display:inline-flex}" +
      ".cart-info{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:1px;text-align:right}" +
      ".cart-name-link{display:inline-flex;align-items:center;gap:4px;font-size:13px;font-weight:600;" +
      "line-height:1.25;color:var(--primary-text-color);text-decoration:none;max-width:100%;word-break:break-word}" +
      ".cart-name-link:hover{text-decoration:underline;color:var(--primary-color,#03a9f4)}" +
      ".cart-name-text{font-size:13px;font-weight:600;line-height:1.25;word-break:break-word}" +
      ".ext-icon{--mdc-icon-size:12px;opacity:.55;flex-shrink:0;display:inline-flex}" +
      ".cart-attr{font-size:11px;line-height:1.25;color:var(--secondary-text-color);white-space:nowrap;" +
      "overflow:hidden;text-overflow:ellipsis}" +
      ".cart-qty-wrap{display:inline-flex;align-items:center;gap:5px;flex-shrink:0}" +
      ".cart-qty{display:inline-flex;align-items:center;gap:2px;direction:ltr;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.25));border-radius:6px;padding:1px;flex-shrink:0}" +
      ".cart-qty-btn{width:24px;height:24px;border:none;border-radius:5px;background:transparent;" +
      "color:var(--primary-text-color);font-size:14px;font-weight:700;cursor:pointer;" +
      "display:inline-flex;align-items:center;justify-content:center;padding:0;transition:transform .08s ease}" +
      ".cart-qty-btn[disabled]{opacity:.45;cursor:not-allowed}" +
      ".cart-qty-val{min-width:18px;text-align:center;font-size:12px;font-weight:600}" +
      ".cart-qty-readonly{font-size:12px;font-weight:600;color:var(--secondary-text-color);" +
      "padding:2px 6px;border-radius:6px;background:var(--secondary-background-color,rgba(127,127,127,.1));" +
      "white-space:nowrap;flex-shrink:0}" +
      ".cart-spinner{width:12px;height:12px;border-radius:50%;box-sizing:border-box;" +
      "border:2px solid var(--divider-color,rgba(127,127,127,.3));border-top-color:#E30613;" +
      "animation:shufersal-spin .65s linear infinite;flex-shrink:0}" +
      ".cart-removing-badge{display:inline-flex;align-items:center;padding:2px 7px;border-radius:9999px;" +
      "font-size:11px;font-weight:700;background:rgba(227,6,19,.12);color:#E30613;" +
      "white-space:nowrap;flex-shrink:0}" +
      ".cart-price{font-size:13px;font-weight:700;white-space:nowrap;flex-shrink:0;min-width:52px;text-align:left}" +
      ".cart-del-btn{width:26px;height:26px;border:none;border-radius:6px;background:transparent;" +
      "color:var(--secondary-text-color);font-size:13px;font-weight:700;cursor:pointer;" +
      "display:inline-flex;align-items:center;justify-content:center;padding:0;flex-shrink:0;" +
      "transition:transform .08s ease}" +
      ".cart-del-btn:hover{color:#E30613;background:rgba(227,6,19,.08)}" +
      ".cart-del-btn[disabled]{opacity:.45;cursor:not-allowed}" +
      ".cart-qty-btn:active:not([disabled]),.cart-del-btn:active:not([disabled]),.bulk-delete-btn:active:not([disabled]){transform:scale(0.92)}" +
      ".bulk-delete-btn:focus-visible,.cart-qty-btn:focus-visible,.cart-del-btn:focus-visible,.cart-name-link:focus-visible{" +
      "outline:2px solid var(--primary-color,#03a9f4);outline-offset:1px}";

    const card = document.createElement("ha-card");
    card.setAttribute("dir", "rtl");
    this._card = card;

    // Header bar
    const hdr = document.createElement("div");
    hdr.className = "cart-hdr";

    const hdrStart = document.createElement("div");
    hdrStart.className = "cart-hdr-start";

    const hdrIcon = document.createElement("ha-icon");
    hdrIcon.className = "cart-hdr-icon";
    hdrIcon.setAttribute("icon", "mdi:cart");

    this._titleEl = document.createElement("span");
    this._titleEl.className = "cart-title";
    this._titleEl.textContent = DEFAULT_CART_TITLE;

    this._countBadge = document.createElement("span");
    this._countBadge.className = "count-badge";
    this._countBadge.textContent = "0";

    hdrStart.append(hdrIcon, this._titleEl, this._countBadge);

    this._bulkDeleteBtn = document.createElement("button");
    this._bulkDeleteBtn.type = "button";
    this._bulkDeleteBtn.className = "bulk-delete-btn";
    this._bulkDeleteBtn.textContent = "מחק מסומנים (0)";
    this._bulkDeleteBtn.addEventListener("click", () => this._removeSelected());

    hdr.append(hdrStart, this._bulkDeleteBtn);

    // Status error toast
    this._statusEl = document.createElement("div");
    this._statusEl.className = "cart-status";
    this._statusEl.setAttribute("role", "alert");

    // Empty state
    this._emptyEl = document.createElement("div");
    this._emptyEl.className = "cart-empty visible";
    this._emptyEl.textContent = "העגלה ריקה כרגע";

    // Lines list
    this._listEl = document.createElement("div");
    this._listEl.className = "cart-list";

    card.append(hdr, this._statusEl, this._emptyEl, this._listEl);
    this.shadowRoot.append(style, card);
  }

  _resolveEntryId() {
    if (typeof this._config?.entry_id === "string" && this._config.entry_id.trim()) {
      return this._config.entry_id.trim();
    }
    const acct =
      this._cachedAccount ||
      (this._hass ? selectAccount(discoverAccountsCached(this._hass), this._config?.device_id) : null);
    return acct?.entryId || null;
  }

  _setStatus(msg) {
    if (this._toastTimer !== null) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    this._statusEl.textContent = msg || "";
    this._statusEl.className = msg ? "cart-status visible" : "cart-status";
    if (msg) {
      const t = setTimeout(() => {
        if (this._toastTimer === t) {
          this._toastTimer = null;
          this._statusEl.textContent = "";
          this._statusEl.className = "cart-status";
        }
      }, 5000);
      if (typeof t?.unref === "function") t.unref();
      this._toastTimer = t;
    }
  }

  _syncBulkDeleteButton() {
    const count = this._selectedCodes.size;
    if (count > 0) {
      this._bulkDeleteBtn.textContent = `מחק מסומנים (${count})`;
      this._bulkDeleteBtn.className = "bulk-delete-btn visible";
    } else {
      this._bulkDeleteBtn.textContent = "מחק מסומנים (0)";
      this._bulkDeleteBtn.className = "bulk-delete-btn";
    }
  }

  _cancelPendingTimer(code) {
    const existing = this._pendingTimers.get(code);
    if (existing !== undefined) {
      clearTimeout(existing);
      this._pendingTimers.delete(code);
    }
  }

  _getDisplayedQty(code, fallback = 1) {
    if (this._optimisticQty.has(code)) {
      return this._optimisticQty.get(code);
    }
    if (this._removing.has(code)) {
      return 0;
    }
    if (this._serverQtyByCode.has(code)) {
      return this._serverQtyByCode.get(code);
    }
    return fallback;
  }

  _createThumb(imageUrl, altText) {
    const box = document.createElement("div");
    box.className = "cart-thumb";

    const fallback = document.createElement("ha-icon");
    fallback.className = "cart-thumb-fallback";
    fallback.setAttribute("icon", "mdi:shopping-outline");

    if (isSafeImageUrl(imageUrl)) {
      const safeUrl = imageUrl.trim();
      const img = document.createElement("img");
      img.className = "cart-thumb-img";
      img.src = safeUrl;
      img.setAttribute("src", safeUrl);
      img.alt = altText;
      img.setAttribute("alt", altText);
      img.loading = "lazy";
      img.setAttribute("loading", "lazy");
      img.referrerPolicy = "no-referrer";
      img.setAttribute("referrerpolicy", "no-referrer");

      fallback.style.display = "none";
      img.addEventListener("error", () => {
        img.style.display = "none";
        fallback.style.display = "inline-flex";
      });
      box.append(img, fallback);
    } else {
      box.appendChild(fallback);
    }
    return box;
  }

  _adjustQuantity(code, delta) {
    if (!this._hass || !code) return;
    const current = this._getDisplayedQty(code, 1);
    const nextQty = Math.min(99, Math.max(0, current + delta));
    if (nextQty === current && this._optimisticQty.has(code)) return;

    this._setStatus("");
    this._cancelPendingTimer(code);
    const gen = (this._itemGen.get(code) || 0) + 1;
    this._itemGen.set(code, gen);

    this._optimisticQty.set(code, nextQty);
    if (nextQty === 0) {
      this._removing.add(code);
    } else {
      this._removing.delete(code);
    }

    this._render(true);

    const timerId = setTimeout(() => {
      this._pendingTimers.delete(code);
      this._commitQuantity(code, nextQty, gen);
    }, CART_QTY_DEBOUNCE_MS);
    this._pendingTimers.set(code, timerId);
  }

  async _commitQuantity(code, targetQty, gen) {
    if (!this._hass || !code || this.isConnected === false) return null;
    if (gen !== this._itemGen.get(code)) return null;

    this._inFlightGen.set(code, gen);
    this._inFlight.add(code);
    this._render(true);

    try {
      const entryId = this._resolveEntryId();
      if (targetQty > 0) {
        const resp = await callServiceWithResponse(this._hass, DOMAIN, "add_to_cart", {
          product_code: code,
          quantity: Math.max(1, Math.min(99, Math.trunc(targetQty))),
          increment: false,
          ...(entryId ? { entry_id: entryId } : {}),
        });
        if (this._inFlightGen.get(code) === gen) {
          this._inFlight.delete(code);
        }
        if (gen === this._itemGen.get(code) && this._serverQtyByCode.get(code) === targetQty) {
          this._optimisticQty.delete(code);
        }
        if (this.isConnected !== false) this._render(true);
        return resp;
      }

      const resp = await callServiceWithResponse(
        this._hass,
        DOMAIN,
        "remove_from_cart",
        {
          product_codes: [code],
          ...(entryId ? { entry_id: entryId } : {}),
        },
        false
      );
      if (this._inFlightGen.get(code) === gen) {
        this._inFlight.delete(code);
      }
      if (gen === this._itemGen.get(code)) {
        this._selectedCodes.delete(code);
        if (!this._serverQtyByCode.has(code)) {
          this._removing.delete(code);
          this._optimisticQty.delete(code);
        }
        this._syncBulkDeleteButton();
      }
      if (this.isConnected !== false) this._render(true);
      return resp;
    } catch (err) {
      if (this._inFlightGen.get(code) === gen) {
        this._inFlight.delete(code);
      }
      if (gen === this._itemGen.get(code)) {
        this._optimisticQty.delete(code);
        this._removing.delete(code);
        if (this.isConnected !== false) {
          const prefix = targetQty > 0 ? "שגיאה בעדכון כמות" : "שגיאה במחיקה מהעגלה";
          this._setStatus(`${prefix}: ${cleanLabel(err?.message, "שגיאה לא ידועה")}`);
          this._render(true);
        }
      }
      return null;
    }
  }

  async _removeProducts(codes, triggerBtn = null) {
    if (!this._hass || !Array.isArray(codes) || !codes.length) return null;
    const cleanCodes = codes.map((c) => cleanLabel(c, "")).filter(Boolean);
    if (!cleanCodes.length) return null;

    this._setStatus("");
    const gens = new Map();
    for (const c of cleanCodes) {
      this._cancelPendingTimer(c);
      const gen = (this._itemGen.get(c) || 0) + 1;
      this._itemGen.set(c, gen);
      this._inFlightGen.set(c, gen);
      gens.set(c, gen);
      this._optimisticQty.delete(c);
      this._removing.add(c);
      this._inFlight.add(c);
    }
    if (triggerBtn) triggerBtn.disabled = true;

    this._render(true);

    try {
      const entryId = this._resolveEntryId();
      const resp = await callServiceWithResponse(
        this._hass,
        DOMAIN,
        "remove_from_cart",
        {
          product_codes: cleanCodes,
          ...(entryId ? { entry_id: entryId } : {}),
        },
        false
      );
      for (const c of cleanCodes) {
        const gen = gens.get(c);
        if (this._inFlightGen.get(c) === gen) {
          this._inFlight.delete(c);
        }
        if (gen === this._itemGen.get(c)) {
          this._selectedCodes.delete(c);
          if (!this._serverQtyByCode.has(c)) {
            this._removing.delete(c);
          }
        }
      }
      this._syncBulkDeleteButton();
      if (this.isConnected !== false) this._render(true);
      return resp;
    } catch (err) {
      for (const c of cleanCodes) {
        const gen = gens.get(c);
        if (this._inFlightGen.get(c) === gen) {
          this._inFlight.delete(c);
        }
        if (gen === this._itemGen.get(c)) {
          this._removing.delete(c);
          this._optimisticQty.delete(c);
        }
      }
      if (this.isConnected !== false) {
        this._setStatus(`שגיאה במחיקה מהעגלה: ${cleanLabel(err?.message, "שגיאה לא ידועה")}`);
        this._render(true);
      }
      return null;
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async _removeSelected() {
    const selected = Array.from(this._selectedCodes);
    if (!selected.length) return null;
    const prevRows = Array.from(this._listEl.children);
    const res = await this._removeProducts(selected, this._bulkDeleteBtn);
    if (this._selectedCodes.size === 0) {
      for (const row of [...prevRows, ...this._listEl.children]) {
        const first = row.children?.[0];
        if (first && first.tagName === "INPUT") {
          first.checked = false;
        }
      }
    }
    return res;
  }

  _render(force = false) {
    const hass = this._hass;
    if (!hass) return;

    if (
      hass.entities !== this._lastEntities ||
      hass.devices !== this._lastDevices ||
      this._cachedAccount === null
    ) {
      this._lastEntities = hass.entities;
      this._lastDevices = hass.devices;
      this._cachedAccount = selectAccount(discoverAccountsCached(hass), this._config.device_id);
      this._lastCartEntityId = null;
      this._lastCartStateObj = undefined;
    }

    const entityId = isValidEntityId(this._config?.entity)
      ? this._config.entity
      : this._cachedAccount?.roles?.cart_items || null;
    const states = hass.states || {};
    const stateObj = entityId && Object.hasOwn(states, entityId) ? states[entityId] : undefined;

    const stateChanged =
      entityId !== this._lastCartEntityId || stateObj !== this._lastCartStateObj;
    if (!force && !stateChanged && this._renderCount > 0) {
      return;
    }
    this._lastCartEntityId = entityId;
    this._lastCartStateObj = stateObj;
    this._renderCount++;

    const rawLines = Array.isArray(stateObj?.attributes?.lines) ? stateObj.attributes.lines : [];
    const lines = rawLines.filter((line) => line && typeof line === "object" && cleanLabel(line.code, ""));

    const liveCodes = new Set();
    this._serverQtyByCode.clear();
    for (const l of lines) {
      const c = cleanLabel(l.code, "");
      liveCodes.add(c);
      const qn = Number(l.quantity);
      const q = Number.isFinite(qn) && qn > 0 ? qn : 1;
      this._serverQtyByCode.set(c, Math.max(1, Math.trunc(q)));
    }

    for (const c of Array.from(this._selectedCodes)) {
      if (!liveCodes.has(c)) this._selectedCodes.delete(c);
    }

    if (stateChanged) {
      for (const c of Array.from(this._optimisticQty.keys())) {
        if (!this._pendingTimers.has(c) && !this._inFlight.has(c)) {
          this._optimisticQty.delete(c);
        }
      }
      for (const c of Array.from(this._removing)) {
        if (!liveCodes.has(c) || (!this._pendingTimers.has(c) && !this._inFlight.has(c))) {
          this._removing.delete(c);
        }
      }
    }

    this._countBadge.textContent = String(lines.length);
    this._syncBulkDeleteButton();
    this._listEl.textContent = "";

    if (!lines.length) {
      this._emptyEl.className = "cart-empty visible";
      return;
    }
    this._emptyEl.className = "cart-empty";

    for (const line of lines) {
      const code = cleanLabel(line.code, "");
      const name = cleanLabel(line.name, code);
      const sellingMethod = line.selling_method
        ? String(line.selling_method).trim().toUpperCase()
        : "BY_UNIT";
      const isByUnit = sellingMethod === "BY_UNIT";
      const qtyNum = Number(line.quantity);
      const qty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
      const intQty = Math.max(1, Math.trunc(qty));
      const displayedQty = this._optimisticQty.has(code) ? this._optimisticQty.get(code) : intQty;
      const isRemoving = this._removing.has(code);
      const isPending = this._inFlight.has(code) && !isRemoving;
      const lockRemoveControls = isRemoving && !this._pendingTimers.has(code);

      const row = document.createElement("div");
      row.className = `cart-row row${isRemoving ? " removing" : isPending ? " pending" : ""}`;

      // 1. Checkbox
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "cart-check";
      cb.checked = this._selectedCodes.has(code);
      cb.disabled = isRemoving;
      cb.setAttribute("aria-label", `בחר ${name}`);
      cb.addEventListener("change", () => {
        if (cb.checked) {
          this._selectedCodes.add(code);
        } else {
          this._selectedCodes.delete(code);
        }
        this._syncBulkDeleteButton();
      });

      // 2. 36x36 thumbnail with mdi:shopping-outline fallback
      const thumb = this._createThumb(line.image_url, name);

      // 3. Name link + attribution sub-line
      const info = document.createElement("div");
      info.className = "cart-info";

      const prodUrl = resolveProductUrl(line.product_url, code);
      if (prodUrl) {
        const link = document.createElement("a");
        link.className = "cart-name-link";
        link.href = prodUrl;
        link.setAttribute("href", prodUrl);
        link.target = "_blank";
        link.setAttribute("target", "_blank");
        link.rel = "noopener noreferrer";
        link.setAttribute("rel", "noopener noreferrer");
        link.setAttribute("dir", "auto");

        const nameSpan = document.createElement("span");
        nameSpan.className = "cart-name-text";
        nameSpan.textContent = name;

        const extIcon = document.createElement("ha-icon");
        extIcon.className = "ext-icon";
        extIcon.setAttribute("icon", "mdi:open-in-new");

        link.append(nameSpan, extIcon);
        info.appendChild(link);
      } else {
        const nameSpan = document.createElement("span");
        nameSpan.className = "cart-name-text";
        nameSpan.setAttribute("dir", "auto");
        nameSpan.textContent = name;
        info.appendChild(nameSpan);
      }

      const attrText = formatAttribution(line.added_by, line.updated_by);
      if (attrText) {
        const attrEl = document.createElement("div");
        attrEl.className = "cart-attr";
        attrEl.textContent = attrText;
        info.appendChild(attrEl);
      }

      // 4. Compact quantity controls (for BY_UNIT) or read-only qty + pending spinner / removing badge
      const qtyWrap = document.createElement("div");
      qtyWrap.className = "cart-qty-wrap";

      if (isByUnit) {
        const stepper = document.createElement("div");
        stepper.className = "cart-qty";

        const decBtn = document.createElement("button");
        decBtn.type = "button";
        decBtn.className = "cart-qty-btn cart-qty-dec";
        decBtn.setAttribute("aria-label", "הפחת כמות");
        decBtn.textContent = "-";
        decBtn.disabled = lockRemoveControls;
        decBtn.addEventListener("click", () => {
          this._adjustQuantity(code, -1);
        });

        const qtyVal = document.createElement("span");
        qtyVal.className = "cart-qty-val";
        qtyVal.textContent = String(displayedQty);

        const incBtn = document.createElement("button");
        incBtn.type = "button";
        incBtn.className = "cart-qty-btn cart-qty-inc";
        incBtn.setAttribute("aria-label", "הוסף כמות");
        incBtn.textContent = "+";
        incBtn.disabled = lockRemoveControls;
        incBtn.addEventListener("click", () => {
          this._adjustQuantity(code, 1);
        });

        stepper.append(decBtn, qtyVal, incBtn);
        qtyWrap.appendChild(stepper);
      } else {
        const ro = document.createElement("span");
        ro.className = "cart-qty-readonly";
        ro.textContent = String(qty);
        qtyWrap.appendChild(ro);
      }

      if (isPending) {
        const spinner = document.createElement("span");
        spinner.className = "cart-spinner";
        spinner.setAttribute("aria-hidden", "true");
        qtyWrap.appendChild(spinner);
      } else if (isRemoving) {
        const remBadge = document.createElement("span");
        remBadge.className = "cart-removing-badge";
        remBadge.textContent = "מוחק...";
        qtyWrap.appendChild(remBadge);
      }

      // 5. Line price (₪)
      const priceEl = document.createElement("span");
      priceEl.className = "cart-price";
      priceEl.textContent = formatShekelsHe(line.line_total) || "";

      // 6. Single-item delete button (✕)
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "cart-del-btn";
      delBtn.setAttribute("aria-label", `הסר ${name}`);
      delBtn.textContent = "✕";
      delBtn.disabled = isRemoving;
      delBtn.addEventListener("click", () => {
        this._removeProducts([code], delBtn);
      });

      row.append(cb, thumb, info, qtyWrap, priceEl, delBtn);
      this._listEl.appendChild(row);
    }
  }
}

class ShufersalDashboardStrategy extends HTMLElement {
  static noEditor = true;
  static registryDependencies = ["entities", "devices"];

  static shouldRegenerate(_config, oldHass, newHass) {
    return shouldRegenerateStrategy(oldHass, newHass);
  }

  static getCreateSuggestions() {
    return { title: "Shufersal Shopping", icon: "mdi:cart-outline" };
  }

  static async generate(config, hass) {
    const accounts = discoverAccountsCached(hass);
    if (!accounts.length) {
      return {
        title: cleanLabel(config?.title, "Shufersal Shopping"),
        views: [
          {
            title: "Shufersal Shopping",
            path: "shufersal",
            icon: "mdi:cart-outline",
            ...buildEmptyViewBody(),
          },
        ],
      };
    }
    const caps = detectCapabilities(hass);
    const used = new Set();
    const views = accounts.map((acct, idx) => ({
      title: accounts.length === 1 ? "Shufersal Shopping" : acct.name,
      path: uniqueDashboardViewPath(acct.name, idx, accounts.length, used),
      icon: "mdi:cart-outline",
      ...buildAccountViewBody(acct, caps),
    }));
    return { title: cleanLabel(config?.title, "Shufersal Shopping"), views };
  }
}

class ShufersalViewStrategy extends HTMLElement {
  static registryDependencies = ["entities", "devices"];

  static shouldRegenerate(_config, oldHass, newHass) {
    return shouldRegenerateStrategy(oldHass, newHass);
  }

  static async generate(config, hass) {
    const accounts = discoverAccountsCached(hass);
    const acct = selectAccount(accounts, config?.device_id);
    const body = acct
      ? buildAccountViewBody(acct, detectCapabilities(hass))
      : buildEmptyViewBody();

    const out = { ...body };
    if (typeof config?.title === "string" && config.title.trim()) {
      out.title = cleanLabel(config.title);
    }
    if (typeof config?.path === "string" && config.path.trim()) {
      out.path = slugifyPath(config.path);
    }
    if (typeof config?.icon === "string" && config.icon.trim()) {
      out.icon = cleanLabel(config.icon);
    }
    return out;
  }
}

class ShufersalSectionStrategy extends HTMLElement {
  static registryDependencies = ["entities", "devices"];

  static shouldRegenerate(_config, oldHass, newHass) {
    return shouldRegenerateStrategy(oldHass, newHass);
  }

  static getStubConfig(hass) {
    const accounts = discoverAccountsCached(hass);
    return {
      type: `custom:${DOMAIN}`,
      ...(accounts[0] ? { device_id: accounts[0].deviceId } : {}),
    };
  }

  static getConfigElement() {
    return document.createElement("shufersal-section-strategy-editor");
  }

  static async generate(config, hass) {
    const accounts = discoverAccountsCached(hass);
    const acct = selectAccount(accounts, config?.device_id);
    return buildCompactSection(acct, config, detectCapabilities(hass));
  }
}

class ShufersalSectionStrategyEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = { type: `custom:${DOMAIN}` };
    this._hass = null;
    this._rendered = false;
    this._lastEntities = null;
    this._lastDevices = null;
  }

  setConfig(config) {
    this._config = { type: `custom:${DOMAIN}`, ...(config || {}) };
    this._syncValues();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._rendered) this._build();
    if (hass?.entities !== this._lastEntities || hass?.devices !== this._lastDevices) {
      this._lastEntities = hass?.entities || null;
      this._lastDevices = hass?.devices || null;
      this._syncOptions();
    }
  }

  _emit(patch) {
    const next = { ...this._config, ...patch };
    for (const k of ["device_id", "title", "navigation_path"]) {
      if (!next[k]) delete next[k];
    }
    this._config = next;
    this.dispatchEvent(
      new CustomEvent("config-changed", { detail: { config: next }, bubbles: true, composed: true })
    );
  }

  _build() {
    this._rendered = true;
    const root = this.shadowRoot;
    const style = document.createElement("style");
    style.textContent =
      ".wrap{display:flex;flex-direction:column;gap:12px;padding:8px 0;font-family:var(--paper-font-body1_-_font-family,sans-serif)}" +
      "label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--secondary-text-color)}" +
      "select,input{padding:8px;border-radius:6px;border:1px solid var(--divider-color,#888);background:var(--card-background-color,transparent);color:var(--primary-text-color);font-size:14px}" +
      ".err{font-size:12px;color:var(--error-color,#db4437);min-height:1em}";
    const wrap = document.createElement("div");
    wrap.className = "wrap";

    const lDev = document.createElement("label");
    lDev.textContent = "Shufersal Account";
    this._sel = document.createElement("select");
    this._sel.addEventListener("change", () => this._emit({ device_id: this._sel.value }));
    lDev.appendChild(this._sel);

    const lTitle = document.createElement("label");
    lTitle.textContent = "Section title (optional)";
    this._titleIn = document.createElement("input");
    this._titleIn.type = "text";
    this._titleIn.placeholder = "Shufersal Shopping";
    this._titleIn.addEventListener("input", () => this._emit({ title: this._titleIn.value }));
    this._titleIn.addEventListener("change", () => {
      const trimmed = this._titleIn.value.trim();
      this._titleIn.value = trimmed;
      this._emit({ title: trimmed });
    });
    lTitle.appendChild(this._titleIn);

    const lNav = document.createElement("label");
    lNav.textContent = "Heading tap path (optional, e.g. /shufersal)";
    this._navIn = document.createElement("input");
    this._navIn.type = "text";
    this._navIn.placeholder = "/shufersal";
    this._navErr = document.createElement("span");
    this._navErr.className = "err";
    this._navIn.addEventListener("change", () => {
      const v = this._navIn.value.trim();
      if (!v || isSafeNavPath(v)) {
        this._navErr.textContent = "";
        this._emit({ navigation_path: v });
      } else {
        this._navErr.textContent = "Path must start with '/' (e.g. /shufersal) without spaces or '//'.";
      }
    });
    lNav.append(this._navIn, this._navErr);

    wrap.append(lDev, lTitle, lNav);
    root.append(style, wrap);
    this._syncValues();
  }

  _syncOptions() {
    if (!this._sel || !this._hass) return;
    const accts = discoverAccountsCached(this._hass);
    const sig = accts.map((a) => `${a.deviceId}:${a.name}`).join("|");
    if (sig === this._optSig) return;
    this._optSig = sig;
    this._sel.textContent = "";
    const autoOpt = document.createElement("option");
    autoOpt.value = "";
    autoOpt.textContent = "Auto (first account)";
    this._sel.appendChild(autoOpt);
    for (const a of accts) {
      const opt = document.createElement("option");
      opt.value = a.deviceId;
      opt.textContent = a.name;
      this._sel.appendChild(opt);
    }
    this._sel.value = this._config.device_id || "";
  }

  _syncValues() {
    if (!this._rendered) return;
    const active = this.shadowRoot.activeElement;
    if (active !== this._sel) this._sel.value = this._config.device_id || "";
    if (active !== this._titleIn) this._titleIn.value = this._config.title || "";
    if (active !== this._navIn) {
      this._navIn.value = this._config.navigation_path || "";
      this._navErr.textContent = "";
    }
  }
}

class ShufersalStatusBadge extends HTMLElement {
  static getStubConfig() {
    return { type: "custom:shufersal-status-badge", name: "Shufersal" };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "name", selector: { text: {} } },
        { name: "device_id", selector: { device: { integration: DOMAIN } } },
        { name: "navigation_path", selector: { text: {} } },
      ],
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._lastSig = "";
    this._entityId = null;
    this._cachedAccount = null;
    this._lastEntities = null;
    this._lastDevices = null;
    this._lastRoleRefs = null;
    this._renderCount = 0;
    this._buildDom();
  }

  setConfig(config) {
    if (config && config.navigation_path && !isSafeNavPath(config.navigation_path)) {
      throw new Error("navigation_path must be a relative Home Assistant path starting with '/'");
    }
    this._config = { ...(config || {}) };
    this._cachedAccount = null;
    this._lastEntities = null;
    this._lastRoleRefs = null;
    this._lastSig = "";
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  _buildDom() {
    const style = document.createElement("style");
    style.textContent =
      ":host{display:inline-flex}" +
      ".pill{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 12px 0 8px;" +
      "border-radius:var(--ha-badge-border-radius,9999px);" +
      "background:var(--ha-card-background,var(--card-background-color,#fff));" +
      "border:var(--ha-card-border-width,1px) solid var(--ha-card-border-color,var(--divider-color,rgba(0,0,0,.12)));" +
      "box-shadow:var(--ha-card-box-shadow,none);cursor:pointer;user-select:none;" +
      "color:var(--primary-text-color);font-family:var(--paper-font-body1_-_font-family,inherit);" +
      "line-height:1.15;box-sizing:border-box}" +
      ".pill:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}" +
      "ha-icon{--mdc-icon-size:18px;display:inline-flex;flex-shrink:0}" +
      ".txt{display:flex;flex-direction:column;min-width:0}" +
      ".lbl{font-size:10px;font-weight:500;color:var(--secondary-text-color);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:140px}" +
      ".val{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:160px}";

    this._pill = document.createElement("div");
    this._pill.className = "pill";
    this._pill.setAttribute("role", "button");
    this._pill.setAttribute("tabindex", "0");
    this._pill.addEventListener("click", () => this._onActivate());
    this._pill.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        this._onActivate();
      }
    });

    this._icon = document.createElement("ha-icon");
    const txt = document.createElement("div");
    txt.className = "txt";
    this._lbl = document.createElement("span");
    this._lbl.className = "lbl";
    this._val = document.createElement("span");
    this._val.className = "val";
    txt.append(this._lbl, this._val);
    this._pill.append(this._icon, txt);
    this.shadowRoot.append(style, this._pill);
  }

  _onActivate() {
    const nav = this._config.navigation_path;
    if (isSafeNavPath(nav)) {
      window.history.pushState(null, "", nav);
      window.dispatchEvent(new Event("location-changed"));
      return;
    }
    if (this._entityId && isValidEntityId(this._entityId)) {
      this.dispatchEvent(
        new CustomEvent("hass-more-info", {
          detail: { entityId: this._entityId },
          bubbles: true,
          composed: true,
        })
      );
    }
  }

  _render() {
    const hass = this._hass;
    if (!hass) return;

    if (
      hass.entities !== this._lastEntities ||
      hass.devices !== this._lastDevices ||
      this._cachedAccount === null
    ) {
      this._lastEntities = hass.entities;
      this._lastDevices = hass.devices;
      this._cachedAccount = selectAccount(discoverAccountsCached(hass), this._config.device_id);
      this._lastRoleRefs = null;
    }

    const acct = this._cachedAccount;
    const states = hass.states || {};
    if (acct && this._lastRoleRefs) {
      let changed = false;
      for (let i = 0; i < BADGE_WATCH_ROLES.length; i++) {
        const eid = acct.roles[BADGE_WATCH_ROLES[i]];
        const cur = eid && Object.hasOwn(states, eid) ? states[eid] : undefined;
        if (cur !== this._lastRoleRefs[i]) {
          changed = true;
          break;
        }
      }
      if (!changed) return;
    }
    if (acct) {
      this._lastRoleRefs = BADGE_WATCH_ROLES.map((rk) => {
        const eid = acct.roles[rk];
        return eid && Object.hasOwn(states, eid) ? states[eid] : undefined;
      });
    }

    this._renderCount++;
    const info = computeBadgeState(acct, hass, this._config.name);
    const sig = `${info.icon}|${info.color}|${info.label}|${info.value}|${info.entityId || ""}`;
    if (sig === this._lastSig) return;
    this._lastSig = sig;
    this._entityId = info.entityId;
    this._icon.setAttribute("icon", info.icon);
    this._icon.style.color = BADGE_COLOR_VARS[info.color] || BADGE_COLOR_VARS["blue-grey"];
    this._lbl.textContent = info.label;
    this._val.textContent = info.value;
    this._pill.setAttribute("aria-label", `${info.label}: ${info.value}`);
  }
}

function registerAll() {
  const defs = [
    ["shufersal-scanner-card", ShufersalScannerCard],
    ["shufersal-cart-card", ShufersalCartCard],
    [`ll-strategy-dashboard-${DOMAIN}`, ShufersalDashboardStrategy],
    [`ll-strategy-view-${DOMAIN}`, ShufersalViewStrategy],
    [`ll-strategy-section-${DOMAIN}`, ShufersalSectionStrategy],
    ["shufersal-section-strategy-editor", ShufersalSectionStrategyEditor],
    ["shufersal-status-badge", ShufersalStatusBadge],
  ];
  for (const [tag, cls] of defs) {
    if (!customElements.get(tag)) {
      customElements.define(tag, cls);
    }
  }

  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === "shufersal-scanner-card")) {
    window.customCards.push({
      type: "shufersal-scanner-card",
      name: "Shufersal Search & Barcode Scanner",
      description:
        "Hebrew RTL live Shufersal product search with images, previous-order priority, and live camera/HID barcode scanning directly into your cart.",
      preview: true,
      documentationURL: DOCS_URL,
    });
  }
  if (!window.customCards.some((c) => c.type === "shufersal-cart-card")) {
    window.customCards.push({
      type: "shufersal-cart-card",
      name: "Shufersal Live Cart",
      description:
        "Compact Hebrew RTL live Shufersal cart with product thumbnails, Shufersal links, attribution, inline quantity steppers, and bulk delete.",
      preview: true,
      documentationURL: DOCS_URL,
    });
  }

  window.customStrategies = window.customStrategies || [];
  const strategies = [
    {
      type: DOMAIN,
      strategyType: "dashboard",
      name: "Shufersal Shopping",
      description:
        "Auto-generated Shufersal Online shopping dashboard with live Hebrew product search, barcode scanner, live cart, and delivery tracking.",
      documentationURL: DOCS_URL,
    },
    {
      type: DOMAIN,
      strategyType: "section",
      name: "Shufersal Shopping",
      description:
        "Compact search, barcode scanner, and Shufersal cart summary section for any dashboard view.",
      documentationURL: DOCS_URL,
    },
  ];
  for (const s of strategies) {
    if (!window.customStrategies.some((x) => x.type === s.type && x.strategyType === s.strategyType)) {
      window.customStrategies.push(s);
    }
  }

  window.customBadges = window.customBadges || [];
  if (!window.customBadges.some((b) => b.type === "shufersal-status-badge")) {
    window.customBadges.push({
      type: "shufersal-status-badge",
      name: "Shufersal Status",
      description:
        "Dynamic Shufersal status pill (Session Expired, Active Order, Cart items & total, or Empty Cart) with optional tap navigation.",
      preview: true,
      documentationURL: DOCS_URL,
    });
  }
}

if (typeof window !== "undefined" && typeof customElements !== "undefined") {
  registerAll();
}

export {
  ADD_BTN_SUCCESS_MS,
  CART_QTY_DEBOUNCE_MS,
  DEFAULT_CART_TITLE,
  DEFAULT_SCANNER_TITLE,
  DOCS_URL,
  DOMAIN,
  SCAN_COOLDOWN_MS,
  SEARCH_DEBOUNCE_MS,
  SEARCH_RESULT_LIMIT,
  SHUFERSAL_CART_URL,
  SHUFERSAL_PRODUCT_URL_PREFIX,
  ShufersalCartCard,
  ShufersalDashboardStrategy,
  ShufersalScannerCard,
  ShufersalSectionStrategy,
  ShufersalSectionStrategyEditor,
  ShufersalStatusBadge,
  ShufersalViewStrategy,
  callServiceWithResponse,
  computeBadgeState,
  detectCapabilities,
  discoverAccounts,
  discoverAccountsCached,
  formatAttribution,
  formatShekels,
  formatShekelsHe,
  haAtLeast,
  inferRole,
  isNumericBarcode,
  isSafeHttpsUrl,
  isSafeImageUrl,
  isSafeNavPath,
  isValidEntityId,
  resolveProductUrl,
  shouldRegenerateStrategy,
  sortSearchResults,
};
