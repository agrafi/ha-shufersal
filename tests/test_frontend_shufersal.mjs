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
    // Disabled entity must be skipped
    "sensor.shufersal_disabled": {
      entity_id: "sensor.shufersal_disabled",
      device_id: devId,
      platform: "shufersal",
      translation_key: "cart_total",
      disabled_by: "user",
    },
    // Unrelated integration ignored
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

test("registers custom elements, card, strategies, and status badge", () => {
  for (const tag of [
    "shufersal-scanner-card",
    "ll-strategy-dashboard-shufersal",
    "ll-strategy-view-shufersal",
    "ll-strategy-section-shufersal",
    "shufersal-section-strategy-editor",
    "shufersal-status-badge",
  ]) {
    assert.ok(registry.has(tag), `Missing custom element ${tag}`);
  }

  assert.ok(window.customCards.some((c) => c.type === "shufersal-scanner-card"));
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
  assert.equal(mod.ShufersalScannerCard.getStubConfig().type, "custom:shufersal-scanner-card");
  assert.ok(Array.isArray(mod.ShufersalScannerCard.getConfigForm().schema));
  assert.equal(mod.ShufersalStatusBadge.getStubConfig().type, "custom:shufersal-status-badge");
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

  // Fallback inference without translation_key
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
  assert.equal(mod.inferRole("button.my_refresh_cart", {}, {}), "refresh_cart");
  assert.equal(mod.inferRole("button.my_import_order_history", {}, {}), "import_order_history");

  // Memoization returns identical reference for unchanged entities/devices
  const c1 = mod.discoverAccountsCached(hass);
  const c2 = mod.discoverAccountsCached({ ...hass, states: { ...hass.states } });
  assert.equal(c1, c2);
});

test("dashboard, view, and section strategies handle populated, empty, shopping list detection & version gating", async () => {
  // Empty state
  const empty = await mod.ShufersalDashboardStrategy.generate({}, { entities: {}, devices: {}, states: {} });
  assert.equal(empty.views.length, 1);
  assert.match(empty.views[0].sections[0].cards[1].content, /No Shufersal Online account/);

  // Populated dashboard
  const hass = makeSampleHass();
  const dash = await mod.ShufersalDashboardStrategy.generate({}, hass);
  assert.equal(dash.title, "Shufersal Shopping");
  assert.equal(dash.views.length, 1);
  const view = dash.views[0];
  assert.equal(view.type, "sections");
  assert.equal(view.max_columns, 4);
  assert.equal(view.path, "shufersal");
  assert.equal(view.badges.length, 4);

  // Conditional session expired banner + 4 sections = 5 sections
  assert.equal(view.sections.length, 5);
  const alertSection = view.sections[0];
  assert.deepEqual(alertSection.visibility, [
    { condition: "state", entity: "binary_sensor.shufersal_session_active", state_not: "on" },
  ]);

  // Section 1: Scanner card + Cart Total / Savings / Last Scanned tiles
  const s1 = view.sections[1].cards;
  assert.ok(s1.some((c) => c.type === "custom:shufersal-scanner-card"));
  assert.ok(s1.some((c) => c.entity === "sensor.shufersal_cart_total"));
  assert.ok(s1.some((c) => c.entity === "sensor.shufersal_cart_savings"));
  assert.ok(s1.some((c) => c.entity === "sensor.shufersal_last_scanned_product"));

  // Section 2: Shufersal Live Cart todo-list + Refresh Cart shortcut
  const s2 = view.sections[2].cards;
  assert.ok(s2.some((c) => c.type === "todo-list" && c.entity === "todo.shufersal_cart"));
  assert.ok(s2.some((c) => c.type === "shortcut" && c.label === "Refresh Cart"));

  // Section 3: Home Shopping List auto-detected todo.shopping_list + Sync shortcut
  const s3 = view.sections[3].cards;
  assert.ok(s3.some((c) => c.type === "todo-list" && c.entity === "todo.shopping_list"));
  assert.ok(s3.some((c) => c.type === "shortcut" && c.label === "Sync to Shufersal Cart"));

  // Section 4: Orders & Delivery
  const s4 = view.sections[4].cards;
  assert.ok(s4.some((c) => c.entity === "sensor.shufersal_active_order"));
  assert.ok(s4.some((c) => c.entity === "sensor.shufersal_selected_delivery_slot"));
  assert.ok(s4.some((c) => c.entity === "sensor.shufersal_learned_products"));
  assert.ok(s4.some((c) => c.type === "shortcut" && c.label === "Import Order History"));

  // Alternative todo list detection when todo.shopping_list is absent (never picks todo.shufersal_cart)
  const altHass = makeSampleHass();
  delete altHass.states["todo.shopping_list"];
  altHass.states["todo.kitchen_groceries"] = { state: "3", attributes: {} };
  assert.equal(mod.findShoppingListEntity({}, altHass, "todo.shufersal_cart"), "todo.kitchen_groceries");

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

  // Section strategy & editor
  const stub = mod.ShufersalSectionStrategy.getStubConfig(hass);
  assert.equal(stub.type, "custom:shufersal");
  assert.equal(stub.device_id, "dev_shufersal_1");
  const sec = await mod.ShufersalSectionStrategy.generate({ navigation_path: "/shufersal" }, hass);
  assert.equal(sec.type, "grid");
  assert.equal(sec.cards[0].tap_action.navigation_path, "/shufersal");
  assert.ok(sec.cards.some((c) => c.type === "custom:shufersal-scanner-card"));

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
  const noTodoHass = makeSampleHass();
  delete noTodoHass.states["todo.shopping_list"];
  assert.equal(mod.shouldRegenerateStrategy(noTodoHass, hass, true), true);
  assert.equal(mod.shouldRegenerateStrategy(hass, { ...hass, states: hass.states }, true), false);
});

