/**
 * Shufersal Online — Built-in Home Assistant Barcode Scanner Card,
 * Dashboard Strategies & Status Badge.
 *
 * Provides:
 *  - Custom card         `custom:shufersal-scanner-card` (Live camera & manual barcode scanner)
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
const ENTITY_ID_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const SAFE_NAV_PATH_RE = /^\/(?!\/)[^\s"'<>\\\x00-\x1f\x7f]*$/;
const HA_VERSION_RE = /^(\d{4})\.(\d{1,2})/;
const SCAN_COOLDOWN_MS = 2500;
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

function formatShekels(val) {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "string" && ["unknown", "unavailable", "none"].includes(val.toLowerCase())) {
    return null;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return `₪${num.toFixed(2)}`;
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

function findShoppingListEntity(config, hass, excludeEntityId = null) {
  const states = hass?.states || {};
  const entities = hass?.entities || {};

  const isEligibleTodo = (id) => {
    if (!isValidEntityId(id) || !id.startsWith("todo.")) return false;
    if (id === excludeEntityId) return false;
    if (!Object.hasOwn(states, id)) return false;
    const reg = Object.hasOwn(entities, id) ? entities[id] : null;
    if (reg && (reg.platform === DOMAIN || reg.disabled_by || reg.hidden_by || reg.hidden)) {
      return false;
    }
    return true;
  };

  if (isEligibleTodo(config?.shopping_list_entity)) {
    return config.shopping_list_entity;
  }
  if (isEligibleTodo("todo.shopping_list")) {
    return "todo.shopping_list";
  }
  const todos = Object.keys(states).filter(isEligibleTodo).sort();
  if (!todos.length) return null;
  const preferred = todos.find((id) => id.includes("shopping") || id.includes("grocer"));
  return preferred || todos[0];
}

function shouldRegenerateStrategy(oldHass, newHass, checkTodo = false) {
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
  if (checkTodo) {
    const isExternalTodo = (id) =>
      id.startsWith("todo.") && (Object.hasOwn(entities, id) ? entities[id]?.platform !== DOMAIN : true);
    const hadTodo = Object.keys(oldStates).some(isExternalTodo);
    if (!hadTodo && Object.keys(newStates).some(isExternalTodo)) {
      return true;
    }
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

function countField(v) {
  if (Array.isArray(v)) return v.length;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function formatSyncSummary(resp) {
  if (!resp || typeof resp !== "object") {
    return "Shopping list sync triggered.";
  }
  const added = countField(resp.added);
  const already = countField(resp.already_in_cart);
  const ambiguous = countField(resp.ambiguous);
  const oos = countField(resp.out_of_stock);
  const byWeight = countField(resp.by_weight);
  const notFound = countField(resp.not_found);

  const parts = [];
  if (added > 0) parts.push(`Added ${added}`);
  if (already > 0) parts.push(`${already} already in cart`);
  if (ambiguous > 0) parts.push(`${ambiguous} ambiguous`);
  if (oos > 0) parts.push(`${oos} out of stock`);
  if (byWeight > 0) parts.push(`${byWeight} by weight`);
  if (notFound > 0) parts.push(`${notFound} not found`);

  return parts.length ? parts.join(", ") : "Shopping list is already synced.";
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

function buildAccountViewBody(account, shoppingListEntity, caps) {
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
          "Your Shufersal Online session expired. Open **Settings → Devices & services → Shufersal** to re-authenticate. Scanned barcodes will safely fall back to your Home Shopping List until reconnected.",
        grid_options: { columns: 6, rows: "auto" },
      },
    ];
    sections.push({
      type: "grid",
      column_span: 4,
      background: true,
      visibility: [{ condition: "state", entity: r.session_active, state_not: "on" }],
      cards: alertCards,
    });
  }

  // Section 1: Barcode Scanner & Quick Actions
  const scannerCards = [
    {
      type: "heading",
      heading: "Barcode Scanner & Quick Actions",
      icon: "mdi:barcode-scan",
      heading_style: "title",
    },
    {
      type: "custom:shufersal-scanner-card",
      title: "Barcode Scanner",
      ...(account.deviceId && account.deviceId !== "default" ? { device_id: account.deviceId } : {}),
      grid_options: { columns: 12, rows: "auto" },
    },
  ];
  const hasTotalAndSavings = Boolean(r.cart_total && r.cart_savings);
  if (r.cart_total) {
    scannerCards.push({
      type: "tile",
      entity: r.cart_total,
      name: "Cart Total",
      color: "green",
      grid_options: { columns: hasTotalAndSavings ? 6 : 12, rows: 1 },
    });
  }
  if (r.cart_savings) {
    scannerCards.push({
      type: "tile",
      entity: r.cart_savings,
      name: "Cart Savings",
      color: "teal",
      grid_options: { columns: hasTotalAndSavings ? 6 : 12, rows: 1 },
    });
  }
  if (r.last_scanned_product) {
    scannerCards.push({
      type: "tile",
      entity: r.last_scanned_product,
      name: "Last Scanned",
      color: "blue",
      grid_options: { columns: 12, rows: 1 },
    });
  }
  sections.push({ type: "grid", background: true, cards: scannerCards });

  // Section 2: Shufersal Live Cart
  const cartCards = [
    {
      type: "heading",
      heading: "Shufersal Live Cart",
      icon: "mdi:cart",
      heading_style: "title",
      ...(r.cart_items
        ? { badges: [{ type: "entity", entity: r.cart_items, show_state: true, color: "blue" }] }
        : {}),
    },
  ];
  if (r.shufersal_cart) {
    cartCards.push({
      type: "todo-list",
      entity: r.shufersal_cart,
      title: "Shufersal Cart",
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

  // Section 3: Home Shopping List
  const listCards = [
    {
      type: "heading",
      heading: "Home Shopping List",
      icon: "mdi:format-list-checks",
      heading_style: "title",
    },
  ];
  if (shoppingListEntity) {
    listCards.push({
      type: "todo-list",
      entity: shoppingListEntity,
      title: "Shopping List",
      grid_options: { columns: 12, rows: "auto" },
    });
  } else {
    listCards.push({
      type: "markdown",
      content:
        "No local Home Assistant `todo.*` shopping list was detected. Enable the built-in **Shopping List** or **Local To-do** integration to use offline fallback and one-tap sync.",
      grid_options: { columns: 12, rows: "auto" },
    });
  }
  if (r.sync_shopping_list) {
    listCards.push(
      makeActionCard(caps, {
        label: "Sync to Shufersal Cart",
        description: "Match & push shopping list items",
        icon: "mdi:cart-arrow-down",
        color: "green",
        columns: 12,
        rows: 1,
        tap_action: {
          action: "perform-action",
          perform_action: "button.press",
          target: { entity_id: r.sync_shopping_list },
        },
      })
    );
  }
  sections.push({ type: "grid", background: true, cards: listCards });

  // Section 4: Orders & Delivery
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
        description: "Build personal barcode dictionary",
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
    max_columns: 4,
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
      title: "Quick Barcode Scan",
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
  if (r.sync_shopping_list) {
    cards.push(
      makeActionCard(caps, {
        label: "Sync List to Cart",
        icon: "mdi:cart-arrow-down",
        color: "green",
        columns: 12,
        rows: 1,
        tap_action: {
          action: "perform-action",
          perform_action: "button.press",
          target: { entity_id: r.sync_shopping_list },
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
      title: "Shufersal Barcode Scanner",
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
      title: "Shufersal Barcode Scanner",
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
      title: "Shufersal Barcode Scanner",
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

    this._titleEl.textContent = cleanLabel(next.title, "Shufersal Barcode Scanner");
    this._qtyInput.value = String(next.default_quantity);
    this._camRow.style.display = next.show_camera === false ? "none" : "flex";
    this._syncSoundButton();
    this._updateSummaryPill();
  }

  set hass(hass) {
    this._hass = hass;
    this._updateSummaryPill();
  }

  disconnectedCallback() {
    this._stopCamera();
    if (this._audioCtx && typeof this._audioCtx.close === "function") {
      try {
        this._audioCtx.close();
      } catch {
        // ignore audio context cleanup errors
      }
      this._audioCtx = null;
    }
  }

  _buildDom() {
    const style = document.createElement("style");
    style.textContent =
      ":host{display:block}" +
      "ha-card{padding:14px;display:flex;flex-direction:column;gap:12px;" +
      "font-family:var(--paper-font-body1_-_font-family,inherit);color:var(--primary-text-color);box-sizing:border-box}" +
      ".hdr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}" +
      ".hdr-left{display:flex;align-items:center;gap:8px;min-width:0}" +
      ".hdr-icon{color:#E30613;--mdc-icon-size:22px;flex-shrink:0}" +
      ".title{font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".hdr-right{display:flex;align-items:center;gap:6px;flex-wrap:wrap}" +
      ".pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:9999px;" +
      "font-size:12px;font-weight:600;background:var(--secondary-background-color,rgba(127,127,127,.12));" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.2))}" +
      ".dot{width:8px;height:8px;border-radius:50%;background:var(--blue-grey-color,#607d8b);flex-shrink:0}" +
      ".dot.ok{background:var(--green-color,#43a047)}" +
      ".dot.err{background:var(--red-color,#db4437)}" +
      ".icon-btn{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;" +
      "border-radius:50%;border:1px solid var(--divider-color,rgba(127,127,127,.25));" +
      "background:transparent;color:var(--primary-text-color);cursor:pointer;padding:0}" +
      ".icon-btn:focus-visible,.btn:focus-visible,input:focus-visible{outline:2px solid var(--primary-color,#03a9f4);outline-offset:1px}" +
      ".cam-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}" +
      ".btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 12px;" +
      "border-radius:8px;border:1px solid var(--divider-color,rgba(127,127,127,.28));" +
      "background:var(--secondary-background-color,rgba(127,127,127,.1));color:var(--primary-text-color);" +
      "font-size:13px;font-weight:600;cursor:pointer;min-height:38px;box-sizing:border-box}" +
      ".btn.primary{background:#E30613;border-color:#E30613;color:#fff}" +
      ".btn.secondary{background:var(--primary-color,#03a9f4);border-color:var(--primary-color,#03a9f4);color:#fff}" +
      ".btn[disabled]{opacity:.55;cursor:not-allowed}" +
      ".cam-box{display:none;position:relative;border-radius:10px;overflow:hidden;background:#000;max-height:240px}" +
      ".cam-box.active{display:block}" +
      ".cam-box video{width:100%;max-height:240px;object-fit:cover;display:block}" +
      ".cam-guide{position:absolute;inset:20% 10%;border:2px solid rgba(255,255,255,.75);border-radius:8px;pointer-events:none}" +
      ".cam-msg{display:none;font-size:12px;color:var(--secondary-text-color);background:var(--secondary-background-color,rgba(127,127,127,.1));" +
      "padding:8px 10px;border-radius:8px}" +
      ".cam-msg.visible{display:block}" +
      ".form-row{display:flex;gap:8px;align-items:stretch;flex-wrap:wrap}" +
      ".code-in{flex:1 1 160px;min-width:0;padding:8px 10px;border-radius:8px;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.35));background:var(--card-background-color,transparent);" +
      "color:var(--primary-text-color);font-size:14px;min-height:38px;box-sizing:border-box}" +
      ".qty-in{width:64px;padding:8px 6px;border-radius:8px;text-align:center;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.35));background:var(--card-background-color,transparent);" +
      "color:var(--primary-text-color);font-size:14px;min-height:38px;box-sizing:border-box}" +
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
      ".res-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:8px;" +
      "border:1px solid var(--divider-color,rgba(127,127,127,.25));background:var(--ha-card-background,var(--card-background-color,#fff));" +
      "color:var(--primary-text-color);cursor:pointer;text-align:start;width:100%;box-sizing:border-box}" +
      ".res-item:hover{border-color:#E30613}" +
      ".res-meta{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}" +
      ".res-name{font-size:13px;font-weight:600;word-break:break-word}" +
      ".res-sub{font-size:11px;color:var(--secondary-text-color)}" +
      ".res-price{font-size:13px;font-weight:600;white-space:nowrap}" +
      ".actions{display:flex;gap:8px;flex-wrap:wrap}" +
      ".actions .btn{flex:1 1 140px}" +
      ".toast{display:none;font-size:12px;font-weight:500;padding:8px 10px;border-radius:8px;" +
      "background:var(--secondary-background-color,rgba(127,127,127,.14));color:var(--primary-text-color)}" +
      ".toast.visible{display:block}";

    const card = document.createElement("ha-card");

    // Header
    const hdr = document.createElement("div");
    hdr.className = "hdr";

    const hdrLeft = document.createElement("div");
    hdrLeft.className = "hdr-left";
    const hdrIcon = document.createElement("ha-icon");
    hdrIcon.className = "hdr-icon";
    hdrIcon.setAttribute("icon", "mdi:barcode-scan");
    this._titleEl = document.createElement("span");
    this._titleEl.className = "title";
    this._titleEl.textContent = "Shufersal Barcode Scanner";
    hdrLeft.append(hdrIcon, this._titleEl);

    const hdrRight = document.createElement("div");
    hdrRight.className = "hdr-right";

    this._summaryPill = document.createElement("div");
    this._summaryPill.className = "pill";
    this._sessionDot = document.createElement("span");
    this._sessionDot.className = "dot";
    this._summaryText = document.createElement("span");
    this._summaryText.textContent = "Cart ready";
    this._summaryPill.append(this._sessionDot, this._summaryText);

    this._soundBtn = document.createElement("button");
    this._soundBtn.type = "button";
    this._soundBtn.className = "icon-btn";
    this._soundBtn.setAttribute("aria-label", "Toggle scanner sound");
    this._soundIcon = document.createElement("ha-icon");
    this._soundBtn.appendChild(this._soundIcon);
    this._soundBtn.addEventListener("click", () => {
      this._soundEnabled = !this._soundEnabled;
      this._syncSoundButton();
    });

    hdrRight.append(this._summaryPill, this._soundBtn);
    hdr.append(hdrLeft, hdrRight);

    // Camera controls & preview
    this._camRow = document.createElement("div");
    this._camRow.className = "cam-row";
    this._camBtn = document.createElement("button");
    this._camBtn.type = "button";
    this._camBtn.className = "btn primary";
    this._camBtnIcon = document.createElement("ha-icon");
    this._camBtnIcon.setAttribute("icon", "mdi:camera");
    this._camBtnLabel = document.createElement("span");
    this._camBtnLabel.textContent = "Start Camera Scan";
    this._camBtn.append(this._camBtnIcon, this._camBtnLabel);
    this._camBtn.addEventListener("click", () => {
      if (this._cameraActive) {
        this._stopCamera();
      } else {
        this._startCamera();
      }
    });
    this._camRow.appendChild(this._camBtn);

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

    // Manual barcode / HID keyboard-wedge form
    this._form = document.createElement("form");
    this._form.className = "form-row";
    this._barcodeInput = document.createElement("input");
    this._barcodeInput.type = "text";
    this._barcodeInput.className = "code-in";
    this._barcodeInput.setAttribute("dir", "ltr");
    this._barcodeInput.setAttribute("inputmode", "numeric");
    this._barcodeInput.setAttribute("autocomplete", "off");
    this._barcodeInput.setAttribute("aria-label", "Barcode or SKU");
    this._barcodeInput.placeholder = "Scan or type barcode / SKU...";

    this._qtyInput = document.createElement("input");
    this._qtyInput.type = "number";
    this._qtyInput.className = "qty-in";
    this._qtyInput.min = "1";
    this._qtyInput.max = "99";
    this._qtyInput.value = "1";
    this._qtyInput.setAttribute("aria-label", "Quantity");

    this._submitBtn = document.createElement("button");
    this._submitBtn.type = "submit";
    this._submitBtn.className = "btn secondary";
    this._submitBtn.textContent = "Add";

    this._form.append(this._barcodeInput, this._qtyInput, this._submitBtn);
    this._form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const raw = cleanLabel(this._barcodeInput.value, "");
      if (!raw) return;
      const qty = Math.max(1, Math.min(99, Math.trunc(Number(this._qtyInput.value) || 1)));
      this._barcodeInput.value = "";
      this._handleBarcode(raw, qty);
      if (typeof this._barcodeInput.focus === "function") {
        this._barcodeInput.focus();
      }
    });

    // Live Result Banner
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

    // Inline Unknown Barcode -> Search & Remember helper
    this._learnBox = document.createElement("div");
    this._learnBox.className = "learn-box";
    const learnHdr = document.createElement("div");
    learnHdr.className = "learn-hdr";
    this._learnTitle = document.createElement("span");
    this._learnTitle.textContent = "Unknown barcode — Search & Remember";
    const learnClose = document.createElement("button");
    learnClose.type = "button";
    learnClose.className = "btn";
    learnClose.textContent = "Dismiss";
    learnClose.addEventListener("click", () => this._hideLearnBox());
    learnHdr.append(this._learnTitle, learnClose);

    this._searchForm = document.createElement("form");
    this._searchForm.className = "form-row";
    this._searchInput = document.createElement("input");
    this._searchInput.type = "text";
    this._searchInput.className = "code-in";
    this._searchInput.setAttribute("dir", "auto");
    this._searchInput.setAttribute("aria-label", "Search Shufersal products");
    this._searchInput.placeholder = "Search product name (Hebrew or English)...";
    this._searchBtn = document.createElement("button");
    this._searchBtn.type = "submit";
    this._searchBtn.className = "btn secondary";
    this._searchBtn.textContent = "Search";
    this._searchForm.append(this._searchInput, this._searchBtn);
    this._searchForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      this._runProductSearch(cleanLabel(this._searchInput.value, ""));
    });

    this._learnStatus = document.createElement("div");
    this._learnStatus.className = "banner-msg";
    this._learnResults = document.createElement("div");
    this._learnResults.className = "learn-results";
    this._learnBox.append(learnHdr, this._searchForm, this._learnStatus, this._learnResults);

    // Quick Action Bar
    const actions = document.createElement("div");
    actions.className = "actions";

    this._syncBtn = document.createElement("button");
    this._syncBtn.type = "button";
    this._syncBtn.className = "btn";
    const syncIcon = document.createElement("ha-icon");
    syncIcon.setAttribute("icon", "mdi:cart-arrow-down");
    const syncLbl = document.createElement("span");
    syncLbl.textContent = "Sync List → Cart";
    this._syncBtn.append(syncIcon, syncLbl);
    this._syncBtn.addEventListener("click", () => this._runSyncShoppingList());

    this._openCartBtn = document.createElement("button");
    this._openCartBtn.type = "button";
    this._openCartBtn.className = "btn";
    const openIcon = document.createElement("ha-icon");
    openIcon.setAttribute("icon", "mdi:open-in-new");
    const openLbl = document.createElement("span");
    openLbl.textContent = "Open Shufersal Cart";
    this._openCartBtn.append(openIcon, openLbl);
    this._openCartBtn.addEventListener("click", () => {
      if (typeof window !== "undefined" && typeof window.open === "function") {
        window.open(SHUFERSAL_CART_URL, "_blank", "noopener,noreferrer");
      }
    });

    actions.append(this._syncBtn, this._openCartBtn);

    this._toast = document.createElement("div");
    this._toast.className = "toast";
    this._toast.setAttribute("role", "status");

    card.append(
      hdr,
      this._camRow,
      this._camMsg,
      this._camBox,
      this._form,
      this._banner,
      this._learnBox,
      actions,
      this._toast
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
    let text = "Cart ready";
    if (acct) {
      const r = acct.roles;
      const sess = r.session_active && Object.hasOwn(states, r.session_active) ? states[r.session_active]?.state : undefined;
      if (sess === "on") dotClass = "dot ok";
      else if (r.session_active && sess !== "on") dotClass = "dot err";

      const itemsRaw = r.cart_items && Object.hasOwn(states, r.cart_items) ? states[r.cart_items]?.state : undefined;
      const itemsNum = itemsRaw !== undefined ? Number(itemsRaw) : NaN;
      const totalStr = formatShekels(
        r.cart_total && Object.hasOwn(states, r.cart_total) ? states[r.cart_total]?.state : undefined
      );

      const parts = [];
      if (Number.isFinite(itemsNum) && itemsNum >= 0) {
        const n = Math.trunc(itemsNum);
        parts.push(`${n} item${n === 1 ? "" : "s"}`);
      }
      if (totalStr) parts.push(totalStr);
      if (parts.length) {
        text = parts.join(" · ");
      } else if (r.session_active && sess !== "on") {
        text = "Session expired";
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
        "Live camera scanning is unavailable in this browser or non-HTTPS context. Type a barcode or use a USB/Bluetooth scanner below."
      );
      if (typeof this._barcodeInput.focus === "function") {
        this._barcodeInput.focus();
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
      this._camBtnLabel.textContent = "Stop Camera";
      this._camBtnIcon.setAttribute("icon", "mdi:camera-off");
      this._scheduleCameraScan();
    } catch (err) {
      stopMediaStream(stream);
      if (gen === this._camGen) {
        this._stopCamera();
        this._showCameraMessage(
          `Could not start camera: ${cleanLabel(err?.message, "permission denied or unavailable")}. Use manual entry below.`
        );
        if (typeof this._barcodeInput.focus === "function") {
          this._barcodeInput.focus();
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
      this._camBtnLabel.textContent = "Start Camera Scan";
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
            const qty = Math.max(1, Math.min(99, Math.trunc(Number(this._qtyInput.value) || 1)));
            await this._handleBarcode(val, qty);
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
    this._submitBtn.disabled = true;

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
        "Scan Failed",
        cleanLabel(err?.message, "Could not scan barcode.")
      );
      return null;
    } finally {
      this._scanBusy = false;
      this._submitBtn.disabled = false;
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
      this._setBanner("cart", barcode, null, "Scan Submitted", "Barcode sent to Shufersal.");
      return;
    }

    const status = String(resp.status || "");
    const dest = String(resp.destination || "");
    const name = cleanLabel(resp.product_name, cleanLabel(resp.barcode, barcode));
    const priceStr = formatShekels(resp.price);
    const msg = cleanLabel(resp.message, cleanLabel(resp.message_he, ""));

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
      const errBadge =
        status === "failed_fallback" || dest === "none" ? "Failed to Save" : "Scan Failed";
      this._setBanner("error", name, priceStr, errBadge, msg || "Unexpected error.");
      return;
    }

    if (isCart) {
      this._playTone("cart");
      const cartBadge = isBoth ? "Added to Cart & List" : "Added to Shufersal Cart";
      this._setBanner("cart", name, priceStr, cartBadge, msg);
      if (this._pendingUnknownBarcode === barcode) {
        this._hideLearnBox();
      }
      return;
    }

    this._playTone("fallback");
    this._setBanner("fallback", name, priceStr, "Saved to Shopping List", msg);

    if (status === "fallback_unknown" || status === "unknown_added_to_shopping_list") {
      this._showLearnBox(cleanLabel(resp.barcode, barcode), Array.isArray(resp.candidates) ? resp.candidates : []);
    }
  }

  _showLearnBox(barcode, candidates = []) {
    this._pendingUnknownBarcode = barcode;
    this._learnTitle.textContent = `Unknown barcode ${barcode} — Search & Remember`;
    this._learnBox.className = "learn-box visible";
    this._searchInput.value = "";
    this._learnStatus.textContent = candidates.length
      ? "Tap a matching Shufersal product to remember this barcode and add to cart:"
      : "Search Shufersal Online to link this barcode for future scans:";
    this._renderSearchCandidates(candidates);
  }

  _hideLearnBox() {
    this._pendingUnknownBarcode = null;
    this._learnBox.className = "learn-box";
    this._learnResults.textContent = "";
    this._learnStatus.textContent = "";
  }

  async _runProductSearch(query) {
    if (!query) return;
    this._searchBtn.disabled = true;
    this._learnStatus.textContent = "Searching Shufersal catalog...";
    this._learnResults.textContent = "";
    try {
      const entryId = this._resolveEntryId();
      const resp = await callServiceWithResponse(this._hass, DOMAIN, "search_products", {
        query,
        limit: 6,
        ...(entryId ? { entry_id: entryId } : {}),
      });
      const results = Array.isArray(resp?.results) ? resp.results : [];
      if (!results.length) {
        this._learnStatus.textContent = "No matching Shufersal products found. Try another keyword.";
        return;
      }
      this._learnStatus.textContent = "Tap a product to remember this barcode and add it to your cart:";
      this._renderSearchCandidates(results);
    } catch (err) {
      this._learnStatus.textContent = `Search failed: ${cleanLabel(err?.message, "unknown error")}`;
    } finally {
      this._searchBtn.disabled = false;
    }
  }

  _renderSearchCandidates(items) {
    this._learnResults.textContent = "";
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const code = cleanLabel(item.code || item.sku, "");
      const name = cleanLabel(item.name, code || "Product");
      if (!code) continue;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "res-item";

      const meta = document.createElement("div");
      meta.className = "res-meta";
      const nm = document.createElement("span");
      nm.className = "res-name";
      nm.setAttribute("dir", "auto");
      nm.textContent = name;

      const subParts = [];
      if (item.brand) subParts.push(cleanLabel(item.brand));
      if (item.unit_description) subParts.push(cleanLabel(item.unit_description));
      if (item.in_stock === false) subParts.push("Out of stock");
      const sub = document.createElement("span");
      sub.className = "res-sub";
      sub.setAttribute("dir", "auto");
      sub.textContent = subParts.join(" · ");
      meta.append(nm, sub);

      const price = document.createElement("span");
      price.className = "res-price";
      price.textContent = cleanLabel(item.price_text, "") || formatShekels(item.price) || "";

      btn.append(meta, price);
      btn.addEventListener("click", () => this._learnAndAdd(code, name));
      this._learnResults.appendChild(btn);
    }
  }

  async _learnAndAdd(productCode, productName) {
    const barcode = this._pendingUnknownBarcode;
    if (!barcode) return;
    this._learnStatus.textContent = `Saving mapping for ${productName}...`;
    try {
      const entryId = this._resolveEntryId();
      await callServiceWithResponse(this._hass, DOMAIN, "learn_barcode", {
        barcode,
        product_code: productCode,
        product_name: productName,
        ...(entryId ? { entry_id: entryId } : {}),
      });
      const qty = Math.max(1, Math.min(99, Math.trunc(Number(this._qtyInput.value) || 1)));
      this._hideLearnBox();
      await this._handleBarcode(barcode, qty, { bypassCooldown: true });
    } catch (err) {
      this._playTone("error");
      this._learnStatus.textContent = `Could not save barcode: ${cleanLabel(err?.message, "unknown error")}`;
    }
  }

  async _runSyncShoppingList() {
    if (!this._hass) return;
    this._syncBtn.disabled = true;
    this._showToast("Syncing Home Shopping List to Shufersal Cart...");
    try {
      const entryId = this._resolveEntryId();
      const resp = await callServiceWithResponse(this._hass, DOMAIN, "sync_shopping_list", {
        ...(entryId ? { entry_id: entryId } : {}),
      });
      this._showToast(formatSyncSummary(resp));
    } catch (err) {
      this._playTone("error");
      this._showToast(`Sync failed: ${cleanLabel(err?.message, "unknown error")}`);
    } finally {
      this._syncBtn.disabled = false;
    }
  }

  _showToast(msg) {
    this._toast.textContent = msg;
    this._toast.className = msg ? "toast visible" : "toast";
  }
}

class ShufersalDashboardStrategy extends HTMLElement {
  static noEditor = true;
  static registryDependencies = ["entities", "devices"];

  static shouldRegenerate(_config, oldHass, newHass) {
    return shouldRegenerateStrategy(oldHass, newHass, true);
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
    const views = accounts.map((acct, idx) => {
      const shoppingList = findShoppingListEntity(config, hass, acct.roles.shufersal_cart);
      return {
        title: accounts.length === 1 ? "Shufersal Shopping" : acct.name,
        path: uniqueDashboardViewPath(acct.name, idx, accounts.length, used),
        icon: "mdi:cart-outline",
        ...buildAccountViewBody(acct, shoppingList, caps),
      };
    });
    return { title: cleanLabel(config?.title, "Shufersal Shopping"), views };
  }
}

class ShufersalViewStrategy extends HTMLElement {
  static registryDependencies = ["entities", "devices"];

  static shouldRegenerate(_config, oldHass, newHass) {
    return shouldRegenerateStrategy(oldHass, newHass, true);
  }

  static async generate(config, hass) {
    const accounts = discoverAccountsCached(hass);
    const acct = selectAccount(accounts, config?.device_id);
    const body = acct
      ? buildAccountViewBody(
          acct,
          findShoppingListEntity(config, hass, acct.roles.shufersal_cart),
          detectCapabilities(hass)
        )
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
    return shouldRegenerateStrategy(oldHass, newHass, false);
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
      name: "Shufersal Barcode Scanner",
      description:
        "Scan barcodes via live camera or USB/Bluetooth scanner directly into your Shufersal Online cart with offline shopping-list fallback.",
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
        "Auto-generated Shufersal Online shopping dashboard with live barcode scanner, cart, home shopping list sync, and delivery tracking.",
      documentationURL: DOCS_URL,
    },
    {
      type: DOMAIN,
      strategyType: "section",
      name: "Shufersal Shopping",
      description:
        "Compact barcode scanner and Shufersal cart summary section for any dashboard view.",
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
  DOCS_URL,
  DOMAIN,
  SCAN_COOLDOWN_MS,
  SHUFERSAL_CART_URL,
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
  findShoppingListEntity,
  formatShekels,
  formatSyncSummary,
  haAtLeast,
  inferRole,
  isSafeNavPath,
  isValidEntityId,
  shouldRegenerateStrategy,
};
