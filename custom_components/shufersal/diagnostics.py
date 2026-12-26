"""Diagnostics support for Shufersal Online (redacts all credentials, cookies, and PII)."""

from __future__ import annotations

from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME
from homeassistant.core import HomeAssistant

from . import ShufersalConfigEntry
from .const import CONF_COOKIE_HEADER

TO_REDACT = {
    CONF_USERNAME,
    CONF_PASSWORD,
    CONF_COOKIE_HEADER,
    "cookie_header",
    "cookies",
    "accjwt",
    "JSESSIONID",
    "XSRF-TOKEN",
    "csrf",
    "token",
    "email",
    "phone",
    "mobile",
    "address",
    "addresses",
    "street",
    "city",
    "order_code",
}


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: ShufersalConfigEntry
) -> dict[str, Any]:
    """Return PII-free diagnostics for a Shufersal config entry."""
    coord = entry.runtime_data
    data = coord.data
    return {
        "entry": async_redact_data(dict(entry.data), TO_REDACT),
        "options": dict(entry.options),
        "state": {
            "session_active": bool(data.session_active) if data else False,
            "cart_line_count": len(data.cart_lines) if data else 0,
            "cart_item_count": data.cart_summary.item_count if data else 0,
            "cart_total": data.cart_summary.to_pay if data else None,
            "cart_savings": data.cart_summary.savings if data else None,
            "active_orders_count": len(data.active_orders) if data else 0,
            "has_selected_slot": bool(data and data.selected_slot),
            "learned_products": data.learned_count if data else coord.store.learned_count,
            "last_scan_status": (
                data.last_scanned.get("status")
                if data and isinstance(data.last_scanned, dict)
                else None
            ),
            "last_updated": (
                data.last_updated.isoformat() if data and data.last_updated else None
            ),
        },
    }