test("ShufersalScannerCard handles manual submit, cooldown dedup, fallback_unknown search-and-learn, camera cleanup & sync toast", async () => {
  const wsCalls = [];
  const audioBeeps = [];

  globalThis.AudioContext = class FakeAudioContext {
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
          audioBeeps.push(osc.frequency.value);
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

  const hass = makeSampleHass({}, {
    callWS: async (msg) => {
      wsCalls.push(msg);
      if (msg.service === "scan_barcode") {
        if (msg.service_data.barcode === "7290000066318") {
          return {
            response: {
              status: "added",
              barcode: "7290000066318",
              product_name: "חלב תנובה 3% 1 ליטר",
              product_code: "P_12345",
              price: 7.11,
              destination: "cart",
              message: "Added 2 to Shufersal cart",
            },
          };
        }
        if (msg.service_data.barcode === "7299999999999") {
          if (wsCalls.some((c) => c.service === "learn_barcode")) {
            return {
              response: {
                status: "added",
                barcode: "7299999999999",
                product_name: "קוטג׳ תנובה 5%",
                product_code: "P_99887",
                price: 6.4,
                destination: "cart",
                message: "Added learned product to cart",
              },
            };
          }
          return {
            response: {
              status: "fallback_unknown",
              barcode: "7299999999999",
              product_name: "7299999999999",
              destination: "shopping_list",
              message: "Barcode not recognized; saved to shopping list",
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
                sku: "P_99887",
                barcode: "7299999999999",
                name: "קוטג׳ תנובה 5%",
                brand: "תנובה",
                unit_description: "250 גרם",
                in_stock: true,
                price: 6.4,
                price_text: "₪6.40",
              },
            ],
          },
        };
      }
      if (msg.service === "learn_barcode") {
        return { response: { ok: true } };
      }
      if (msg.service === "sync_shopping_list") {
        return {
          response: {
            added: 4,
            already_in_cart: 1,
            ambiguous: 0,
            out_of_stock: 1,
            by_weight: 0,
            not_found: 0,
          },
        };
      }
      return { response: {} };
    },
  });

  const card = document.createElement("shufersal-scanner-card");
  card.setConfig({ title: "Kitchen Scanner" });
  card.hass = hass;

  // Live summary pill reflects state
  assert.equal(card._sessionDot.className, "dot ok");
  assert.equal(card._summaryText.textContent, "4 items · ₪142.50");

  // Manual submit -> direct to cart
  card._barcodeInput.value = "7290000066318";
  card._qtyInput.value = "2";
  await card._handleBarcode("7290000066318", 2, { now: 10000 });
  assert.equal(wsCalls.length, 1);
  assert.deepEqual(wsCalls[0].service_data, { barcode: "7290000066318", quantity: 2 });
  assert.equal(wsCalls[0].return_response, true);
  assert.equal(card._bannerName.textContent, "חלב תנובה 3% 1 ליטר");
  assert.equal(card._bannerPrice.textContent, "₪7.11");
  assert.equal(card._bannerBadge.textContent, "Added to Shufersal Cart");
  assert.match(card._banner.className, /cart/);
  assert.deepEqual(audioBeeps, [880]);

  // Cooldown dedup: identical barcode within 2.5s is ignored
  await card._handleBarcode("7290000066318", 1, { now: 11500 });
  assert.equal(wsCalls.length, 1);
  // After 2.5s cooldown passes -> accepted again
  await card._handleBarcode("7290000066318", 1, { now: 13000 });
  assert.equal(wsCalls.length, 2);

  // Unknown barcode -> fallback banner + inline search-and-learn helper
  await card._handleBarcode("7299999999999", 1, { now: 14000 });
  assert.equal(card._bannerBadge.textContent, "Saved to Shopping List");
  assert.match(card._banner.className, /fallback/);
  assert.match(card._learnBox.className, /visible/);

  // Inline product search
  await card._runProductSearch("קוטג");
  assert.equal(wsCalls[wsCalls.length - 1].service, "search_products");
  assert.deepEqual(wsCalls[wsCalls.length - 1].service_data, { query: "קוטג", limit: 6 });
  assert.equal(card._learnResults.children.length, 1);

  // Tap result -> calls learn_barcode + adds to cart
  await card._learnAndAdd("P_99887", "קוטג׳ תנובה 5%");
  const learnCall = wsCalls.find((c) => c.service === "learn_barcode");
  assert.deepEqual(learnCall.service_data, {
    barcode: "7299999999999",
    product_code: "P_99887",
    product_name: "קוטג׳ תנובה 5%",
  });
  assert.equal(card._bannerBadge.textContent, "Added to Shufersal Cart");
  assert.equal(card._bannerName.textContent, "קוטג׳ תנובה 5%");
  assert.equal(card._learnBox.className, "learn-box");

  // Sync List -> Cart summary toast
  await card._runSyncShoppingList();
  assert.equal(card._toast.textContent, "Added 4, 1 already in cart, 1 out of stock");

  // Open Shufersal Cart button
  openedUrls.length = 0;
  card._openCartBtn.dispatchEvent(new Event("click"));
  assert.deepEqual(openedUrls, [
    { url: mod.SHUFERSAL_CART_URL, target: "_blank", features: "noopener,noreferrer" },
  ]);

  // Camera graceful fallback when BarcodeDetector / mediaDevices missing
  delete globalThis.BarcodeDetector;
  delete window.BarcodeDetector;
  card._barcodeInput.focused = false;
  await card._startCamera();
  assert.match(card._camMsg.textContent, /unavailable/);
  assert.equal(card._barcodeInput.focused, true);

  // Camera start + MediaStream track cleanup on disconnectedCallback()
  let tracksStopped = 0;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [
            { stop: () => tracksStopped++ },
            { stop: () => tracksStopped++ },
          ],
        }),
      },
    },
  });
  window.BarcodeDetector = class FakeBarcodeDetector {
    constructor(opts) {
      this.opts = opts;
    }
    async detect() {
      return [];
    }
  };

  await card._startCamera();
  assert.equal(card._cameraActive, true);
  assert.equal(card._camBtnLabel.textContent, "Stop Camera");
  card.disconnectedCallback();
  assert.equal(card._cameraActive, false);
  assert.equal(tracksStopped, 2);
  assert.equal(card._video.srcObject, null);

  if (origNavDesc) {
    Object.defineProperty(globalThis, "navigator", origNavDesc);
  }
  delete window.BarcodeDetector;
  delete globalThis.AudioContext;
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
  assert.equal(card._bannerBadge.textContent, "Added to Shufersal Cart");
});

