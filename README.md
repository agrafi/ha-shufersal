<p align="center">
  <img src="custom_components/shufersal/brand/icon.png" alt="Shufersal Online icon" width="120" height="120">
</p>

<h1 align="center">Shufersal Online for Home Assistant</h1>

<p align="center">
  Direct-to-cart barcode scanning, Israeli <code>729</code> product resolution, Home Shopping List sync, delivery tracking, and a built-in zero-YAML dashboard &amp; live camera scanner card for <strong>Shufersal Online</strong> (<code>www.shufersal.co.il</code>).
</p>

<p align="center">
  <a href="https://github.com/agrafi/ha-shufersal/actions/workflows/validate.yaml"><img src="https://github.com/agrafi/ha-shufersal/actions/workflows/validate.yaml/badge.svg" alt="HACS Validation"></a>
  <a href="https://github.com/agrafi/ha-shufersal/actions/workflows/hassfest.yaml"><img src="https://github.com/agrafi/ha-shufersal/actions/workflows/hassfest.yaml/badge.svg" alt="Hassfest Validation"></a>
  <a href="https://github.com/agrafi/ha-shufersal/actions/workflows/tests.yaml"><img src="https://github.com/agrafi/ha-shufersal/actions/workflows/tests.yaml/badge.svg" alt="Unit Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/agrafi/ha-shufersal" alt="MIT License"></a>
</p>

<p align="center">
  <a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=agrafi&repository=ha-shufersal&category=integration"><img src="https://my.home-assistant.io/badges/hacs_repository.svg" alt="Open your Home Assistant instance and open a repository inside the Home Assistant Community Store."></a>
  <a href="https://my.home-assistant.io/redirect/config_flow_start/?domain=shufersal"><img src="https://my.home-assistant.io/badges/config_flow_start.svg" alt="Open your Home Assistant instance and start setting up a new integration."></a>
</p>

---

> **Disclaimer:** This is an independent, unofficial community integration for Shufersal Online (`shufersal.co.il`) and is not affiliated with, endorsed by, or supported by Shufersal Ltd. **This integration never automates checkout or payment** — you always review and complete orders yourself in Shufersal Online.

## Features

- **Direct-to-cart barcode scanning with offline fallback** — scan empty packages as you toss them in the bin to add them straight to your live Shufersal Online cart. If your session expires, a product is out of stock/ambiguous, or Shufersal is unreachable, scans automatically fall back to your Home Assistant `todo.shopping_list` (configurable modes: `direct_to_cart`, `shopping_list`, or `both`).
- **Israeli `729` → `P_` barcode resolution** — automatically normalizes EAN-13/EAN-8/UPC barcodes, resolves Israeli `729` GTINs to Shufersal `P_` catalog SKUs, and supports optional OpenFoodFacts fallback for unrecognized barcodes.
- **Personal order-history barcode dictionary** — one tap imports your recent Shufersal Online order history to build a fast local product & barcode dictionary, plus inline **Search & Remember** directly in the scanner card for any unknown barcode.
- **Flexible authentication** — sign in with email & password in the UI or import browser session cookies if Shufersal ever prompts for OTP / reCAPTCHA, with built-in Home Assistant re-authentication flows.
- **Zero-YAML Camera Scanner Card & Built-in Dashboard** — auto-loaded native frontend module featuring:
  - Live browser camera scanner (`getUserMedia` + `BarcodeDetector`, 2.5 s cooldown dedup, Web Audio feedback beeps) + USB/Bluetooth HID keyboard-wedge scanner input
  - Built-in **Shufersal Shopping** dashboard, view, and compact section strategies
  - Dynamic **Shufersal Status** Home-view badge
- **Zero external dependencies** — built purely on Home Assistant's bundled `aiohttp` and zero-CDN pure DOM APIs (no `innerHTML`, no third-party JS libraries).
- **Safe by design** — never submits orders, never automates checkout or payment, and keeps cart/order actions strictly user-initiated.

## Installation

### Home Assistant Marketplace / HACS (Recommended)

1. Click the **Open repository in HACS / Marketplace** button above — or open **Marketplace / HACS → ⋮ → Custom repositories**, enter `https://github.com/agrafi/ha-shufersal`, and select category **Integration**.
2. Install **Shufersal Online** and restart Home Assistant if prompted.
3. Click **Add Integration** above (or go to **Settings → Devices & services → Add integration → Shufersal Online**).

