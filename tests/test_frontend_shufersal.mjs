/**
 * Native Node.js unit tests for custom_components/shufersal/frontend/shufersal-dashboard.js.
 * Run: node --test tests/test_frontend_shufersal.mjs
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const JS_PATH = resolve(__dirname, "../custom_components/shufersal/frontend/shufersal-dashboard.js");

class FakeElement {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.listeners = {};
    this.className = "";
    this._textContent = "";
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.focused = false;
    this.shadowRoot = null;
    this.srcObject = null;
    this.muted = false;
    this.isConnected = true;
  }
  attachShadow() {
    this.shadowRoot = new FakeElement("shadow-root");
    return this.shadowRoot;
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
  }
  getAttribute(k) {
    return this.attrs[k];
  }
  appendChild(c) {
    this.children.push(c);
    return c;
  }
  append(...cs) {
    for (const c of cs) this.appendChild(c);
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  dispatchEvent(ev) {
    this.lastEvent = ev;
    for (const fn of this.listeners[ev.type] || []) fn(ev);
    return true;
  }
  focus() {
    this.focused = true;
  }
  async play() {
    this.playing = true;
  }
  set textContent(v) {
    this._textContent = String(v ?? "");
    if (this._textContent === "") this.children = [];
  }
  get textContent() {
    return this._textContent;
  }
}

function walkTree(node, pred, out = []) {
  if (!node || typeof node !== "object") return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) {
    walkTree(ch, pred, out);
  }
  return out;
}

const registry = new Map();
const navHistory = [];
const winEvents = [];
const openedUrls = [];

globalThis.HTMLElement = FakeElement;
globalThis.CustomEvent = class CustomEvent {
  constructor(type, opts = {}) {
    this.type = type;
    this.detail = opts.detail;
    this.bubbles = !!opts.bubbles;
    this.composed = !!opts.composed;
  }
};
globalThis.Event = class Event {
  constructor(type) {
    this.type = type;
    this.defaultPrevented = false;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
};
globalThis.document = {
  createElement: (tag) => {
    const Cls = registry.get(tag);
    return Cls ? new Cls() : new FakeElement(tag);
  },
};
globalThis.customElements = {
  define: (tag, cls) => registry.set(tag, cls),
  get: (tag) => registry.get(tag),
};
globalThis.window = {
  history: { pushState: (_s, _t, url) => navHistory.push(url) },
  dispatchEvent: (ev) => winEvents.push(ev.type),
  open: (url, target, features) => openedUrls.push({ url, target, features }),
};

const mod = await import(pathToFileURL(JS_PATH).href);

function makeFakeAudioContext(beeps) {
  return class FakeAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = "running";
      this.destination = {};
    }
    createOscillator() {
      const osc = {
        type: "sine",
        frequency: { value: 0 },
        connect() {},
        start() {
          beeps.push(osc.frequency.value);
        },
        stop() {},
      };
      return osc;
    }
    createGain() {
      return { gain: { value: 0 }, connect() {} };
    }
    close() {}
  };
}

function makeSampleHass(stateOverrides = {}, extra = {}) {
  const devId = "dev_shufersal_1";
  const entities = {
    "todo.shufersal_cart": {
      entity_id: "todo.shufersal_cart",
      device_id: devId,
      platform: "shufersal",
      translation_key: "shufersal_cart",
    },
    "sensor.shufersal_cart_total": {
      entity_id: "sensor.shufersal_cart_total",
      device_id: devId,
      platform: "shufersal",
      translation_key: "cart_total",
    },
    "sensor.shufersal_cart_savings": {
      entity_id: "sensor.shufersal_cart_savings",
      device_id: devId,
      platform: "shufersal",
      translation_key: "cart_savings",
    },
    "sensor.shufersal_cart_items": {
      entity_id: "sensor.shufersal_cart_items",
      device_id: devId,
      platform: "shufersal",
      translation_key: "cart_items",
    },
    "sensor.shufersal_active_order": {
      entity_id: "sensor.shufersal_active_order",
      device_id: devId,
      platform: "shufersal",
      translation_key: "active_order",
    },
    "sensor.shufersal_selected_delivery_slot": {
      entity_id: "sensor.shufersal_selected_delivery_slot",
      device_id: devId,
      platform: "shufersal",
      translation_key: "selected_delivery_slot",
    },
    "sensor.shufersal_last_scanned_product": {
      entity_id: "sensor.shufersal_last_scanned_product",
      device_id: devId,
      platform: "shufersal",
      translation_key: "last_scanned_product",
    },
    "sensor.shufersal_learned_products": {
      entity_id: "sensor.shufersal_learned_products",
      device_id: devId,
      platform: "shufersal",
      translation_key: "learned_products",
    },
    "binary_sensor.shufersal_session_active": {
      entity_id: "binary_sensor.shufersal_session_active",
      device_id: devId,
      platform: "shufersal",
      translation_key: "session_active",
    },
    "binary_sensor.shufersal_has_active_order": {
      entity_id: "binary_sensor.shufersal_has_active_order",
      device_id: devId,
      platform: "shufersal",
      translation_key: "has_active_order",
    },
    "button.shufersal_sync_shopping_list": {
      entity_id: "button.shufersal_sync_shopping_list",
      device_id: devId,
      platform: "shufersal",
      translation_key: "sync_shopping_list",
    },
    "button.shufersal_refresh_cart": {
      entity_id: "button.shufersal_refresh_cart",
      device_id: devId,
      platform: "shufersal",
      translation_key: "refresh_cart",
    },
    "button.shufersal_import_order_history": {
      entity_id: "button.shufersal_import_order_history",
      device_id: devId,
      platform: "shufersal",
      translation_key: "import_order_history",
    },
    "sensor.shufersal_disabled": {
      entity_id: "sensor.shufersal_disabled",
      device_id: devId,
      platform: "shufersal",
      translation_key: "cart_total",
      disabled_by: "user",
    },
    "todo.shopping_list": {
      entity_id: "todo.shopping_list",
      device_id: "local_todo",
      platform: "shopping_list",
    },
  };

  const states = {
    "todo.shufersal_cart": { state: "4", attributes: {} },
    "todo.shopping_list": { state: "2", attributes: {} },
    "sensor.shufersal_cart_total": { state: "142.50", attributes: { unit_of_measurement: "ILS" } },
    "sensor.shufersal_cart_savings": { state: "18.90", attributes: { unit_of_measurement: "ILS" } },
    "sensor.shufersal_cart_items": { state: "4", attributes: {} },
    "sensor.shufersal_active_order": { state: "None", attributes: {} },
    "sensor.shufersal_selected_delivery_slot": { state: "Tomorrow 18:00-20:00", attributes: {} },
    "sensor.shufersal_last_scanned_product": { state: "חלב תנובה 3%", attributes: {} },
    "sensor.shufersal_learned_products": { state: "42", attributes: {} },
    "binary_sensor.shufersal_session_active": { state: "on", attributes: {} },
    "binary_sensor.shufersal_has_active_order": { state: "off", attributes: {} },
    "sensor.unrelated_temp": { state: "23.1", attributes: {} },
    ...stateOverrides,
  };

  return {
    config: { version: "2026.12.2" },
    devices: { [devId]: { id: devId, name: "Shufersal Home" } },
    entities,
    states,
    ...extra,
  };
}

test("source contains zero innerHTML or dangerous dynamic sinks", () => {
  const src = readFileSync(JS_PATH, "utf8");
  for (const forbidden of [
    "innerHTML",
    "outerHTML",
    "insertAdjacentHTML",
    "document.write",
    "eval(",
    "new Function",
    "cdn.jsdelivr",
    "unpkg.com",
  ]) {
    assert.equal(src.includes(forbidden), false, `Found forbidden pattern: ${forbidden}`);
  }
});

test("registers custom elements, Hebrew default card config, strategies, and status badge", () => {
  for (const tag of [
    "shufersal-scanner-card",
    "shufersal-cart-card",
    "ll-strategy-dashboard-shufersal",
    "ll-strategy-view-shufersal",
    "ll-strategy-section-shufersal",
    "shufersal-section-strategy-editor",
    "shufersal-status-badge",
  ]) {
    assert.ok(registry.has(tag), `Missing custom element ${tag}`);
  }

  assert.ok(window.customCards.some((c) => c.type === "shufersal-scanner-card"));
  assert.ok(window.customCards.some((c) => c.type === "shufersal-cart-card"));
  assert.ok(
    window.customStrategies.some(
      (s) => s.type === "shufersal" && s.strategyType === "dashboard" && s.name === "Shufersal Shopping"
    )
  );
  assert.ok(
    window.customStrategies.some((s) => s.type === "shufersal" && s.strategyType === "section")
  );
  assert.ok(window.customBadges.some((b) => b.type === "shufersal-status-badge"));

  assert.deepEqual(mod.ShufersalDashboardStrategy.getCreateSuggestions(), {
    title: "Shufersal Shopping",
    icon: "mdi:cart-outline",
  });
  const stub = mod.ShufersalScannerCard.getStubConfig();
  assert.equal(stub.type, "custom:shufersal-scanner-card");
  assert.equal(stub.title, "חיפוש והוספה לעגלת שופרסל");
  assert.ok(Array.isArray(mod.ShufersalScannerCard.getConfigForm().schema));

  const cartStub = mod.ShufersalCartCard.getStubConfig();
  assert.equal(cartStub.type, "custom:shufersal-cart-card");
  assert.equal(cartStub.title, "העגלה בשופרסל");
  assert.ok(Array.isArray(mod.ShufersalCartCard.getConfigForm().schema));

  assert.equal(mod.ShufersalStatusBadge.getStubConfig().type, "custom:shufersal-status-badge");
});

test("helper validators: isSafeImageUrl, isNumericBarcode, sortSearchResults, formatShekelsHe", () => {
  assert.equal(mod.isSafeImageUrl("https://m.pricez.co.il/ProductPictures/200x/7290000066318.jpg"), true);
  assert.equal(mod.isSafeImageUrl("http://insecure.example/a.jpg"), false);
  assert.equal(mod.isSafeImageUrl("javascript:alert(1)"), false);
  assert.equal(mod.isSafeImageUrl("data:image/png;base64,abc"), false);
  assert.equal(mod.isSafeImageUrl("//cdn.example/a.jpg"), false);
  assert.equal(mod.isSafeImageUrl("https://example.com/a\"onerror=1"), false);
  assert.equal(mod.isSafeImageUrl(""), false);
  assert.equal(mod.isSafeImageUrl(null), false);

  assert.equal(mod.isNumericBarcode("7290000066318"), true);
  assert.equal(mod.isNumericBarcode("72900012"), true);
  assert.equal(mod.isNumericBarcode("1234567"), false);
  assert.equal(mod.isNumericBarcode("12345678901234"), false);
  assert.equal(mod.isNumericBarcode("P_12345678"), false);
  assert.equal(mod.isNumericBarcode("חלב"), false);

  assert.equal(mod.formatShekelsHe(142.5), "142.50 ₪");
  assert.equal(mod.formatShekelsHe("unknown"), null);

  const sorted = mod.sortSearchResults([
    { code: "A", previously_ordered: false },
    { code: "B", previously_ordered: true },
    { code: "C" },
    { code: "D", previously_ordered: true },
  ]);
  assert.deepEqual(sorted.map((x) => x.code), ["B", "D", "A", "C"]);
});

test("discovers accounts, infers all roles via translation_key and fallback, caches discovery", () => {
  const hass = makeSampleHass();
  const accts = mod.discoverAccounts(hass);
  assert.equal(accts.length, 1);
  assert.equal(accts[0].name, "Shufersal Home");
  assert.equal(Object.keys(accts[0].roles).length, 13);
  assert.equal(accts[0].roles.shufersal_cart, "todo.shufersal_cart");
  assert.equal(accts[0].roles.cart_total, "sensor.shufersal_cart_total");
  assert.equal(accts[0].roles.import_order_history, "button.shufersal_import_order_history");

  assert.equal(mod.inferRole("todo.my_shufersal_cart", {}, {}), "shufersal_cart");
  assert.equal(mod.inferRole("sensor.my_cart_total", {}, {}), "cart_total");
  assert.equal(mod.inferRole("sensor.my_cart_savings", {}, {}), "cart_savings");
  assert.equal(mod.inferRole("sensor.my_cart_items", {}, {}), "cart_items");
  assert.equal(mod.inferRole("sensor.my_active_order", {}, {}), "active_order");
  assert.equal(mod.inferRole("sensor.my_selected_delivery_slot", {}, {}), "selected_delivery_slot");
  assert.equal(mod.inferRole("sensor.my_last_scanned_product", {}, {}), "last_scanned_product");
  assert.equal(mod.inferRole("sensor.my_learned_products", {}, {}), "learned_products");
  assert.equal(mod.inferRole("binary_sensor.my_session_active", {}, {}), "session_active");
  assert.equal(mod.inferRole("binary_sensor.my_has_active_order", {}, {}), "has_active_order");
  assert.equal(mod.inferRole("button.my_sync_shopping_list", {}, {}), "sync_shopping_list");
  assert.equal(mod.inferRole("button.my_sync_shopping_list_to_cart", {}, {}), "sync_shopping_list");
  assert.equal(mod.inferRole("button.my_refresh_cart", {}, {}), "refresh_cart");
  assert.equal(mod.inferRole("button.my_import_order_history", {}, {}), "import_order_history");

  const c1 = mod.discoverAccountsCached(hass);
  const c2 = mod.discoverAccountsCached({ ...hass, states: { ...hass.states } });
  assert.equal(c1, c2);
});

test("simplified 3-section dashboard strategy uses live cart directly without todo.shopping_list or sync clutter", async () => {
  const empty = await mod.ShufersalDashboardStrategy.generate({}, { entities: {}, devices: {}, states: {} });
  assert.equal(empty.views.length, 1);
  assert.match(empty.views[0].sections[0].cards[1].content, /No Shufersal Online account/);

  const hass = makeSampleHass();
  const dash = await mod.ShufersalDashboardStrategy.generate({}, hass);
  assert.equal(dash.title, "Shufersal Shopping");
  assert.equal(dash.views.length, 1);
  const view = dash.views[0];
  assert.equal(view.type, "sections");
  assert.equal(view.max_columns, 3);
  assert.equal(view.path, "shufersal");
  assert.equal(view.badges.length, 4);

  // Conditional session alert + 3 main sections = 4 sections total
  assert.equal(view.sections.length, 4);
  assert.deepEqual(view.sections[0].visibility, [
    { condition: "state", entity: "binary_sensor.shufersal_session_active", state_not: "on" },
  ]);

  // Section 1: Scanner card + Cart Total / Savings / Items tiles
  const s1 = view.sections[1].cards;
  const scannerCfg = s1.find((c) => c.type === "custom:shufersal-scanner-card");
  assert.ok(scannerCfg);
  assert.equal(scannerCfg.title, "חיפוש והוספה לעגלת שופרסל");
  assert.equal(scannerCfg.grid_options.rows, "auto");
  assert.ok(s1.some((c) => c.entity === "sensor.shufersal_cart_total" && c.grid_options.columns === 4));
  assert.ok(s1.some((c) => c.entity === "sensor.shufersal_cart_savings" && c.grid_options.columns === 4));
  assert.ok(s1.some((c) => c.entity === "sensor.shufersal_cart_items" && c.grid_options.columns === 4));

  // Section 2: Live Shufersal Cart (custom:shufersal-cart-card) + Refresh Cart
  const s2 = view.sections[2].cards;
  const cartCfg = s2.find((c) => c.type === "custom:shufersal-cart-card");
  assert.ok(cartCfg);
  assert.equal(cartCfg.title, "העגלה בשופרסל");
  assert.equal(cartCfg.entity, "sensor.shufersal_cart_items");
  assert.equal(cartCfg.grid_options.rows, "auto");
  assert.equal(s2.some((c) => c.type === "todo-list"), false);
  assert.ok(s2.some((c) => c.type === "shortcut" && c.label === "Refresh Cart"));

  // Section 3: Orders & Delivery
  const s3 = view.sections[3].cards;
  assert.ok(s3.some((c) => c.entity === "sensor.shufersal_active_order"));
  assert.ok(s3.some((c) => c.entity === "sensor.shufersal_selected_delivery_slot"));
  assert.ok(s3.some((c) => c.entity === "sensor.shufersal_learned_products"));
  assert.ok(s3.some((c) => c.type === "shortcut" && c.label === "Import Order History"));

  // No separate todo.shopping_list or sync button clutter anywhere
  const dashJson = JSON.stringify(dash);
  assert.equal(dashJson.includes("todo.shopping_list"), false);
  assert.equal(dashJson.includes("sync_shopping_list"), false);

  // HA 2025.8 fallback: uses button instead of shortcut
  const oldHass = makeSampleHass();
  oldHass.config = { version: "2025.8.0" };
  const oldDash = await mod.ShufersalDashboardStrategy.generate({}, oldHass);
  const oldJson = JSON.stringify(oldDash);
  assert.equal(oldJson.includes('"type":"shortcut"'), false);
  assert.ok(oldJson.includes('"type":"button"'));

  // View strategy preserves caller metadata unless configured
  const viewDef = await mod.ShufersalViewStrategy.generate({}, hass);
  assert.equal("title" in viewDef, false);
  assert.equal("path" in viewDef, false);
  assert.equal("icon" in viewDef, false);
  const viewCustom = await mod.ShufersalViewStrategy.generate(
    { title: "Groceries", path: "My Groceries!", icon: "mdi:basket" },
    hass
  );
  assert.equal(viewCustom.title, "Groceries");
  assert.equal(viewCustom.path, "my-groceries");
  assert.equal(viewCustom.icon, "mdi:basket");

  // Section strategy & editor (no sync clutter)
  const stub = mod.ShufersalSectionStrategy.getStubConfig(hass);
  assert.equal(stub.type, "custom:shufersal");
  assert.equal(stub.device_id, "dev_shufersal_1");
  const sec = await mod.ShufersalSectionStrategy.generate({ navigation_path: "/shufersal" }, hass);
  assert.equal(sec.type, "grid");
  assert.equal(sec.cards[0].tap_action.navigation_path, "/shufersal");
  assert.ok(sec.cards.some((c) => c.type === "custom:shufersal-scanner-card"));
  assert.equal(JSON.stringify(sec).includes("sync_shopping_list"), false);

  const secUnsafe = await mod.ShufersalSectionStrategy.generate({ navigation_path: "javascript:alert(1)" }, hass);
  assert.equal(secUnsafe.cards[0].tap_action, undefined);

  const editor = mod.ShufersalSectionStrategy.getConfigElement();
  editor.hass = hass;
  editor.setConfig({ type: "custom:shufersal", title: "Kitchen" });
  let emitted = null;
  editor.addEventListener("config-changed", (ev) => {
    emitted = ev.detail.config;
  });
  editor._navIn.value = "//evil.example";
  editor._navIn.dispatchEvent(new Event("change"));
  assert.equal(emitted, null);
  assert.match(editor._navErr.textContent, /start with '\/'/);
  editor._navIn.value = "/shufersal";
  editor._navIn.dispatchEvent(new Event("change"));
  assert.equal(emitted.navigation_path, "/shufersal");

  // shouldRegenerateStrategy
  assert.equal(mod.shouldRegenerateStrategy(hass, { ...hass, states: hass.states }), false);
  const missingStateHass = makeSampleHass();
  delete missingStateHass.states["sensor.shufersal_cart_total"];
  assert.equal(mod.shouldRegenerateStrategy(missingStateHass, hass), true);
});

test("Hebrew RTL live search renders product images (https only + onerror fallback), previously_ordered badge at top, stock/weight badges, and inline qty + add_to_cart", async () => {
  const wsCalls = [];
  const audioBeeps = [];
  globalThis.AudioContext = makeFakeAudioContext(audioBeeps);

  const hass = makeSampleHass({}, {
    devices: {
      dev_shufersal_1: {
        id: "dev_shufersal_1",
        name: "Shufersal Home",
        primary_config_entry: "entry_main",
      },
    },
    callWS: async (msg) => {
      wsCalls.push(msg);
      if (msg.service === "search_products") {
        return {
          response: {
            query: msg.service_data.query,
            results: [
              {
                code: "P_REGULAR",
                name: "חלב יטבתה 3%",
                brand: "יטבתה",
                unit_description: "1 ליטר",
                price: 7.5,
                price_text: "7.50 ₪",
                in_stock: true,
                selling_method: "BY_UNIT",
                previously_ordered: false,
                image_url: "http://insecure.example/milk.jpg",
              },
              {
                code: "P_FAV",
                name: "חלב תנובה 3% קרטון",
                brand: "תנובה",
                unit_description: "1 ליטר",
                price: 7.11,
                price_text: "7.11 ₪",
                in_stock: true,
                selling_method: "BY_UNIT",
                previously_ordered: true,
                image_url: "https://m.pricez.co.il/ProductPictures/200x/7290000066318.jpg",
              },
              {
                code: "P_OOS",
                name: "חלב סויה",
                brand: "אלפרו",
                unit_description: "1 ליטר",
                price: 12.9,
                price_text: "12.90 ₪",
                in_stock: false,
                selling_method: "BY_UNIT",
                previously_ordered: false,
                image_url: "javascript:alert(1)",
              },
              {
                code: "P_WEIGHT",
                name: "עגבניות שרי",
                brand: "שופרסל",
                unit_description: "לק\"ג",
                price: 14.9,
                price_text: "14.90 ₪",
                in_stock: true,
                selling_method: "BY_WEIGHT",
                previously_ordered: false,
                image_url: "",
              },
            ],
          },
        };
      }
      if (msg.service === "add_to_cart") {
        return {
          response: {
            status: "added",
            product_code: msg.service_data.product_code,
            quantity: msg.service_data.quantity,
          },
        };
      }
      return { response: {} };
    },
  });

  try {
    const card = document.createElement("shufersal-scanner-card");
    card.setConfig({});
    card.hass = hass;

    // RTL defaults & header elements
    assert.equal(card._card.getAttribute("dir"), "rtl");
    assert.equal(card._titleEl.textContent, "חיפוש והוספה לעגלת שופרסל");
    assert.equal(card._searchInput.placeholder, "חפש מוצר בשופרסל או הקלד ברקוד...");
    assert.equal(card._sessionDot.className, "dot ok");
    assert.equal(card._summaryText.textContent, "4 פריטים · 142.50 ₪");
    assert.equal(card._camBtnLabel.textContent, "סריקה");

    // Checkout link button opens SHUFERSAL_CART_URL
    openedUrls.length = 0;
    card._openCartBtn.dispatchEvent(new Event("click"));
    assert.deepEqual(openedUrls, [
      { url: mod.SHUFERSAL_CART_URL, target: "_blank", features: "noopener,noreferrer" },
    ]);

    // Typing < 2 chars does not search
    card._searchInput.value = "ח";
    card._searchInput.dispatchEvent(new Event("input"));
    assert.equal(card._searchTimer, null);
    assert.equal(wsCalls.length, 0);

    // Typing 2+ chars triggers debounced live search after 350ms
    card._searchInput.value = "חלב";
    card._searchInput.dispatchEvent(new Event("input"));
    assert.notEqual(card._searchTimer, null);
    await new Promise((r) => setTimeout(r, mod.SEARCH_DEBOUNCE_MS + 60));

    assert.equal(wsCalls.length, 1);
    assert.equal(wsCalls[0].service, "search_products");
    assert.deepEqual(wsCalls[0].service_data, {
      query: "חלב",
      limit: 20,
      entry_id: "entry_main",
    });

    // Scrollable results container CSS prevents clipping/overlap with adjacent HA widgets
    const scannerStyle = walkTree(card.shadowRoot, (n) => n.tagName === "STYLE")[0];
    assert.ok(scannerStyle);
    assert.match(scannerStyle.textContent, /\.results-list\{[^}]*max-height:\s*460px/);
    assert.match(scannerStyle.textContent, /\.results-list\{[^}]*overflow-y:\s*auto/);
    assert.match(scannerStyle.textContent, /\.results-list\{[^}]*overscroll-behavior:\s*contain/);
    assert.match(scannerStyle.textContent, /\.results-list\{[^}]*padding-inline-end:\s*2px/);

    // 4 product rows rendered; previously_ordered item sorted to the TOP
    const rows = card._resultsEl.children;
    assert.equal(rows.length, 4);

    // Row 0: P_FAV (previously_ordered === true, valid https:// image, product links on thumb & name)
    const favRow = rows[0];
    assert.match(favRow.className, /prev-ordered/);
    const favLinks = walkTree(favRow, (n) => n.tagName === "A");
    assert.equal(favLinks.length, 2);
    for (const lnk of favLinks) {
      assert.equal(lnk.getAttribute("href"), "https://www.shufersal.co.il/online/he/p/P_FAV");
      assert.equal(lnk.getAttribute("target"), "_blank");
      assert.equal(lnk.getAttribute("rel"), "noopener noreferrer");
    }
    const favBadges = walkTree(favRow, (n) => n.className.includes("prev-badge"));
    assert.equal(favBadges.length, 1);
    assert.equal(favBadges[0].textContent, "⭐ מהזמנות קודמות");

    const favImgs = walkTree(favRow, (n) => n.tagName === "IMG");
    assert.equal(favImgs.length, 1);
    assert.equal(favImgs[0].src, "https://m.pricez.co.il/ProductPictures/200x/7290000066318.jpg");
    assert.equal(favImgs[0].loading, "lazy");
    assert.equal(favImgs[0].referrerPolicy, "no-referrer");

    // Image onerror swaps to fallback icon cleanly
    const favFallback = walkTree(favRow, (n) => n.className.includes("thumb-fallback"))[0];
    assert.equal(favFallback.style.display, "none");
    favImgs[0].dispatchEvent(new Event("error"));
    assert.equal(favImgs[0].style.display, "none");
    assert.equal(favFallback.style.display, "inline-flex");

    // Row 1: P_REGULAR (http:// rejected -> NO <img>, fallback icon present, no prev badge)
    const regRow = rows[1];
    assert.equal(walkTree(regRow, (n) => n.tagName === "IMG").length, 0);
    assert.equal(walkTree(regRow, (n) => n.className.includes("thumb-fallback")).length, 1);
    assert.equal(walkTree(regRow, (n) => n.className.includes("prev-badge")).length, 0);

    // Row 2: P_OOS (javascript: rejected -> NO <img>, OOS badge, disabled add button)
    const oosRow = rows[2];
    assert.equal(walkTree(oosRow, (n) => n.tagName === "IMG").length, 0);
    const oosBadges = walkTree(oosRow, (n) => n.className.includes("oos-badge"));
    assert.equal(oosBadges.length, 1);
    assert.equal(oosBadges[0].textContent, "אזל מהמלאי");
    const oosAddBtn = walkTree(oosRow, (n) => n.className.includes("add-btn"))[0];
    assert.equal(oosAddBtn.disabled, true);

    // Row 3: P_WEIGHT (selling_method !== BY_UNIT -> "לפי משקל" badge, disabled add button)
    const weightRow = rows[3];
    const weightBadges = walkTree(weightRow, (n) => n.className.includes("weight-badge"));
    assert.equal(weightBadges.length, 1);
    assert.equal(weightBadges[0].textContent, "לפי משקל");
    const weightAddBtn = walkTree(weightRow, (n) => n.className.includes("add-btn"))[0];
    assert.equal(weightAddBtn.disabled, true);

    // Inline quantity stepper + "+ הוסף" button calls shufersal.add_to_cart
    const incBtn = walkTree(favRow, (n) => n.className.includes("qty-inc"))[0];
    const decBtn = walkTree(favRow, (n) => n.className.includes("qty-dec"))[0];
    const qtyVal = walkTree(favRow, (n) => n.className.includes("qty-val"))[0];
    const addBtn = walkTree(favRow, (n) => n.className.includes("add-btn"))[0];

    assert.equal(qtyVal.textContent, "1");
    decBtn.dispatchEvent(new Event("click"));
    assert.equal(qtyVal.textContent, "1"); // clamped at 1
    incBtn.dispatchEvent(new Event("click"));
    incBtn.dispatchEvent(new Event("click"));
    assert.equal(qtyVal.textContent, "3");

    audioBeeps.length = 0;
    addBtn.dispatchEvent(new Event("click"));
    // Immediate 0ms feedback: disabled + "מוסיף..."
    assert.equal(addBtn.disabled, true);
    assert.equal(addBtn.textContent, "מוסיף...");
    await new Promise((r) => setTimeout(r, 10));

    const addCall = wsCalls.find((c) => c.service === "add_to_cart");
    assert.ok(addCall);
    assert.deepEqual(addCall.service_data, {
      product_code: "P_FAV",
      quantity: 3,
      increment: true,
      entry_id: "entry_main",
    });
    assert.deepEqual(audioBeeps, [880]);
    assert.equal(card._toast.textContent, "נוסף לעגלה ✓");
    assert.equal(addBtn.disabled, false);
    assert.equal(addBtn.textContent, "נוסף ✓");
    assert.match(addBtn.className, /\badded-ok\b/);

    // Pressing Enter / submitting form immediately cancels pending debounce (no duplicate call)
    wsCalls.length = 0;
    card._searchInput.value = "גבינה";
    card._searchInput.dispatchEvent(new Event("input"));
    assert.notEqual(card._searchTimer, null);
    await card._handleUnifiedSubmit();
    assert.equal(card._searchTimer, null);
    assert.equal(wsCalls.filter((c) => c.service === "search_products").length, 1);

    card.disconnectedCallback();
  } finally {
    delete globalThis.AudioContext;
  }
});

test("unified submit routes 8-13 digit numeric barcode directly to scan_barcode, enforces cooldown, and handles Hebrew scan results + learn flow", async () => {
  const wsCalls = [];
  const audioBeeps = [];
  globalThis.AudioContext = makeFakeAudioContext(audioBeeps);

  const hass = makeSampleHass({}, {
    callWS: async (msg) => {
      wsCalls.push(msg);
      if (msg.service === "scan_barcode") {
        if (msg.service_data.barcode === "7290000066318") {
          return {
            response: {
              status: "added_to_cart",
              barcode: "7290000066318",
              product_name: "חלב תנובה 3% 1 ליטר",
              product_code: "P_12345",
              price: 7.11,
              destination: "shufersal_cart",
              message_he: "נוסף לעגלת שופרסל",
            },
          };
        }
        if (msg.service_data.barcode === "7299999999999") {
          if (wsCalls.some((c) => c.service === "learn_barcode")) {
            return {
              response: {
                status: "added_to_cart",
                barcode: "7299999999999",
                product_name: "קוטג׳ תנובה 5%",
                product_code: "P_99887",
                price: 6.4,
                destination: "shufersal_cart",
              },
            };
          }
          return {
            response: {
              status: "fallback_unknown",
              barcode: "7299999999999",
              product_name: "7299999999999",
              destination: "shopping_list",
              candidates: [],
            },
          };
        }
      }
      if (msg.service === "search_products") {
        return {
          response: {
            query: msg.service_data.query,
            results: [
              {
                code: "P_99887",
                name: "קוטג׳ תנובה 5%",
                brand: "תנובה",
                unit_description: "250 גרם",
                in_stock: true,
                price: 6.4,
                price_text: "6.40 ₪",
                previously_ordered: true,
                image_url: "https://m.pricez.co.il/ProductPictures/200x/cottage.jpg",
              },
            ],
          },
        };
      }
      if (msg.service === "learn_barcode") {
        return { response: { ok: true } };
      }
      return { response: {} };
    },
  });

  try {
    const card = document.createElement("shufersal-scanner-card");
    card.setConfig({ default_quantity: 2 });
    card.hass = hass;

    // Pure numeric barcode (13 digits) submitted via unified bar -> scan_barcode directly!
    card._searchInput.value = "7290000066318";
    card._searchInput.dispatchEvent(new Event("input"));
    assert.equal(card._searchTimer, null); // does not auto-search numeric barcodes
    await card._handleUnifiedSubmit();

    assert.equal(wsCalls.length, 1);
    assert.equal(wsCalls[0].service, "scan_barcode");
    assert.deepEqual(wsCalls[0].service_data, { barcode: "7290000066318", quantity: 2 });
    assert.equal(card._searchInput.value, "");
    assert.equal(card._bannerName.textContent, "חלב תנובה 3% 1 ליטר");
    assert.equal(card._bannerPrice.textContent, "7.11 ₪");
    assert.equal(card._bannerBadge.textContent, "נוסף לעגלת שופרסל");
    assert.match(card._banner.className, /\bcart\b/);
    assert.deepEqual(audioBeeps, [880]);

    // Cooldown dedup: identical barcode within 2.5s ignored; after 2.5s accepted
    const baseNow = card._lastScannedAt;
    await card._handleBarcode("7290000066318", 1, { now: baseNow + 1000 });
    assert.equal(wsCalls.length, 1);
    await card._handleBarcode("7290000066318", 1, { now: baseNow + 3000 });
    assert.equal(wsCalls.length, 2);

    // Unknown barcode -> fallback banner + Hebrew learn box
    await card._handleBarcode("7299999999999", 1, { now: baseNow + 4000 });
    assert.equal(card._bannerBadge.textContent, "נשמר לרשימת הקניות");
    assert.match(card._banner.className, /\bfallback\b/);
    assert.match(card._learnBox.className, /\bvisible\b/);

    // Learn search -> renders candidate with thumbnail & prev badge -> learnAndAdd
    await card._runLearnSearch("קוטג");
    assert.equal(card._learnResults.children.length, 1);
    assert.equal(walkTree(card._learnResults, (n) => n.tagName === "IMG").length, 1);

    await card._learnAndAdd("P_99887", "קוטג׳ תנובה 5%");
    const learnCall = wsCalls.find((c) => c.service === "learn_barcode");
    assert.deepEqual(learnCall.service_data, {
      barcode: "7299999999999",
      product_code: "P_99887",
      product_name: "קוטג׳ תנובה 5%",
    });
    assert.equal(card._bannerBadge.textContent, "נוסף לעגלת שופרסל");
    assert.equal(card._learnBox.className, "learn-box");

    // Error classification -> Hebrew "שגיאה" badge & 200Hz tone
    audioBeeps.length = 0;
    card._renderScanResult("7290004", {
      status: "failed_fallback",
      destination: "none",
      barcode: "7290004",
      product_name: "7290004",
    });
    assert.match(card._banner.className, /\berror\b/);
    assert.equal(card._bannerBadge.textContent, "שגיאה");
    assert.deepEqual(audioBeeps, [200]);

    // Both destination -> "נוסף לעגלה ולרשימה"
    card._renderScanResult("7290002", {
      status: "added_to_both",
      destination: "both",
      barcode: "7290002",
      product_name: "גבינה צהובה",
    });
    assert.equal(card._bannerBadge.textContent, "נוסף לעגלה ולרשימה");

    card.disconnectedCallback();
  } finally {
    delete globalThis.AudioContext;
  }
});

test("multi-account entry_id is discovered and forwarded across search_products, add_to_cart, scan_barcode, and learn_barcode", async () => {
  const wsCalls = [];
  const hass = makeSampleHass({}, {
    devices: {
      dev_shufersal_1: {
        id: "dev_shufersal_1",
        name: "Shufersal Alpha",
        primary_config_entry: "entry_alpha",
      },
      dev_shufersal_2: {
        id: "dev_shufersal_2",
        name: "Shufersal Beta",
        config_entries: ["entry_beta"],
      },
    },
    callWS: async (msg) => {
      wsCalls.push(msg);
      if (msg.service === "scan_barcode") {
        if (msg.service_data.barcode === "7290000000001") {
          return {
            response: {
              status: "unknown_added_to_shopping_list",
              barcode: "7290000000001",
              destination: "shopping_list",
            },
          };
        }
        return {
          response: {
            status: "added_to_cart",
            barcode: msg.service_data.barcode,
            product_name: "חלב",
            destination: "shufersal_cart",
          },
        };
      }
      if (msg.service === "search_products") {
        return { response: { query: msg.service_data.query, results: [] } };
      }
      return { response: { ok: true } };
    },
  });
  hass.entities["binary_sensor.shufersal_beta_session_active"] = {
    entity_id: "binary_sensor.shufersal_beta_session_active",
    device_id: "dev_shufersal_2",
    platform: "shufersal",
    translation_key: "session_active",
  };
  hass.states["binary_sensor.shufersal_beta_session_active"] = { state: "on", attributes: {} };

  const accts = mod.discoverAccounts(hass);
  assert.equal(accts.length, 2);
  assert.equal(accts[0].entryId, "entry_alpha");
  assert.equal(accts[1].entryId, "entry_beta");

  const card = document.createElement("shufersal-scanner-card");
  card.setConfig({ device_id: "dev_shufersal_2" });
  card.hass = hass;

  await card._runLiveSearch("חלב");
  await card._addProductToCart({ code: "P_1001", name: "חלב" }, 2);
  await card._handleBarcode("7290000000001", 1, { now: 1000 });
  await card._learnAndAdd("P_1001", "חלב");

  const byService = (svc) => wsCalls.filter((c) => c.service === svc);
  for (const svc of ["search_products", "add_to_cart", "scan_barcode", "learn_barcode"]) {
    assert.ok(byService(svc).length >= 1, `Expected call to ${svc}`);
    for (const call of byService(svc)) {
      assert.equal(call.service_data.entry_id, "entry_beta", `Expected entry_id on ${svc}`);
    }
  }

  // Explicit entry_id override in config wins over device account entryId
  wsCalls.length = 0;
  card.setConfig({ device_id: "dev_shufersal_2", entry_id: "entry_override" });
  card.hass = hass;
  await card._addProductToCart({ code: "P_1001", name: "חלב" }, 1);
  assert.equal(wsCalls[0].service_data.entry_id, "entry_override");
});

test("ShufersalScannerCard falls back to hass.callService when callWS is unavailable", async () => {
  const svcCalls = [];
  const hass = makeSampleHass({}, {
    callService: async (domain, service, data, target, notifyOnError, returnResponse) => {
      svcCalls.push({ domain, service, data, target, notifyOnError, returnResponse });
      return { status: "added_to_cart", destination: "shufersal_cart", product_name: "לחם אחיד", price: 5.5 };
    },
  });
  const card = document.createElement("shufersal-scanner-card");
  card.setConfig({});
  card.hass = hass;
  await card._handleBarcode("7290001112223", 1, { now: 50000 });
  assert.equal(svcCalls.length, 1);
  assert.equal(svcCalls[0].domain, "shufersal");
  assert.equal(svcCalls[0].service, "scan_barcode");
  assert.equal(svcCalls[0].returnResponse, true);
  assert.equal(card._bannerBadge.textContent, "נוסף לעגלת שופרסל");
});

test("camera graceful fallback, _startCamera race condition cleanup, and disconnectedCallback cleanup", async () => {
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  // Graceful fallback when BarcodeDetector / mediaDevices missing
  delete globalThis.BarcodeDetector;
  delete window.BarcodeDetector;
  const fallbackCard = document.createElement("shufersal-scanner-card");
  fallbackCard.setConfig({});
  fallbackCard._searchInput.focused = false;
  await fallbackCard._startCamera();
  assert.match(fallbackCard._camMsg.textContent, /סריקת מצלמה אינה זמינה/);
  assert.equal(fallbackCard._searchInput.focused, true);

  let resolveGUM;
  let tracksStopped = 0;
  const makeMockStream = () => ({
    getTracks: () => [
      { stop: () => tracksStopped++ },
      { stop: () => tracksStopped++ },
    ],
  });

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((resolve) => {
            resolveGUM = resolve;
          }),
      },
    },
  });
  window.BarcodeDetector = class FakeBarcodeDetector {
    async detect() {
      return [];
    }
  };

  try {
    // Case A: _stopCamera() called while getUserMedia() is pending
    const card = document.createElement("shufersal-scanner-card");
    card.setConfig({});
    const startPromise = card._startCamera();
    assert.equal(card._camBtn.disabled, true);

    card._stopCamera();
    assert.equal(card._camBtn.disabled, false);

    resolveGUM(makeMockStream());
    await startPromise;

    assert.equal(tracksStopped, 2);
    assert.equal(card._cameraActive, false);
    assert.equal(card._scanTimer, null);
    assert.equal(card._video.srcObject, null);
    assert.equal(card._camBtn.disabled, false);
    assert.equal(card._camBtnLabel.textContent, "סריקה");

    // Case B: Element disconnected (isConnected = false) while getUserMedia() is pending
    tracksStopped = 0;
    const card2 = document.createElement("shufersal-scanner-card");
    card2.setConfig({});
    const startPromise2 = card2._startCamera();
    assert.equal(card2._camBtn.disabled, true);

    card2.isConnected = false;
    resolveGUM(makeMockStream());
    await startPromise2;

    assert.equal(tracksStopped, 2);
    assert.equal(card2._cameraActive, false);
    assert.equal(card2._scanTimer, null);
    assert.equal(card2._video.srcObject, null);

    // Case C: Active camera + pending debounce timer cleaned up by disconnectedCallback()
    tracksStopped = 0;
    const card3 = document.createElement("shufersal-scanner-card");
    card3.setConfig({});
    const startPromise3 = card3._startCamera();
    resolveGUM(makeMockStream());
    await startPromise3;
    assert.equal(card3._cameraActive, true);
    assert.equal(card3._camBtnLabel.textContent, "עצור סריקה");

    card3._searchInput.value = "חלב";
    card3._searchInput.dispatchEvent(new Event("input"));
    assert.notEqual(card3._searchTimer, null);

    card3.disconnectedCallback();
    assert.equal(card3._cameraActive, false);
    assert.equal(tracksStopped, 2);
    assert.equal(card3._video.srcObject, null);
    assert.equal(card3._searchTimer, null);
    assert.equal(card3._camBtnLabel.textContent, "סריקה");
  } finally {
    if (origNavDesc) {
      Object.defineProperty(globalThis, "navigator", origNavDesc);
    }
    delete window.BarcodeDetector;
  }
});

test("ShufersalStatusBadge covers all states, O(1) short-circuit, and rejects unsafe navigation_path", () => {
  const notSetUp = mod.computeBadgeState(null, { states: {} }, "Shufersal");
  assert.deepEqual([notSetUp.color, notSetUp.value], ["blue-grey", "Not set up"]);

  const check = (ov) => {
    const h = makeSampleHass(ov);
    return mod.computeBadgeState(mod.discoverAccounts(h)[0], h, "Shufersal");
  };

  const expired = check({
    "binary_sensor.shufersal_session_active": { state: "off" },
    "binary_sensor.shufersal_has_active_order": { state: "on" },
  });
  assert.deepEqual([expired.color, expired.value], ["red", "Session Expired"]);

  const activeOrder = check({
    "binary_sensor.shufersal_has_active_order": { state: "on" },
    "sensor.shufersal_active_order": { state: "Out for delivery" },
  });
  assert.deepEqual([activeOrder.color, activeOrder.value], ["blue", "Out for delivery"]);

  const cartFull = check({});
  assert.deepEqual([cartFull.color, cartFull.value], ["green", "4 · ₪142.50"]);

  const emptyCart = check({
    "sensor.shufersal_cart_items": { state: "0" },
    "sensor.shufersal_cart_total": { state: "0.00" },
  });
  assert.deepEqual([emptyCart.color, emptyCart.value], ["blue-grey", "Empty Cart"]);

  const badge = document.createElement("shufersal-status-badge");
  for (const bad of ["javascript:alert(1)", "https://evil.example/", "//evil.example/x", "/a<b", "/a\nb"]) {
    assert.throws(() => badge.setConfig({ navigation_path: bad }));
  }

  badge.setConfig({ name: "Shufersal", navigation_path: "/shufersal" });
  const h1 = makeSampleHass();
  badge.hass = h1;
  assert.equal(badge._lbl.textContent, "Shufersal");
  assert.equal(badge._val.textContent, "4 · ₪142.50");
  const initialRenders = badge._renderCount;

  const h2 = {
    ...h1,
    states: {
      ...h1.states,
      "sensor.unrelated_temp": { state: "24.5", attributes: {} },
    },
  };
  badge.hass = h2;
  assert.equal(badge._renderCount, initialRenders);

  const h3 = {
    ...h2,
    states: {
      ...h2.states,
      "sensor.shufersal_cart_items": { state: "5", attributes: {} },
      "sensor.shufersal_cart_total": { state: "155.00", attributes: {} },
    },
  };
  badge.hass = h3;
  assert.equal(badge._renderCount, initialRenders + 1);
  assert.equal(badge._val.textContent, "5 · ₪155.00");

  navHistory.length = 0;
  badge._onActivate();
  assert.deepEqual(navHistory, ["/shufersal"]);
});

test("session dot is red on unavailable/off and green on on, SHUFERSAL_CART_URL & inferRole attribute fallbacks", () => {
  assert.equal(mod.SHUFERSAL_CART_URL, "https://www.shufersal.co.il/online/he/cart");

  const card = document.createElement("shufersal-scanner-card");
  card.setConfig({});
  card.hass = makeSampleHass({
    "binary_sensor.shufersal_session_active": { state: "unavailable", attributes: {} },
  });
  assert.equal(card._sessionDot.className, "dot err");

  card.hass = makeSampleHass({
    "binary_sensor.shufersal_session_active": { state: "off", attributes: {} },
  });
  assert.equal(card._sessionDot.className, "dot err");

  card.hass = makeSampleHass({
    "binary_sensor.shufersal_session_active": { state: "on", attributes: {} },
  });
  assert.equal(card._sessionDot.className, "dot ok");

  assert.equal(mod.inferRole("sensor.custom_items", {}, { attributes: { line_count: 3 } }), "cart_items");
  assert.equal(mod.inferRole("sensor.custom_lines", {}, { attributes: { lines: [] } }), "cart_items");
  assert.equal(mod.inferRole("sensor.custom_ord", {}, { attributes: { order_code: "12345" } }), "active_order");
  assert.equal(mod.inferRole("sensor.custom_ord2", {}, { attributes: { active_count: 1 } }), "active_order");
  assert.equal(mod.inferRole("sensor.custom_scan", {}, { attributes: { barcode: "7290" } }), "last_scanned_product");
  assert.equal(mod.inferRole("sensor.custom_dest", {}, { attributes: { destination: "shufersal_cart" } }), "last_scanned_product");
});

test("ShufersalCartCard renders compact RTL rows, attribution, safe https product links, thumbnails, empty state, bulk delete, qty steppers, and single-item delete", async () => {
  const wsCalls = [];
  const makeCartHass = (lines) =>
    makeSampleHass(
      {
        "sensor.shufersal_cart_items": {
          state: String(lines.length),
          attributes: { lines },
        },
      },
      {
        devices: {
          dev_shufersal_1: {
            id: "dev_shufersal_1",
            name: "Shufersal Home",
            primary_config_entry: "entry_cart_main",
          },
        },
        callWS: async (msg) => {
          wsCalls.push(msg);
          return { response: { ok: true } };
        },
      }
    );

  // Helper checks
  assert.equal(mod.formatAttribution("אביב", []), "הוסיף: אביב");
  assert.equal(mod.formatAttribution("אביב", ["טלי"]), "הוסיף: אביב · עדכן: טלי");
  assert.equal(mod.formatAttribution("אביב", ["טלי", "דני"]), "הוסיף: אביב · עדכן: טלי, דני");
  assert.equal(mod.formatAttribution("", ["טלי"]), "");
  assert.equal(
    mod.resolveProductUrl("https://www.shufersal.co.il/online/he/p/P_1", "P_1"),
    "https://www.shufersal.co.il/online/he/p/P_1"
  );
  assert.equal(mod.resolveProductUrl("", "P_2"), "https://www.shufersal.co.il/online/he/p/P_2");
  assert.equal(mod.resolveProductUrl("javascript:alert(1)", "P_3"), null);
  assert.equal(mod.resolveProductUrl("http://evil.example/p/P_4", "P_4"), null);

  const card = document.createElement("shufersal-cart-card");
  card.setConfig({});
  assert.deepEqual(card.getGridOptions(), { columns: 12, min_columns: 6, rows: "auto" });
  assert.equal(card._card.getAttribute("dir"), "rtl");
  assert.equal(card._titleEl.textContent, "העגלה בשופרסל");

  const cartStyle = walkTree(card.shadowRoot, (n) => n.tagName === "STYLE")[0];
  assert.match(cartStyle.textContent, /direction:rtl/);
  assert.match(cartStyle.textContent, /text-align:right/);

  // Empty cart state
  card.hass = makeCartHass([]);
  assert.equal(card._countBadge.textContent, "0");
  assert.match(card._emptyEl.className, /\bvisible\b/);
  assert.equal(card._emptyEl.textContent, "העגלה ריקה כרגע");
  assert.equal(card._listEl.children.length, 0);
  assert.equal(card._bulkDeleteBtn.className.includes("visible"), false);

  // Populated cart lines covering attribution variants, product_url safety, thumbnails, BY_UNIT qty 1 & >1, BY_WEIGHT
  const lines = [
    {
      code: "P_MILK",
      name: "חלב תנובה 3%",
      quantity: 2,
      selling_method: "BY_UNIT",
      line_total: 14.22,
      product_url: "https://www.shufersal.co.il/online/he/p/P_MILK",
      image_url: "https://m.pricez.co.il/ProductPictures/200x/milk.jpg",
      added_by: "אביב",
      updated_by: [],
    },
    {
      code: "P_BREAD",
      name: "לחם אחיד",
      quantity: 1,
      selling_method: "BY_UNIT",
      line_total: 6.5,
      product_url: "",
      image_url: "http://insecure.example/bread.jpg",
      added_by: "אביב",
      updated_by: ["טלי"],
    },
    {
      code: "P_TOMATO",
      name: "עגבניות שרי",
      quantity: 1.5,
      selling_method: "BY_WEIGHT",
      line_total: 22.35,
      product_url: "javascript:alert(1)",
      image_url: "",
      added_by: "אביב",
      updated_by: ["טלי", "עומר"],
    },
    {
      code: "P_NOATTR",
      name: "שמן זית",
      quantity: 1,
      selling_method: "BY_UNIT",
      line_total: 39.9,
      product_url: "https://www.shufersal.co.il/online/he/p/P_NOATTR",
      image_url: null,
    },
  ];

  const hFull = makeCartHass(lines);
  card.hass = hFull;
  assert.equal(card._countBadge.textContent, "4");
  assert.equal(card._emptyEl.className.includes("visible"), false);
  assert.equal(card._listEl.children.length, 4);

  // O(1) short-circuit on unrelated state change
  const rendersBefore = card._renderCount;
  card.hass = {
    ...hFull,
    states: {
      ...hFull.states,
      "sensor.unrelated_temp": { state: "25.0", attributes: {} },
    },
  };
  assert.equal(card._renderCount, rendersBefore);

  const [milkRow, breadRow, tomatoRow, noAttrRow] = card._listEl.children;

  // Row 0: Milk — safe https thumbnail + onerror fallback to mdi:shopping-outline, safe product_url link, added_by only
  const milkImg = walkTree(milkRow, (n) => n.tagName === "IMG")[0];
  assert.ok(milkImg);
  assert.equal(milkImg.src, "https://m.pricez.co.il/ProductPictures/200x/milk.jpg");
  assert.equal(milkImg.loading, "lazy");
  assert.equal(milkImg.referrerPolicy, "no-referrer");
  const milkFallback = walkTree(milkRow, (n) => n.className.includes("cart-thumb-fallback"))[0];
  assert.equal(milkFallback.getAttribute("icon"), "mdi:shopping-outline");
  assert.equal(milkFallback.style.display, "none");
  milkImg.dispatchEvent(new Event("error"));
  assert.equal(milkImg.style.display, "none");
  assert.equal(milkFallback.style.display, "inline-flex");

  const milkLink = walkTree(milkRow, (n) => n.tagName === "A")[0];
  assert.ok(milkLink);
  assert.equal(milkLink.getAttribute("href"), "https://www.shufersal.co.il/online/he/p/P_MILK");
  assert.equal(milkLink.getAttribute("target"), "_blank");
  assert.equal(milkLink.getAttribute("rel"), "noopener noreferrer");
  assert.equal(
    walkTree(milkLink, (n) => n.tagName === "HA-ICON" && n.getAttribute("icon") === "mdi:open-in-new").length,
    1
  );
  const milkAttr = walkTree(milkRow, (n) => n.className.includes("cart-attr"))[0];
  assert.equal(milkAttr.textContent, "הוסיף: אביב");
  assert.equal(walkTree(milkRow, (n) => n.className.includes("cart-price"))[0].textContent, "14.22 ₪");

  // Row 1: Bread — http image rejected (fallback icon only), empty product_url falls back to safe Shufersal URL, added_by + updated_by
  assert.equal(walkTree(breadRow, (n) => n.tagName === "IMG").length, 0);
  assert.equal(
    walkTree(breadRow, (n) => n.className.includes("cart-thumb-fallback"))[0].getAttribute("icon"),
    "mdi:shopping-outline"
  );
  const breadLink = walkTree(breadRow, (n) => n.tagName === "A")[0];
  assert.equal(breadLink.getAttribute("href"), "https://www.shufersal.co.il/online/he/p/P_BREAD");
  assert.equal(breadLink.getAttribute("rel"), "noopener noreferrer");
  assert.equal(
    walkTree(breadRow, (n) => n.className.includes("cart-attr"))[0].textContent,
    "הוסיף: אביב · עדכן: טלי"
  );

  // Row 2: Tomato — javascript: product_url rejected (no <a>), BY_WEIGHT has read-only qty (no +/- buttons), multiple updaters joined with ', '
  assert.equal(walkTree(tomatoRow, (n) => n.tagName === "A").length, 0);
  assert.equal(walkTree(tomatoRow, (n) => n.className.includes("cart-qty-btn")).length, 0);
  assert.equal(walkTree(tomatoRow, (n) => n.className.includes("cart-qty-readonly"))[0].textContent, "1.5");
  assert.equal(
    walkTree(tomatoRow, (n) => n.className.includes("cart-attr"))[0].textContent,
    "הוסיף: אביב · עדכן: טלי, עומר"
  );

  // Row 3: No attribution line when added_by missing
  assert.equal(walkTree(noAttrRow, (n) => n.className.includes("cart-attr")).length, 0);

  // Quantity '+' button on Milk (qty 2 -> 3) updates immediately in 0ms and debounces add_to_cart with increment: false
  wsCalls.length = 0;
  const milkInc = walkTree(milkRow, (n) => n.className.includes("cart-qty-inc"))[0];
  milkInc.dispatchEvent(new Event("click"));
  assert.equal(walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-val"))[0].textContent, "3");
  assert.equal(wsCalls.length, 0);
  await new Promise((r) => setTimeout(r, mod.CART_QTY_DEBOUNCE_MS + 40));
  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].service, "add_to_cart");
  assert.deepEqual(wsCalls[0].service_data, {
    product_code: "P_MILK",
    quantity: 3,
    increment: false,
    entry_id: "entry_cart_main",
  });

  // Quantity '-' button on Milk (optimistic 3 -> 2 -> 1) debounces single add_to_cart(quantity: 1, increment: false)
  wsCalls.length = 0;
  walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-dec"))[0].dispatchEvent(new Event("click"));
  walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-dec"))[0].dispatchEvent(new Event("click"));
  assert.equal(walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-val"))[0].textContent, "1");
  await new Promise((r) => setTimeout(r, mod.CART_QTY_DEBOUNCE_MS + 40));
  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].service, "add_to_cart");
  assert.deepEqual(wsCalls[0].service_data, {
    product_code: "P_MILK",
    quantity: 1,
    increment: false,
    entry_id: "entry_cart_main",
  });

  // Quantity '-' button on Bread (qty 1 -> 0) marks removing in 0ms and calls remove_from_cart after debounce
  wsCalls.length = 0;
  const breadDec = walkTree(card._listEl.children[1], (n) => n.className.includes("cart-qty-dec"))[0];
  breadDec.dispatchEvent(new Event("click"));
  assert.equal(card._removing.has("P_BREAD"), true);
  assert.match(card._listEl.children[1].className, /\bremoving\b/);
  await new Promise((r) => setTimeout(r, mod.CART_QTY_DEBOUNCE_MS + 40));
  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].service, "remove_from_cart");
  assert.deepEqual(wsCalls[0].service_data, {
    product_codes: ["P_BREAD"],
    entry_id: "entry_cart_main",
  });

  // Single-item delete button ('✕') marks removing in 0ms and immediately calls remove_from_cart
  wsCalls.length = 0;
  const tomatoDel = walkTree(card._listEl.children[2], (n) => n.className.includes("cart-del-btn"))[0];
  assert.equal(tomatoDel.textContent, "✕");
  tomatoDel.dispatchEvent(new Event("click"));
  assert.equal(card._removing.has("P_TOMATO"), true);
  assert.match(card._listEl.children[2].className, /\bremoving\b/);
  assert.equal(
    walkTree(card._listEl.children[2], (n) => n.className.includes("cart-removing-badge"))[0].textContent,
    "מוחק..."
  );
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].service, "remove_from_cart");
  assert.deepEqual(wsCalls[0].service_data, {
    product_codes: ["P_TOMATO"],
    entry_id: "entry_cart_main",
  });

  // Refresh state with fresh lines so Milk & Bread are active again for multi-select bulk delete
  card.hass = makeCartHass(lines);

  // Checkbox multi-select + "מחק מסומנים (2)" calls remove_from_cart and clears selection
  wsCalls.length = 0;
  const milkCb = walkTree(card._listEl.children[0], (n) => n.className.includes("cart-check"))[0];
  const breadCb = walkTree(card._listEl.children[1], (n) => n.className.includes("cart-check"))[0];

  milkCb.checked = true;
  milkCb.dispatchEvent(new Event("change"));
  assert.match(card._bulkDeleteBtn.className, /\bvisible\b/);
  assert.equal(card._bulkDeleteBtn.textContent, "מחק מסומנים (1)");

  breadCb.checked = true;
  breadCb.dispatchEvent(new Event("change"));
  assert.equal(card._bulkDeleteBtn.textContent, "מחק מסומנים (2)");

  card._bulkDeleteBtn.dispatchEvent(new Event("click"));
  // Immediate 0ms removing feedback on both rows
  assert.equal(card._removing.has("P_MILK"), true);
  assert.equal(card._removing.has("P_BREAD"), true);
  assert.match(card._listEl.children[0].className, /\bremoving\b/);
  assert.match(card._listEl.children[1].className, /\bremoving\b/);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].service, "remove_from_cart");
  assert.deepEqual(wsCalls[0].service_data, {
    product_codes: ["P_MILK", "P_BREAD"],
    entry_id: "entry_cart_main",
  });
  assert.equal(card._selectedCodes.size, 0);
  assert.equal(card._bulkDeleteBtn.className.includes("visible"), false);
  assert.equal(milkCb.checked, false);
  assert.equal(breadCb.checked, false);
  card.disconnectedCallback();
});

test("ShufersalCartCard optimistic UI: rapid '+' clicks coalesce into one debounced call, in-flight pending spinner stays tappable, '✕' marks removing & rolls back with error toast on rejection, and disconnectedCallback cleans timers", async () => {
  const wsCalls = [];
  let pendingResolve = null;
  let pendingReject = null;
  let mode = "defer";

  const baseLines = [
    {
      code: "P_MILK",
      name: "חלב תנובה 3%",
      quantity: 1,
      selling_method: "BY_UNIT",
      line_total: 7.11,
      product_url: "https://www.shufersal.co.il/online/he/p/P_MILK",
      image_url: "",
    },
    {
      code: "P_BREAD",
      name: "לחם אחיד",
      quantity: 2,
      selling_method: "BY_UNIT",
      line_total: 13.0,
      product_url: "https://www.shufersal.co.il/online/he/p/P_BREAD",
      image_url: "",
    },
  ];

  const makeHass = (lines = baseLines) =>
    makeSampleHass(
      {
        "sensor.shufersal_cart_items": {
          state: String(lines.length),
          attributes: { lines },
        },
      },
      {
        devices: {
          dev_shufersal_1: {
            id: "dev_shufersal_1",
            name: "Shufersal Home",
            primary_config_entry: "entry_opt",
          },
        },
        callWS: (msg) => {
          wsCalls.push(msg);
          if (mode === "defer") {
            return new Promise((resolve, reject) => {
              pendingResolve = resolve;
              pendingReject = reject;
            });
          }
          if (mode === "reject") {
            return Promise.reject(new Error("Server unavailable"));
          }
          return Promise.resolve({ response: { ok: true } });
        },
      }
    );

  const card = document.createElement("shufersal-cart-card");
  card.setConfig({});
  card.hass = makeHass();

  // Verify tactile press feedback & pending styles exist in card stylesheet
  const cartStyle = walkTree(card.shadowRoot, (n) => n.tagName === "STYLE")[0];
  assert.match(cartStyle.textContent, /:active:not\(\[disabled\]\)\{transform:scale\(0\.92\)\}/);
  assert.match(cartStyle.textContent, /\.row\.pending\{/);
  assert.match(cartStyle.textContent, /\.cart-spinner\{/);

  // 1. Clicking '+' three times rapidly updates displayed qty immediately (1 -> 2 -> 3 -> 4) in 0ms
  const getQtyText = (idx) =>
    walkTree(card._listEl.children[idx], (n) => n.className.includes("cart-qty-val"))[0].textContent;
  assert.equal(getQtyText(0), "1");

  walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-inc"))[0].dispatchEvent(new Event("click"));
  assert.equal(getQtyText(0), "2");
  walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-inc"))[0].dispatchEvent(new Event("click"));
  assert.equal(getQtyText(0), "3");
  walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-inc"))[0].dispatchEvent(new Event("click"));
  assert.equal(getQtyText(0), "4");

  assert.equal(card._optimisticQty.get("P_MILK"), 4);
  assert.equal(card._pendingTimers.size, 1);
  assert.equal(wsCalls.length, 0);

  // After 350ms debounce, exactly ONE service call fires with quantity: 4, increment: false
  await new Promise((r) => setTimeout(r, mod.CART_QTY_DEBOUNCE_MS + 40));
  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].service, "add_to_cart");
  assert.deepEqual(wsCalls[0].service_data, {
    product_code: "P_MILK",
    quantity: 4,
    increment: false,
    entry_id: "entry_opt",
  });

  // While in-flight: row has .row.pending + spinner, and +/- buttons remain enabled
  assert.equal(card._inFlight.has("P_MILK"), true);
  assert.match(card._listEl.children[0].className, /\brow\b/);
  assert.match(card._listEl.children[0].className, /\bpending\b/);
  assert.equal(walkTree(card._listEl.children[0], (n) => n.className.includes("cart-spinner")).length, 1);
  assert.equal(walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-inc"))[0].disabled, false);
  assert.equal(walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-dec"))[0].disabled, false);

  // Resolve in-flight call -> _inFlight cleared, spinner removed
  pendingResolve({ response: { ok: true } });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(card._inFlight.has("P_MILK"), false);
  assert.equal(card._listEl.children[0].className.includes("pending"), false);
  assert.equal(walkTree(card._listEl.children[0], (n) => n.className.includes("cart-spinner")).length, 0);

  // When server catches up with qty 4, _optimisticQty clears cleanly
  card.hass = makeHass([{ ...baseLines[0], quantity: 4 }, baseLines[1]]);
  assert.equal(card._optimisticQty.has("P_MILK"), false);
  assert.equal(getQtyText(0), "4");

  // 2. Quantity update failure rolls back to real server qty and shows red Hebrew error toast
  wsCalls.length = 0;
  mode = "reject";
  walkTree(card._listEl.children[0], (n) => n.className.includes("cart-qty-inc"))[0].dispatchEvent(new Event("click"));
  assert.equal(getQtyText(0), "5");
  await new Promise((r) => setTimeout(r, mod.CART_QTY_DEBOUNCE_MS + 40));
  assert.equal(card._optimisticQty.has("P_MILK"), false);
  assert.equal(card._inFlight.has("P_MILK"), false);
  assert.equal(getQtyText(0), "4");
  assert.match(card._statusEl.className, /\bvisible\b/);
  assert.match(card._statusEl.textContent, /שגיאה בעדכון כמות/);

  // 3. Clicking '✕' immediately marks the row as removing in 0ms, and rolls back with error toast on rejection
  wsCalls.length = 0;
  mode = "defer";
  const breadDel = walkTree(card._listEl.children[1], (n) => n.className.includes("cart-del-btn"))[0];
  breadDel.dispatchEvent(new Event("click"));

  // Immediately (0ms): marked removing with faded class & "מוחק..." badge
  assert.equal(card._removing.has("P_BREAD"), true);
  assert.match(card._listEl.children[1].className, /\bremoving\b/);
  const remBadges = walkTree(card._listEl.children[1], (n) => n.className.includes("cart-removing-badge"));
  assert.equal(remBadges.length, 1);
  assert.equal(remBadges[0].textContent, "מוחק...");
  assert.equal(wsCalls.length, 1);
  assert.equal(wsCalls[0].service, "remove_from_cart");

  // Reject remove_from_cart -> rolls back removing state & shows red Hebrew error toast
  pendingReject(new Error("Cart locked"));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(card._removing.has("P_BREAD"), false);
  assert.equal(card._inFlight.has("P_BREAD"), false);
  assert.equal(card._listEl.children[1].className.includes("removing"), false);
  assert.equal(walkTree(card._listEl.children[1], (n) => n.className.includes("cart-removing-badge")).length, 0);
  assert.match(card._statusEl.className, /\bvisible\b/);
  assert.match(card._statusEl.textContent, /שגיאה במחיקה מהעגלה.*Cart locked/);

  // 4. disconnectedCallback() clears pending debounce timers so no service call fires after disconnect
  wsCalls.length = 0;
  mode = "resolve";
  walkTree(card._listEl.children[1], (n) => n.className.includes("cart-qty-inc"))[0].dispatchEvent(new Event("click"));
  assert.equal(card._pendingTimers.size, 1);
  card.disconnectedCallback();
  assert.equal(card._pendingTimers.size, 0);
  await new Promise((r) => setTimeout(r, mod.CART_QTY_DEBOUNCE_MS + 40));
  assert.equal(wsCalls.length, 0);
});

test("ShufersalScannerCard '+ הוסף' instant button feedback transitions 'מוסיף...' -> 'נוסף ✓' (1.2s) -> '+ הוסף', and reverts on error", async () => {
  let shouldReject = false;
  let resolveAdd = null;
  const hass = makeSampleHass({}, {
    callWS: (msg) => {
      if (msg.service === "search_products") {
        return Promise.resolve({
          response: {
            query: "חלב",
            results: [
              {
                code: "P_1",
                name: "חלב תנובה 3%",
                in_stock: true,
                selling_method: "BY_UNIT",
                price: 7.11,
              },
            ],
          },
        });
      }
      if (msg.service === "add_to_cart") {
        if (shouldReject) return Promise.reject(new Error("Out of stock"));
        return new Promise((resolve) => {
          resolveAdd = resolve;
        });
      }
      return Promise.resolve({ response: {} });
    },
  });

  const card = document.createElement("shufersal-scanner-card");
  card.setConfig({});
  card.hass = hass;

  const scannerStyle = walkTree(card.shadowRoot, (n) => n.tagName === "STYLE")[0];
  assert.match(scannerStyle.textContent, /:active:not\(\[disabled\]\)\{transform:scale\(0\.92\)\}/);

  await card._runLiveSearch("חלב");
  const addBtn = walkTree(card._resultsEl.children[0], (n) => n.className.includes("add-btn"))[0];
  assert.equal(addBtn.textContent, "+ הוסף");

  // Click -> immediate 0ms disabled + "מוסיף..."
  addBtn.dispatchEvent(new Event("click"));
  assert.equal(addBtn.disabled, true);
  assert.equal(addBtn.textContent, "מוסיף...");

  // Resolve -> green highlight "נוסף ✓"
  resolveAdd({ response: { status: "added" } });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(addBtn.disabled, false);
  assert.equal(addBtn.textContent, "נוסף ✓");
  assert.match(addBtn.className, /\badded-ok\b/);

  // Reverts back to "+ הוסף" after 1.2s
  await new Promise((r) => setTimeout(r, mod.ADD_BTN_SUCCESS_MS + 40));
  assert.equal(addBtn.textContent, "+ הוסף");
  assert.equal(addBtn.className.includes("added-ok"), false);

  // Error -> immediately reverts to "+ הוסף" & enabled
  shouldReject = true;
  addBtn.dispatchEvent(new Event("click"));
  assert.equal(addBtn.disabled, true);
  assert.equal(addBtn.textContent, "מוסיף...");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(addBtn.disabled, false);
  assert.equal(addBtn.textContent, "+ הוסף");
  assert.equal(addBtn.className.includes("added-ok"), false);
  assert.match(card._toast.className, /\berror\b/);

  card.disconnectedCallback();
});