test("ShufersalStatusBadge covers all states, O(1) short-circuit, and rejects unsafe navigation_path", () => {
  // Not set up
  const notSetUp = mod.computeBadgeState(null, { states: {} }, "Shufersal");
  assert.deepEqual([notSetUp.color, notSetUp.value], ["blue-grey", "Not set up"]);

  const check = (ov) => {
    const h = makeSampleHass(ov);
    return mod.computeBadgeState(mod.discoverAccounts(h)[0], h, "Shufersal");
  };

  // 1. Session expired -> red (highest priority even if active order or items exist)
  const expired = check({
    "binary_sensor.shufersal_session_active": { state: "off" },
    "binary_sensor.shufersal_has_active_order": { state: "on" },
  });
  assert.deepEqual([expired.color, expired.value], ["red", "Session Expired"]);

  // 2. Active order -> blue
  const activeOrder = check({
    "binary_sensor.shufersal_has_active_order": { state: "on" },
    "sensor.shufersal_active_order": { state: "Out for delivery" },
  });
  assert.deepEqual([activeOrder.color, activeOrder.value], ["blue", "Out for delivery"]);

  // 3. Non-empty cart -> green (items & ₪ total)
  const cartFull = check({});
  assert.deepEqual([cartFull.color, cartFull.value], ["green", "4 · ₪142.50"]);

  // 4. Empty cart -> blue-grey
  const emptyCart = check({
    "sensor.shufersal_cart_items": { state: "0" },
    "sensor.shufersal_cart_total": { state: "0.00" },
  });
  assert.deepEqual([emptyCart.color, emptyCart.value], ["blue-grey", "Empty Cart"]);

  // XSS / open-redirect validation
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

  // O(1) short-circuit on unrelated entity tick
  const h2 = {
    ...h1,
    states: {
      ...h1.states,
      "sensor.unrelated_temp": { state: "24.5", attributes: {} },
    },
  };
  badge.hass = h2;
  assert.equal(badge._renderCount, initialRenders);

  // Watched entity change DOES re-render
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

  // Navigation on activate
  navHistory.length = 0;
  badge._onActivate();
  assert.deepEqual(navHistory, ["/shufersal"]);
});