### Manual Installation

Copy `custom_components/shufersal` into your Home Assistant `<config>/custom_components/shufersal` directory and restart Home Assistant.

### Authentication Setup

You can authenticate with either method (and switch anytime via **Reconfigure** or **Re-authenticate**):

1. **Email & Password (default):** Enter your Shufersal Online account email and password.
2. **Browser Cookie Import (fallback for OTP / reCAPTCHA):**
   If Shufersal challenges automated sign-in with an SMS/email OTP or reCAPTCHA:
   1. Sign in normally to [Shufersal Online](https://www.shufersal.co.il/online/he/) in Chrome, Edge, or Firefox.
   2. Open **DevTools (`F12`) → Network** tab and click any request to `www.shufersal.co.il` (for example `cartsummary` or `miniCart`).
   3. Under **Request Headers**, copy the full value of the **`Cookie`** header.
   4. In Home Assistant, choose **Import browser cookies** in the Shufersal setup/re-auth flow and paste the cookie header.

## Built-in Dashboard, Scanner Card & Status Badge

The integration automatically serves and registers `/shufersal/shufersal-dashboard.js` with zero manual resource setup (hard-reload your browser once after installing):

### 1. Full Shopping Dashboard (1 click, zero YAML — HA 2026.5+)
Go to **Settings → Dashboards → Add dashboard → Community dashboards → Shufersal Shopping**.
- Automatically discovers your Shufersal entities and your local `todo.shopping_list` (or other `todo.*` grocery list).
- Generates a 4-column Sections view with top badges, a conditional **Session Expired** attention banner, **Barcode Scanner & Quick Actions**, **Shufersal Live Cart**, **Home Shopping List** (with one-tap sync), and **Orders & Delivery**.
- Click **⋮ → Take control** anytime to customize manually.

### 2. Live Camera & HID Barcode Scanner Card (`custom:shufersal-scanner-card`)
Add via the visual card picker (**Shufersal Barcode Scanner**) or YAML:

```yaml
type: custom:shufersal-scanner-card
title: Kitchen Barcode Scanner
default_quantity: 1
show_camera: true
sound_enabled: true
```

- **Live Camera Scan:** Uses native `BarcodeDetector` on HTTPS (Android Chrome, Desktop Chrome/Edge) with automatic 2.5 s same-barcode cooldown and Web Audio feedback tones (mute toggleable). Automatically releases camera tracks when closed or navigating away.
- **USB / Bluetooth Scanner & Manual Input:** Focus the input box and scan with any HID keyboard-wedge barcode scanner (Enter submits and immediately re-focuses).
- **Unknown Barcode → Search & Remember:** If a scan falls back as unknown, an inline search box lets you search Shufersal Online, tap the matching product, remember the barcode permanently, and add it straight to your cart.

### 3. Compact Shopping Section (HA 2026.11+)
Inside any sections view: **Add section → Automatic section → Community sections → Shufersal Shopping** (includes a visual account picker, optional custom title, and heading tap navigation path).

### 4. View Strategy Inside an Existing Dashboard
Add a view in YAML mode:

```yaml
strategy:
  type: custom:shufersal
  # Optional:
  # device_id: "<your-ha-device-id>"
  # shopping_list_entity: todo.shopping_list
```

### 5. Dynamic Status Badge (`custom:shufersal-status-badge`)
Add via the Home-view badge picker (**Shufersal Status**) — displays a single color-coded pill: **Session Expired** (red) → **Active Order** (blue) → **Cart items & `₪` total** (green) → **Empty Cart** (blue-grey):

```yaml
type: custom:shufersal-status-badge
name: Shufersal
navigation_path: /shufersal # optional relative HA path on tap
```

## Entities Created

| Platform | Entity (`translation_key`) | Description |
|---|---|---|
| **To-do** | `shufersal_cart` | Live Shufersal Online shopping cart (`todo.shufersal_cart`) |
| **Sensor** | `cart_total` | Live cart total in ILS (`₪`) |
| **Sensor** | `cart_savings` | Live promotion / club savings in ILS (`₪`) |
| **Sensor** | `cart_items` | Total item count currently in the Shufersal cart |
| **Sensor** | `active_order` | Status of your current active Shufersal delivery order |
| **Sensor** | `selected_delivery_slot` | Reserved delivery date and time window |
| **Sensor** | `last_scanned_product` | Most recently scanned product name, barcode, and destination |
| **Sensor** | `learned_products` | Count of products in your local personal barcode dictionary |
| **Binary sensor** | `session_active` | `on` when your Shufersal Online session is authenticated and healthy |
| **Binary sensor** | `has_active_order` | `on` when an active order is scheduled or out for delivery |
| **Button** | `sync_shopping_list` | Matches & pushes your Home Shopping List items into the Shufersal cart |
| **Button** | `refresh_cart` | Refreshes live cart items, totals, savings, and active order status |
| **Button** | `import_order_history` | Imports past Shufersal orders into your local barcode dictionary |

## Actions (Services)

| Service | Parameters | Returns | Description |
|---|---|---|---|
| `shufersal.scan_barcode` | `barcode`, `quantity` (1–99), optional `target`, `entry_id` | `{ status, barcode, product_name, product_code, price, destination, message, message_he, candidates }` | Resolves a barcode and adds to Shufersal cart (or falls back to shopping list). Also fires `shufersal_barcode_scanned`. |
| `shufersal.search_products` | `query`, `limit` (1–25), optional `entry_id` | `{ query, results: [...] }` | Searches the Shufersal Online product catalog. |
| `shufersal.add_to_cart` | `product_code`, `quantity` (1–99), optional `increment`, `entry_id` | Cart update result | Adds a known Shufersal product SKU (`P_...`) directly to the cart. |
| `shufersal.sync_shopping_list` | optional `todo_entity_id`, `mark_completed`, `entry_id` | `{ added, already_in_cart, ambiguous, out_of_stock, by_weight, not_found }` | Syncs local `todo.*` shopping list items into your Shufersal cart. |
| `shufersal.learn_barcode` | `barcode`, `product_code`, optional `product_name`, `entry_id` | Saved mapping | Persistently maps a barcode to a Shufersal product code for instant future scans. |
| `shufersal.import_order_history` | optional `max_orders` (1–20), `entry_id` | Import summary | Learns products from recent Shufersal Online orders. |

## Automation Blueprints

Ready-to-import automation blueprints live in `blueprints/automation/shufersal/`:

- **ESPHome / USB Barcode Scanner Bridge** ([`blueprints/automation/shufersal/esphome_scanner_bridge.yaml`](blueprints/automation/shufersal/esphome_scanner_bridge.yaml)) — forwards barcodes from an ESPHome, MQTT, or USB HID `sensor`/`text`/`input_text` entity directly to `shufersal.scan_barcode` — [![Import Blueprint](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fagrafi%2Fha-shufersal%2Fblob%2Fmain%2Fblueprints%2Fautomation%2Fshufersal%2Fesphome_scanner_bridge.yaml)
- **Barcode Scan Voice Feedback (TTS)** ([`blueprints/automation/shufersal/barcode_scan_voice_feedback.yaml`](blueprints/automation/shufersal/barcode_scan_voice_feedback.yaml)) — announces every scanned Shufersal barcode (added to cart or fallback to shopping list) via Home Assistant TTS in Hebrew or English — [![Import Blueprint](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fagrafi%2Fha-shufersal%2Fblob%2Fmain%2Fblueprints%2Fautomation%2Fshufersal%2Fbarcode_scan_voice_feedback.yaml)

## Stage 3 Hardware Guide: Kitchen / Trash-Bin Barcode Scanner (ESPHome)

Mount a dedicated always-on barcode scanner beside your kitchen trash bin or pantry using either:
- **M5Stack Atom Lite + Atomic QRCode2 Base** (compact, plug-and-play UART, built-in RGB LED + button), or
- **Any ESP32 + Grow GM65 / GM67 1D/2D UART barcode module** (TX→GPIO22, RX→GPIO19, 9600 baud).

### Ready-to-Paste ESPHome YAML

```yaml
esphome:
  name: kitchen-barcode-scanner
  friendly_name: Kitchen Barcode Scanner

esp32:
  board: m5stack-atom
  framework:
    type: arduino

wifi:
  ssid: !secret wifi_ssid
  password: !secret wifi_password

api:
  encryption:
    key: !secret api_encryption_key

ota:
  - platform: esphome
    password: !secret ota_password

logger:

# M5Stack Atom Lite + Atomic QRCode2 (RX=GPIO22, TX=GPIO19, 9600 baud)
# For a generic ESP32 + GM65/GM67, adjust rx_pin / tx_pin to your wiring.
uart:
  id: scanner_uart
  rx_pin: GPIO22
  tx_pin: GPIO19
  baud_rate: 9600

# Optional status LED on Atom Lite (GPIO27)
light:
  - platform: fastled_clockless
    id: status_led
    name: "Scanner LED"
    chipset: SK6812
    pin: GPIO27
    num_leds: 1
    rgb_order: GRB

# Read newline/CR-terminated barcode strings from UART and fire esphome.barcode_scanned
text_sensor:
  - platform: template
    id: last_barcode
    name: "Last Scanned Barcode"

interval:
  - interval: 50ms
    then:
      - lambda: |-
          static std::string buf;
          static uint32_t last_ms = 0;
          static std::string last_code;
          while (id(scanner_uart).available()) {
            uint8_t c;
            id(scanner_uart).read_byte(&c);
            if (c == '\r' || c == '\n') {
              if (buf.size() >= 6) {
                uint32_t now = millis();
                // 2.5s same-barcode cooldown at the hardware edge
                if (buf != last_code || (now - last_ms) > 2500) {
                  last_code = buf;
                  last_ms = now;
                  id(last_barcode).publish_state(buf);
                  auto call = id(status_led).turn_on();
                  call.set_rgb(0.0, 1.0, 0.2);
                  call.perform();
                }
              }
              buf.clear();
            } else if (c >= 32 && c <= 126 && buf.size() < 48) {
              buf.push_back(static_cast<char>(c));
            }
          }

# Forward each new barcode to Home Assistant as `esphome.barcode_scanned`
automation:
  - trigger:
      - platform: state
        entity_id: last_barcode
    then:
      - homeassistant.event:
          event: esphome.barcode_scanned
          data:
            barcode: !lambda "return id(last_barcode).state;"
            scanner: "kitchen"
      - delay: 400ms
      - light.turn_off: status_led
```

### Home Assistant Automation (Modern HA 2026 YAML)

Import [`blueprints/automation/shufersal/esphome_scanner_bridge.yaml`](blueprints/automation/shufersal/esphome_scanner_bridge.yaml), or paste the equivalent automation for the ESPHome `Last Scanned Barcode` sensor:

```yaml
alias: Shufersal — Trash-Bin Barcode Scanner
mode: queued
max: 10
triggers:
  - trigger: state
    entity_id: sensor.kitchen_barcode_scanner_last_scanned_barcode
    not_from:
      - "unknown"
      - "unavailable"
conditions:
  - condition: template
    value_template: >-
      {{ trigger.to_state is not none
         and trigger.to_state.state not in ('', 'unknown', 'unavailable', 'none')
         and (trigger.to_state.state | regex_replace('[^0-9]', '') | length) >= 4 }}
actions:
  - action: shufersal.scan_barcode
    data:
      barcode: "{{ trigger.to_state.state }}"
      quantity: 1
    response_variable: scan_result
  - action: notify.persistent_notification
    data:
      title: "Shufersal Scan"
      message: "{{ scan_result.product_name | default(scan_result.barcode) }} — {{ scan_result.message }}"
```

## Security & Privacy

- All Shufersal Online requests use HTTPS (`https://www.shufersal.co.il`) with an isolated per-entry `aiohttp` cookie jar and strict redaction of passwords, session cookies, and CSRF tokens in diagnostics and logs.
- The frontend module (`shufersal-dashboard.js`) uses **pure DOM APIs only** (zero `innerHTML`, zero external CDNs, zero untrusted template interpolation) and strictly validates `navigation_path` against relative Home Assistant paths (`/^\/(?!\/).../`) to prevent XSS and open redirects.
- **No automated checkout:** the integration intentionally exposes zero checkout, payment, or order-submission endpoints.

## License

[MIT](LICENSE)