test("multi-account entry_id is discovered and forwarded in all 4 scanner service calls", async () => {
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
              message: "Unknown barcode added to shopping list",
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
      if (msg.service === "learn_barcode") {
        return { response: { ok: true } };
      }
      if (msg.service === "sync_shopping_list") {
        return { response: { added: 1 } };
      }
      return { response: {} };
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

  // 1. scan_barcode
  await card._handleBarcode("7290000000001", 1, { now: 1000 });
  // 2. search_products
  await card._runProductSearch("חלב");
  // 3. learn_barcode (also triggers scan_barcode again)
  await card._learnAndAdd("P_1001", "חלב");
  // 4. sync_shopping_list
  await card._runSyncShoppingList();

  const byService = (svc) => wsCalls.filter((c) => c.service === svc);
  assert.ok(byService("scan_barcode").length >= 1);
  assert.equal(byService("search_products").length, 1);
  assert.equal(byService("learn_barcode").length, 1);
  assert.equal(byService("sync_shopping_list").length, 1);

  for (const svc of ["scan_barcode", "search_products", "learn_barcode", "sync_shopping_list"]) {
    for (const call of byService(svc)) {
      assert.equal(call.service_data.entry_id, "entry_beta", `Expected entry_id on ${svc}`);
    }
  }

  // Explicit entry_id override in config wins over device account entryId
  wsCalls.length = 0;
  card.setConfig({ device_id: "dev_shufersal_2", entry_id: "entry_override" });
  card.hass = hass;
  await card._runSyncShoppingList();
  assert.equal(wsCalls[0].service_data.entry_id, "entry_override");
});

test("scan result classification handles shufersal_cart, both, unknown_added_to_shopping_list, and failed_fallback", async () => {
  const audioBeeps = [];
  globalThis.AudioContext = class FakeAudioContext {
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
          audioBeeps.push(osc.frequency.value);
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

  let nextResponse = {};
  const hass = makeSampleHass({}, {
    callWS: async () => ({ response: nextResponse }),
  });

  const card = document.createElement("shufersal-scanner-card");
  card.setConfig({});
  card.hass = hass;

  // 1. added_to_cart / shufersal_cart -> green cart badge & 880 Hz beep
  audioBeeps.length = 0;
  nextResponse = {
    status: "added_to_cart",
    destination: "shufersal_cart",
    barcode: "7290001",
    product_name: "חלב",
    price: 7.2,
  };
  await card._handleBarcode("7290001", 1, { now: 1000 });
  assert.match(card._banner.className, /\bcart\b/);
  assert.equal(card._bannerBadge.textContent, "Added to Shufersal Cart");
  assert.deepEqual(audioBeeps, [880]);

  // 2. added_to_both / both -> green cart badge ("Added to Cart & List") & 880 Hz beep
  audioBeeps.length = 0;
  nextResponse = {
    status: "added_to_both",
    destination: "both",
    barcode: "7290002",
    product_name: "גבינה צהובה",
    price: 18.5,
  };
  await card._handleBarcode("7290002", 1, { now: 2000 });
  assert.match(card._banner.className, /\bcart\b/);
  assert.equal(card._bannerBadge.textContent, "Added to Cart & List");
  assert.deepEqual(audioBeeps, [880]);

  // 3. unknown_added_to_shopping_list -> amber fallback badge & opens inline Search & Remember
  audioBeeps.length = 0;
  nextResponse = {
    status: "unknown_added_to_shopping_list",
    destination: "shopping_list",
    barcode: "7290003",
    product_name: "7290003",
    candidates: [],
  };
  await card._handleBarcode("7290003", 1, { now: 3000 });
  assert.match(card._banner.className, /\bfallback\b/);
  assert.equal(card._bannerBadge.textContent, "Saved to Shopping List");
  assert.match(card._learnBox.className, /\bvisible\b/);
  assert.equal(card._pendingUnknownBarcode, "7290003");
  assert.deepEqual(audioBeeps, [520, 640]);

  // 4. failed_fallback / destination: none -> red error badge ("Failed to Save") & 200 Hz error beep
  audioBeeps.length = 0;
  nextResponse = {
    status: "failed_fallback",
    destination: "none",
    barcode: "7290004",
    product_name: "7290004",
    message: "No fallback shopping list available",
  };
  await card._handleBarcode("7290004", 1, { now: 4000 });
  assert.match(card._banner.className, /\berror\b/);
  assert.equal(card._bannerBadge.textContent, "Failed to Save");
  assert.deepEqual(audioBeeps, [200]);

  delete globalThis.AudioContext;
});

test("_startCamera race condition stops resolved tracks when stopped or disconnected during getUserMedia", async () => {
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");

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
    assert.equal(card2._camBtn.disabled, false);
  } finally {
    if (origNavDesc) {
      Object.defineProperty(globalThis, "navigator", origNavDesc);
    }
    delete window.BarcodeDetector;
  }
});

test("session dot is red on unavailable, inferRole matches real attributes/buttons, SHUFERSAL_CART_URL & shouldRegenerateStrategy", () => {
  // Cart URL points to full browser cart page
  assert.equal(mod.SHUFERSAL_CART_URL, "https://www.shufersal.co.il/online/he/cart");

  // Scanner card red dot on unavailable and off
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

  // inferRole fallbacks for _sync_shopping_list_to_cart & backend attributes
  assert.equal(mod.inferRole("button.my_sync_shopping_list_to_cart", {}, {}), "sync_shopping_list");
  assert.equal(mod.inferRole("sensor.custom_items", {}, { attributes: { line_count: 3 } }), "cart_items");
  assert.equal(mod.inferRole("sensor.custom_lines", {}, { attributes: { lines: [] } }), "cart_items");
  assert.equal(mod.inferRole("sensor.custom_ord", {}, { attributes: { order_code: "12345" } }), "active_order");
  assert.equal(mod.inferRole("sensor.custom_ord2", {}, { attributes: { active_count: 1 } }), "active_order");
  assert.equal(mod.inferRole("sensor.custom_scan", {}, { attributes: { barcode: "7290" } }), "last_scanned_product");
  assert.equal(mod.inferRole("sensor.custom_dest", {}, { attributes: { destination: "shufersal_cart" } }), "last_scanned_product");

  // shouldRegenerateStrategy ignores Shufersal's own todo.* via platform !== "shufersal" and skips hidden_by
  const base = makeSampleHass();
  delete base.states["todo.shopping_list"];
  base.entities["todo.my_second_shufersal_cart"] = {
    entity_id: "todo.my_second_shufersal_cart",
    device_id: "dev_shufersal_1",
    platform: "shufersal",
    hidden_by: "user",
  };
  const nextOnlyShufersalTodo = {
    ...base,
    states: {
      ...base.states,
      "todo.my_second_shufersal_cart": { state: "1", attributes: {} },
    },
  };
  assert.equal(mod.shouldRegenerateStrategy(base, nextOnlyShufersalTodo, true), false);

  // Adding a non-Shufersal todo.* DOES trigger regeneration
  const nextWithExternalTodo = {
    ...base,
    states: {
      ...base.states,
      "todo.shopping_list": { state: "2", attributes: {} },
    },
  };
  assert.equal(mod.shouldRegenerateStrategy(base, nextWithExternalTodo, true), true);
});
