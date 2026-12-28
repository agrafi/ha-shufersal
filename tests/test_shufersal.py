"""Comprehensive unit tests for the Shufersal Online Home Assistant integration."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import enum
import json
from pathlib import Path
import sys
import types
import unittest
from typing import Any
from urllib.parse import parse_qsl, urlparse

import aiohttp
from aiohttp import web
import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
INTEGRATION_DIR = REPO_ROOT / "custom_components" / "shufersal"
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _install_ha_stubs() -> None:
    """Install lightweight Home Assistant & voluptuous stubs when HA is not installed."""
    if "voluptuous" not in sys.modules:
        vol = types.ModuleType("voluptuous")

        class _Marker:
            def __init__(self, key: Any, default: Any = None) -> None:
                self.schema = key
                self.default = default

            def __hash__(self) -> int:
                return hash(self.schema)

            def __eq__(self, other: object) -> bool:
                return isinstance(other, _Marker) and self.schema == other.schema

        vol.Required = _Marker
        vol.Optional = _Marker
        vol.Schema = lambda spec, **kw: spec
        vol.All = lambda *args: args
        vol.Coerce = lambda t: t
        vol.Range = lambda **kw: kw
        vol.Length = lambda **kw: kw
        vol.In = lambda vals: vals
        sys.modules["voluptuous"] = vol

    if "homeassistant" in sys.modules:
        return

    def _pkg(name: str) -> types.ModuleType:
        mod = types.ModuleType(name)
        mod.__path__ = []
        sys.modules[name] = mod
        return mod

    _pkg("homeassistant")
    _pkg("homeassistant.components")
    _pkg("homeassistant.helpers")

    # homeassistant.const
    ha_const = types.ModuleType("homeassistant.const")

    class Platform(enum.StrEnum):
        TODO = "todo"
        SENSOR = "sensor"
        BINARY_SENSOR = "binary_sensor"
        BUTTON = "button"

    class EntityCategory(enum.StrEnum):
        DIAGNOSTIC = "diagnostic"
        CONFIG = "config"

    ha_const.Platform = Platform
    ha_const.EntityCategory = EntityCategory
    ha_const.CONF_USERNAME = "username"
    ha_const.CONF_PASSWORD = "password"
    sys.modules["homeassistant.const"] = ha_const

    # homeassistant.core
    ha_core = types.ModuleType("homeassistant.core")

    class SupportsResponse(enum.StrEnum):
        NONE = "none"
        OPTIONAL = "optional"
        ONLY = "only"

    class HomeAssistant:
        pass

    class ServiceCall:
        def __init__(
            self,
            data: dict[str, Any],
            return_response: bool = False,
            context: Any = None,
        ) -> None:
            self.data = data
            self.return_response = return_response
            self.context = context

    ha_core.HomeAssistant = HomeAssistant
    ha_core.ServiceCall = ServiceCall
    ha_core.SupportsResponse = SupportsResponse
    ha_core.callback = lambda fn: fn
    sys.modules["homeassistant.core"] = ha_core

    # homeassistant.exceptions
    ha_exc = types.ModuleType("homeassistant.exceptions")

    class HomeAssistantError(Exception):
        pass

    class ConfigEntryError(HomeAssistantError):
        pass

    class ConfigEntryAuthFailed(HomeAssistantError):
        pass

    ha_exc.HomeAssistantError = HomeAssistantError
    ha_exc.ConfigEntryError = ConfigEntryError
    ha_exc.ConfigEntryAuthFailed = ConfigEntryAuthFailed
    sys.modules["homeassistant.exceptions"] = ha_exc

    # homeassistant.config_entries
    ha_ce = types.ModuleType("homeassistant.config_entries")

    class ConfigEntry:
        def __class_getitem__(cls, _item: Any) -> type:
            return cls

        def __init__(
            self,
            *,
            entry_id: str = "entry_1",
            title: str = "Shufersal Online",
            domain: str = "shufersal",
            data: dict[str, Any] | None = None,
            options: dict[str, Any] | None = None,
        ) -> None:
            self.entry_id = entry_id
            self.title = title
            self.domain = domain
            self.data = data or {}
            self.options = options or {}
            self.runtime_data: Any = None
            self._unload_cbs: list[Any] = []
            self.reauth_calls: list[Any] = []

        def async_on_unload(self, cb: Any) -> None:
            self._unload_cbs.append(cb)

        def async_start_reauth(self, hass: Any) -> None:
            self.reauth_calls.append(hass)

    class ConfigFlow:
        def __init_subclass__(cls, **kwargs: Any) -> None:
            super().__init_subclass__()

    class OptionsFlowWithReload:
        config_entry: ConfigEntry

    ha_ce.ConfigEntry = ConfigEntry
    ha_ce.ConfigFlow = ConfigFlow
    ha_ce.ConfigFlowResult = dict
    ha_ce.OptionsFlowWithReload = OptionsFlowWithReload
    ha_ce.SOURCE_REAUTH = "reauth"
    ha_ce.SOURCE_RECONFIGURE = "reconfigure"
    sys.modules["homeassistant.config_entries"] = ha_ce

    # homeassistant.helpers.*
    ha_cv = types.ModuleType("homeassistant.helpers.config_validation")
    ha_cv.config_entry_only_config_schema = lambda d: {"domain": d}
    ha_cv.string = str
    ha_cv.boolean = bool
    ha_cv.entity_id = str
    ha_cv.ensure_list = lambda v: [] if v is None else (list(v) if isinstance(v, (list, tuple)) else [v])
    sys.modules["homeassistant.helpers.config_validation"] = ha_cv

    ha_aio = types.ModuleType("homeassistant.helpers.aiohttp_client")
    ha_aio.async_create_clientsession = lambda hass, **kw: aiohttp.ClientSession(
        cookie_jar=kw.get("cookie_jar")
    )
    sys.modules["homeassistant.helpers.aiohttp_client"] = ha_aio

    ha_typing = types.ModuleType("homeassistant.helpers.typing")
    ha_typing.ConfigType = dict
    sys.modules["homeassistant.helpers.typing"] = ha_typing

    ha_dr = types.ModuleType("homeassistant.helpers.device_registry")

    class DeviceEntryType(enum.StrEnum):
        SERVICE = "service"

    class DeviceInfo(dict):
        def __init__(self, **kw: Any) -> None:
            super().__init__(**kw)

    ha_dr.DeviceEntryType = DeviceEntryType
    ha_dr.DeviceInfo = DeviceInfo
    sys.modules["homeassistant.helpers.device_registry"] = ha_dr

    ha_er = types.ModuleType("homeassistant.helpers.entity_registry")
    ha_er.async_get = lambda hass: getattr(hass, "_entity_registry", None)
    sys.modules["homeassistant.helpers.entity_registry"] = ha_er

    ha_ep = types.ModuleType("homeassistant.helpers.entity_platform")
    ha_ep.AddEntitiesCallback = Any
    sys.modules["homeassistant.helpers.entity_platform"] = ha_ep

    ha_storage = types.ModuleType("homeassistant.helpers.storage")

    class Store:
        def __class_getitem__(cls, _item: Any) -> type:
            return cls

        def __init__(self, hass: Any, version: int, key: str) -> None:
            self.hass = hass
            self.version = version
            self.key = key
            self._data: Any = None

        async def async_load(self) -> Any:
            return self._data

        async def async_save(self, data: Any) -> None:
            self._data = json.loads(json.dumps(data))

    ha_storage.Store = Store
    sys.modules["homeassistant.helpers.storage"] = ha_storage

    ha_uc = types.ModuleType("homeassistant.helpers.update_coordinator")

    class UpdateFailed(Exception):
        pass

    class DataUpdateCoordinator:
        def __class_getitem__(cls, _item: Any) -> type:
            return cls

        def __init__(
            self,
            hass: Any,
            logger: Any,
            *,
            name: str,
            update_interval: Any = None,
            config_entry: Any = None,
        ) -> None:
            self.hass = hass
            self.logger = logger
            self.name = name
            self.update_interval = update_interval
            self.config_entry = config_entry
            self.data: Any = None
            self.last_update_success: bool = True
            self.updated_data_calls: int = 0

        def async_set_updated_data(self, data: Any) -> None:
            self.data = data
            self.updated_data_calls += 1

        async def async_refresh(self) -> None:
            self.data = await self._async_update_data()

        async def async_request_refresh(self) -> None:
            await self.async_refresh()

        async def async_config_entry_first_refresh(self) -> None:
            await self.async_refresh()

    class CoordinatorEntity:
        def __class_getitem__(cls, _item: Any) -> type:
            return cls

        def __init__(self, coordinator: Any) -> None:
            self.coordinator = coordinator
            self.entity_id: str | None = None

        @property
        def available(self) -> bool:
            return bool(self.coordinator.last_update_success)

        async def async_added_to_hass(self) -> None:
            return None

    ha_uc.DataUpdateCoordinator = DataUpdateCoordinator
    ha_uc.CoordinatorEntity = CoordinatorEntity
    ha_uc.UpdateFailed = UpdateFailed
    sys.modules["homeassistant.helpers.update_coordinator"] = ha_uc

    ha_sel = types.ModuleType("homeassistant.helpers.selector")
    for name in (
        "BooleanSelector",
        "EntitySelector",
        "EntitySelectorConfig",
        "NumberSelector",
        "NumberSelectorConfig",
        "NumberSelectorMode",
        "SelectSelector",
        "SelectSelectorConfig",
        "SelectSelectorMode",
        "TextSelector",
        "TextSelectorConfig",
        "TextSelectorType",
    ):
        setattr(ha_sel, name, type(name, (), {"__init__": lambda self, *a, **kw: None}))
    ha_sel.NumberSelectorMode.BOX = "box"
    ha_sel.SelectSelectorMode.DROPDOWN = "dropdown"
    ha_sel.TextSelectorType.EMAIL = "email"
    ha_sel.TextSelectorType.PASSWORD = "password"
    ha_sel.TextSelectorType.TEXT = "text"
    sys.modules["homeassistant.helpers.selector"] = ha_sel

    # homeassistant.components.*
    ha_diag = types.ModuleType("homeassistant.components.diagnostics")

    def async_redact_data(data: dict[str, Any], to_redact: set[str]) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for k, v in data.items():
            if k in to_redact:
                out[k] = "**REDACTED**"
            elif isinstance(v, dict):
                out[k] = async_redact_data(v, to_redact)
            else:
                out[k] = v
        return out

    ha_diag.async_redact_data = async_redact_data
    sys.modules["homeassistant.components.diagnostics"] = ha_diag

    ha_todo = types.ModuleType("homeassistant.components.todo")

    class TodoItemStatus(enum.StrEnum):
        NEEDS_ACTION = "needs_action"
        COMPLETED = "completed"

    class TodoListEntityFeature(enum.IntFlag):
        CREATE_TODO_ITEM = 1
        DELETE_TODO_ITEM = 2
        UPDATE_TODO_ITEM = 4
        SET_DESCRIPTION_ON_ITEM = 8

    @dataclass
    class TodoItem:
        summary: str | None = None
        uid: str | None = None
        status: TodoItemStatus | None = None
        description: str | None = None

    class TodoListEntity:
        pass

    ha_todo.TodoItem = TodoItem
    ha_todo.TodoItemStatus = TodoItemStatus
    ha_todo.TodoListEntity = TodoListEntity
    ha_todo.TodoListEntityFeature = TodoListEntityFeature
    sys.modules["homeassistant.components.todo"] = ha_todo

    ha_sensor = types.ModuleType("homeassistant.components.sensor")

    class SensorDeviceClass(enum.StrEnum):
        MONETARY = "monetary"

    class SensorStateClass(enum.StrEnum):
        MEASUREMENT = "measurement"

    @dataclass(frozen=True, kw_only=True)
    class SensorEntityDescription:
        key: str
        translation_key: str | None = None
        device_class: Any = None
        native_unit_of_measurement: str | None = None
        suggested_display_precision: int | None = None
        state_class: Any = None
        entity_category: Any = None

    class SensorEntity:
        pass

    ha_sensor.SensorDeviceClass = SensorDeviceClass
    ha_sensor.SensorStateClass = SensorStateClass
    ha_sensor.SensorEntityDescription = SensorEntityDescription
    ha_sensor.SensorEntity = SensorEntity
    sys.modules["homeassistant.components.sensor"] = ha_sensor

    ha_bs = types.ModuleType("homeassistant.components.binary_sensor")

    class BinarySensorDeviceClass(enum.StrEnum):
        CONNECTIVITY = "connectivity"

    @dataclass(frozen=True, kw_only=True)
    class BinarySensorEntityDescription:
        key: str
        translation_key: str | None = None
        device_class: Any = None
        entity_category: Any = None

    class BinarySensorEntity:
        pass

    ha_bs.BinarySensorDeviceClass = BinarySensorDeviceClass
    ha_bs.BinarySensorEntityDescription = BinarySensorEntityDescription
    ha_bs.BinarySensorEntity = BinarySensorEntity
    sys.modules["homeassistant.components.binary_sensor"] = ha_bs

    ha_btn = types.ModuleType("homeassistant.components.button")

    @dataclass(frozen=True, kw_only=True)
    class ButtonEntityDescription:
        key: str
        translation_key: str | None = None

    class ButtonEntity:
        pass

    ha_btn.ButtonEntityDescription = ButtonEntityDescription
    ha_btn.ButtonEntity = ButtonEntity
    sys.modules["homeassistant.components.button"] = ha_btn


_install_ha_stubs()

from custom_components.shufersal.api import (  # noqa: E402
    CartLine,
    ShufersalApiClient,
    ShufersalApiError,
    ShufersalAuthError,
    ShufersalBlockedError,
    ShufersalInvalidUrlError,
    normalize_base_url,
    parse_cart_lines,
    parse_cart_summary,
    parse_cookie_header,
    parse_csrf_meta,
    parse_search_results,
)
from custom_components.shufersal.barcode import (  # noqa: E402
    barcode_from_shufersal_code,
    has_valid_check_digit,
    normalize_barcode,
    normalize_match_key,
    parse_list_item,
    shufersal_sku_candidates,
)
from custom_components.shufersal.binary_sensor import (  # noqa: E402
    BINARY_SENSORS,
    ShufersalBinarySensorEntity,
    ShufersalSessionActiveBinarySensor,
)
from custom_components.shufersal.button import BUTTONS, ShufersalButtonEntity  # noqa: E402
from custom_components.shufersal.const import (  # noqa: E402
    CONF_COOKIE_HEADER,
    CONF_OPENFOODFACTS_FALLBACK,
    CONF_SCAN_MODE,
    CONF_SHOPPING_LIST_ENTITY,
    EVENT_BARCODE_SCANNED,
    SCAN_MODE_BOTH,
    SCAN_MODE_DIRECT_TO_CART,
    SCAN_MODE_SHOPPING_LIST,
    VERSION,
)
from custom_components.shufersal.coordinator import ShufersalCoordinator  # noqa: E402
from custom_components.shufersal.diagnostics import async_get_config_entry_diagnostics  # noqa: E402
from custom_components.shufersal.sensor import SENSORS, ShufersalSensorEntity  # noqa: E402
from custom_components.shufersal.store import ShufersalCatalogStore  # noqa: E402
from custom_components.shufersal.todo import ShufersalCartTodoEntity  # noqa: E402
from homeassistant.components.todo import (  # noqa: E402
    TodoItem,
    TodoItemStatus,
    TodoListEntityFeature,
)
from homeassistant.config_entries import ConfigEntry  # noqa: E402
from homeassistant.exceptions import HomeAssistantError  # noqa: E402


# ---------------------------------------------------------------------------
# Fake Home Assistant harness for coordinator & entity tests
# ---------------------------------------------------------------------------


class _FakeBus:
    def __init__(self) -> None:
        self.events: list[tuple[str, dict[str, Any]]] = []

    def async_fire(self, event_type: str, event_data: dict[str, Any]) -> None:
        self.events.append((event_type, dict(event_data)))


class _FakeServices:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, dict[str, Any], dict[str, Any] | None]] = []
        self.todo_items: dict[str, list[dict[str, Any]]] = {"todo.shopping_list": []}

    async def async_call(
        self,
        domain: str,
        service: str,
        service_data: dict[str, Any] | None = None,
        *,
        target: dict[str, Any] | None = None,
        blocking: bool = False,
        return_response: bool = False,
    ) -> Any:
        data = dict(service_data or {})
        self.calls.append((domain, service, data, target))
        entity_id = (target or {}).get("entity_id", "todo.shopping_list")
        if domain == "todo" and service == "add_item":
            self.todo_items.setdefault(entity_id, []).append(
                {
                    "uid": f"uid_{len(self.todo_items[entity_id]) + 1}",
                    "summary": data["item"],
                    "status": "needs_action",
                }
            )
            return None
        if domain == "todo" and service == "get_items":
            statuses = set(data.get("status") or ["needs_action"])
            items = [
                it
                for it in self.todo_items.get(entity_id, [])
                if it.get("status", "needs_action") in statuses
            ]
            return {entity_id: {"items": items}}
        if domain == "todo" and service == "update_item":
            for it in self.todo_items.get(entity_id, []):
                if it["uid"] == data.get("item") or it["summary"] == data.get("item"):
                    if "status" in data:
                        it["status"] = data["status"]
            return None
        return None


class _FakeAuth:
    def __init__(self) -> None:
        self.users: dict[str, Any] = {}

    async def async_get_user(self, user_id: str) -> Any:
        return self.users.get(user_id)


class _FakeHass:
    def __init__(self) -> None:
        self.bus = _FakeBus()
        self.services = _FakeServices()
        self.auth = _FakeAuth()
        self.data: dict[str, Any] = {}


# ---------------------------------------------------------------------------
# Fake Shufersal SAP Commerce (Hybris) HTTP server
# ---------------------------------------------------------------------------


class _FakeShufersalServer:
    """In-process aiohttp server mimicking Shufersal's verified Hybris endpoints."""

    def __init__(self) -> None:
        self.cart: list[dict[str, Any]] = [
            {
                "code": "P_66318",
                "name": "חלב תנובה 3% 1 ליטר",
                "qty": 1.0,
                "method": "BY_UNIT",
                "unit_price": 7.20,
            }
        ]
        self.catalog: dict[str, dict[str, Any]] = {
            "P_66318": {
                "code": "P_66318",
                "sku": "66318",
                "name": "חלב תנובה 3% 1 ליטר",
                "brandName": "תנובה",
                "unitDescription": "1 ליטר",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 7.20, "formattedValue": "₪7.20"},
            },
            "P_11110": {
                "code": "P_11110",
                "sku": "11110",
                "name": "ביצים L תבנית 12",
                "brandName": "גליקסמן",
                "unitDescription": "12 יח'",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 14.50, "formattedValue": "₪14.50"},
            },
            "P_22229": {
                "code": "P_22229",
                "sku": "22229",
                "name": "עגבניות שרי",
                "brandName": "שופרסל",
                "unitDescription": "ק\"ג",
                "sellingMethod": {"code": "BY_WEIGHT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 19.90, "formattedValue": "₪19.90"},
            },
            "P_33338": {
                "code": "P_33338",
                "sku": "33338",
                "name": "קוטג' תנובה 5%",
                "brandName": "תנובה",
                "unitDescription": "250 גרם",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "outOfStock"}},
                "price": {"value": 6.50, "formattedValue": "₪6.50"},
            },
            "P_44447": {
                "code": "P_44447",
                "sku": "44447",
                "name": "אבטיח שלם",
                "brandName": "שופרסל",
                "unitDescription": "יח'",
                "sellingMethod": {"code": "BY_PACKAGE"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 25.00, "formattedValue": "₪25.00"},
            },
        }
        self.off_products: dict[str, dict[str, Any]] = {
            "7290000099996": {
                "status": 1,
                "product": {
                    "product_name_he": "במבה אוסם",
                    "product_name": "Bamba Osem",
                    "brands": "אוסם",
                    "quantity": "80g",
                },
            }
        }
        self.expected_csrf = "csrf-initial-1"
        self.next_405_once = False
        self.block_mode: str | None = None
        self.force_401: bool = False
        self.xsrf_cookie_path: str = "/"
        self.empty_remove_200: bool = False
        self.raw_orders_body: str | None = None
        self.raw_wishlists_body: str | None = None
        self.raw_slots_body: str | None = None
        self.off_redirect_location: str | None = None
        self.redirect_probe_location: str | None = None
        self.request_log: list[dict[str, Any]] = []
        self.valid_email = "user@example.com"
        self.valid_password = "secret-password"
        self.valid_accjwt = "valid-jwt-cookie"

    def _render_cart_html(self) -> str:
        articles = []
        for idx, item in enumerate(self.cart):
            total = item["qty"] * item["unit_price"]
            method_cls = item["method"].lower()
            img_tag = (
                f'<img class="pic" src="{item["image_url"]}" alt="{item["name"]}" />'
                if item.get("image_url")
                else ""
            )
            articles.append(
                f'<article class="miglog-prod miglog-sellingmethod-{method_cls}" '
                f'data-product-code="{item["code"]}" data-entry-number="{idx}" '
                f'data-entry-qty="{item["qty"]:.1f}" '
                f'data-miglog-sellingmethod="{item["method"]}">'
                f"{img_tag}"
                f'<div class="miglog-prod-name"><a href="#">{item["name"]}</a></div>'
                f'<span class="miglog-prod-totalPrize">{total:.2f}</span>'
                f"</article>"
            )
        return "<div id='miniCart'>" + "".join(articles) + "</div>"

    def _check_block(self) -> web.Response | None:
        if self.block_mode == "403":
            return web.Response(status=403, text="Forbidden")
        if self.block_mode == "429":
            return web.Response(status=429, text="Too Many Requests")
        if self.block_mode == "waf_body":
            return web.Response(
                status=200, text="<html><body>Request Rejected by WAF</body></html>"
            )
        if self.block_mode == "captcha_redirect":
            return web.Response(status=302, headers={"Location": "/online/he/captcha"})
        return None

    def _is_signed_in(self, request: web.Request) -> bool:
        return request.cookies.get("accjwt") == self.valid_accjwt

    def build_app(self) -> web.Application:
        app = web.Application()

        @web.middleware
        async def log_and_block(request: web.Request, handler: Any) -> web.StreamResponse:
            self.request_log.append(
                {
                    "method": request.method,
                    "path": request.path,
                    "query": request.query_string,
                    "ordered_params": parse_qsl(request.query_string, keep_blank_values=True),
                    "csrftoken": request.headers.get("csrftoken"),
                }
            )
            if not request.path.startswith("/off/"):
                blocked = self._check_block()
                if blocked is not None:
                    return blocked
                if self.force_401:
                    return web.Response(status=401, text="Unauthorized")
            return await handler(request)

        app.middlewares.append(log_and_block)

        async def handle_login_page(request: web.Request) -> web.Response:
            resp = web.Response(
                text=f'<html><head><meta name="_csrf" content="{self.expected_csrf}"></head></html>',
                content_type="text/html",
            )
            resp.set_cookie("JSESSIONID", "sess-1")
            return resp

        async def handle_login_post(request: web.Request) -> web.Response:
            form = await request.post()
            if (
                form.get("j_username") == self.valid_email
                and form.get("j_password") == self.valid_password
                and form.get("CSRFToken") == self.expected_csrf
            ):
                resp = web.Response(
                    status=302, headers={"Location": "/online/he/login-hop"}
                )
                resp.set_cookie("accjwt", self.valid_accjwt)
                resp.set_cookie("XSRF-TOKEN", self.expected_csrf)
                return resp
            return web.Response(
                status=302, headers={"Location": "/online/he/login/?error=true"}
            )

        async def handle_login_hop(request: web.Request) -> web.Response:
            return web.Response(status=200, text="<html><body>Welcome</body></html>")

        async def handle_address_list(request: web.Request) -> web.Response:
            if not self._is_signed_in(request):
                return web.Response(
                    status=302, headers={"Location": "/online/he/login"}
                )
            return web.json_response(
                [{"id": "addr_1", "street": "DO NOT STORE THIS PII"}]
            )

        async def handle_search(request: web.Request) -> web.Response:
            raw_q = request.query.get("q", "")
            term = raw_q.replace(":relevance", "").strip()
            matches = []
            for prod in self.catalog.values():
                if (
                    term == prod["sku"]
                    or term == prod["code"]
                    or term in prod["name"]
                    or (term.startswith("729") and term.endswith(prod["sku"]))
                ):
                    matches.append(prod)
            raw_limit = request.query.get("limit")
            if raw_limit:
                try:
                    matches = matches[: max(1, int(raw_limit))]
                except ValueError:
                    pass
            return web.json_response({"results": matches})

        async def handle_cart_load(request: web.Request) -> web.Response:
            if not self._is_signed_in(request):
                return web.Response(status=302, headers={"Location": "/online/he/login"})
            return web.Response(text=self._render_cart_html(), content_type="text/html")

        async def handle_cart_summary(request: web.Request) -> web.Response:
            if not self._is_signed_in(request):
                return web.Response(status=302, headers={"Location": "/online/he/login"})
            total = sum(i["qty"] * i["unit_price"] for i in self.cart)
            count = sum(int(i["qty"]) for i in self.cart)
            html_body = (
                f'<div class="miglog-cart-summary-totalprice">{total:.2f}</div>'
                f'<div>סה”כ חסכת: ₪ 12.50</div>'
                f'<span id="cartTotalItems">{count}</span>'
            )
            return web.Response(text=html_body, content_type="text/html")

        async def handle_cart_add_grid(request: web.Request) -> web.Response:
            if self.next_405_once:
                self.next_405_once = False
                self.expected_csrf = "csrf-refreshed-2"
                return web.Response(status=405, text="Method Not Allowed")
            if request.headers.get("csrftoken") != self.expected_csrf:
                return web.Response(status=405, text="Bad CSRF")
            items = await request.json()
            for req_item in items:
                code = req_item["productCode"]
                qty = float(req_item["quantity"])
                prod = self.catalog.get(code)
                existing = next((c for c in self.cart if c["code"] == code), None)
                if existing:
                    existing["qty"] += qty
                else:
                    self.cart.append(
                        {
                            "code": code,
                            "name": prod["name"] if prod else code,
                            "qty": qty,
                            "method": "BY_UNIT",
                            "unit_price": prod["price"]["value"] if prod else 10.0,
                        }
                    )
            return web.Response(text=self._render_cart_html(), content_type="text/html")

        async def handle_cart_update(request: web.Request) -> web.Response:
            form = await request.post()
            if form.get("CSRFToken") != self.expected_csrf:
                return web.Response(status=405, text="Bad CSRF")
            if self.empty_remove_200 and int(request.query["qty"]) <= 0:
                return web.Response(status=200, text="<html><body>OK</body></html>")
            entry_num = int(request.query["entryNumber"])
            qty = int(request.query["qty"])
            if 0 <= entry_num < len(self.cart):
                if qty <= 0:
                    self.cart.pop(entry_num)
                else:
                    self.cart[entry_num]["qty"] = float(qty)
            return web.Response(text=self._render_cart_html(), content_type="text/html")

        async def handle_orders(request: web.Request) -> web.Response:
            if self.raw_orders_body is not None:
                return web.Response(
                    text=self.raw_orders_body, content_type="application/json"
                )
            return web.json_response(
                {
                    "activeOrders": [
                        {
                            "code": "ORD-100",
                            "status": {"code": "IN_PROGRESS", "name": "בהכנה"},
                            "deliveryDate": "2026-12-27",
                            "total": {"value": 245.50},
                        }
                    ],
                    "closedOrders": [
                        {
                            "code": "ORD-099",
                            "status": {"code": "COMPLETED", "name": "הושלמה"},
                            "deliveryDate": "2026-12-20",
                            "total": {"value": 310.00},
                        }
                    ],
                }
            )

        async def handle_order_detail(request: web.Request) -> web.Response:
            return web.json_response(
                {
                    "entries": [
                        {
                            "quantity": 2,
                            "product": {
                                "code": "P_11110",
                                "name": "ביצים L תבנית 12",
                                "sellingMethod": {"code": "BY_UNIT"},
                                "stock": {"stockLevelStatus": {"code": "inStock"}},
                                "deliveryItem": False,
                            },
                        },
                        {
                            "quantity": 1,
                            "product": {
                                "code": "P_DELIVERY",
                                "name": "דמי משלוח",
                                "sellingMethod": {"code": "BY_UNIT"},
                                "deliveryItem": True,
                            },
                        },
                    ]
                }
            )

        async def handle_selected_timeslot(request: web.Request) -> web.Response:
            resp = web.json_response(
                {
                    "selectedTimeSlot": {
                        "date": "2026-12-27",
                        "fromHour": "18:00",
                        "toHour": "20:00",
                        "available": True,
                    }
                }
            )
            resp.set_cookie(
                "XSRF-TOKEN", self.expected_csrf, path=self.xsrf_cookie_path
            )
            return resp

        async def handle_delivery_slots(request: web.Request) -> web.Response:
            if self.raw_slots_body is not None:
                return web.Response(
                    text=self.raw_slots_body, content_type="application/json"
                )
            return web.json_response(
                {
                    "days": [
                        {
                            "date": "2026-12-28",
                            "timeSlots": [
                                {"fromHour": "10:00", "toHour": "12:00", "available": True}
                            ],
                        }
                    ]
                }
            )

        async def handle_wishlists(request: web.Request) -> web.Response:
            if self.raw_wishlists_body is not None:
                return web.Response(
                    text=self.raw_wishlists_body, content_type="application/json"
                )
            return web.json_response([{"id": "wl_1", "name": "שבועי", "itemCount": 1}])

        async def handle_wishlist_detail(request: web.Request) -> web.Response:
            return web.json_response({"results": [self.catalog["P_66318"]]})

        async def handle_off(request: web.Request) -> web.Response:
            if self.off_redirect_location:
                return web.Response(
                    status=302, headers={"Location": self.off_redirect_location}
                )
            barcode = request.match_info["barcode"]
            data = self.off_products.get(barcode)
            if not data:
                return web.json_response({"status": 0}, status=404)
            return web.json_response(data)

        async def handle_redirect_probe(request: web.Request) -> web.Response:
            if self.redirect_probe_location:
                return web.Response(
                    status=302, headers={"Location": self.redirect_probe_location}
                )
            return web.Response(status=200, text="ok")

        app.router.add_get("/online/he/login", handle_login_page)
        app.router.add_post("/online/he/j_spring_security_check", handle_login_post)
        app.router.add_get("/online/he/login-hop", handle_login_hop)
        app.router.add_get("/online/he/checkout/address/list", handle_address_list)
        app.router.add_get("/online/he/search/results", handle_search)
        app.router.add_get("/online/he/cart/load", handle_cart_load)
        app.router.add_get("/online/he/cart/cartsummary", handle_cart_summary)
        app.router.add_post("/online/he/cart/addGrid", handle_cart_add_grid)
        app.router.add_post("/online/he/cart/update", handle_cart_update)
        app.router.add_get("/online/he/my-account/orders", handle_orders)
        app.router.add_get("/online/he/my-account/orders/{code}", handle_order_detail)
        app.router.add_get(
            "/online/he/timeSlot/preselection/getSelectedTimeslot",
            handle_selected_timeslot,
        )
        app.router.add_get(
            "/online/he/timeSlot/preselection/getHomeDeliverySlots",
            handle_delivery_slots,
        )
        app.router.add_get("/online/he/wishlist/getUserWishlists", handle_wishlists)
        app.router.add_get("/online/he/wishlist/getWishlist", handle_wishlist_detail)
        app.router.add_get("/online/he/redirect-probe", handle_redirect_probe)
        app.router.add_get("/off/{barcode}.json", handle_off)
        return app


# ---------------------------------------------------------------------------
# 1. Barcode & Matching Engine Tests
# ---------------------------------------------------------------------------


class TestBarcodeEngine(unittest.TestCase):
    def test_check_digit_ean13_and_ean8(self) -> None:
        self.assertTrue(has_valid_check_digit("7290000066318"))
        self.assertFalse(has_valid_check_digit("7290000066319"))
        self.assertTrue(has_valid_check_digit("96385074"))
        self.assertFalse(has_valid_check_digit("96385075"))
        self.assertFalse(has_valid_check_digit("12345"))
        self.assertFalse(has_valid_check_digit("729000006631a"))

    def test_normalize_barcode(self) -> None:
        self.assertEqual(normalize_barcode("729-0000-066318"), "7290000066318")
        # 12-digit UPC-A padded with leading 0 -> valid EAN-13
        self.assertEqual(normalize_barcode("012345678905"), "0012345678905")
        self.assertEqual(normalize_barcode(" 96385074 "), "96385074")
        # Bad check digit rejected
        self.assertIsNone(normalize_barcode("7290000066310"))
        self.assertIsNone(normalize_barcode("96385070"))
        self.assertIsNone(normalize_barcode(""))
        self.assertIsNone(normalize_barcode("abc"))

    def test_barcode_from_shufersal_code(self) -> None:
        self.assertEqual(barcode_from_shufersal_code("P_66318"), "7290000066318")
        self.assertEqual(barcode_from_shufersal_code("P_11110"), "7290000011110")
        self.assertEqual(barcode_from_shufersal_code("P_96385074"), "96385074")
        self.assertEqual(
            barcode_from_shufersal_code("P_7290000066318"), "7290000066318"
        )
        # Invalid check digit for 7290000066319
        self.assertIsNone(barcode_from_shufersal_code("P_66319"))

    def test_shufersal_sku_candidates(self) -> None:
        self.assertEqual(
            shufersal_sku_candidates("7290000066318"),
            ["7290000066318", "66318"],
        )
        self.assertEqual(
            shufersal_sku_candidates("0012345678905"),
            ["0012345678905", "12345678905"],
        )

    def test_parse_list_item(self) -> None:
        self.assertEqual(parse_list_item("חלב 3% x2"), ("חלב 3%", 2))
        self.assertEqual(parse_list_item("חלב 3% × 3"), ("חלב 3%", 3))
        self.assertEqual(parse_list_item("2x ביצים"), ("ביצים", 2))
        self.assertEqual(parse_list_item("מים מינרליים"), ("מים מינרליים", 1))
        # Clamped to 99
        self.assertEqual(parse_list_item("חלב x500"), ("חלב", 99))
        # Pack counts in parentheses MUST NOT be treated as quantity
        self.assertEqual(parse_list_item("מגבונים (72)"), ("מגבונים (72)", 1))
        self.assertEqual(parse_list_item("ביצים (12)"), ("ביצים (12)", 1))
        self.assertEqual(parse_list_item("ביצים (12) ×2"), ("ביצים (12)", 2))
        # Trailing integration fallback tags stripped BEFORE quantity parsing
        self.assertEqual(parse_list_item("חלב 3% ×2 (אופליין)"), ("חלב 3%", 2))
        self.assertEqual(parse_list_item("קוטג' 5% x3 (אזל מהמלאי)"), ("קוטג' 5%", 3))
        self.assertEqual(parse_list_item("עגבניות שרי (במשקל)"), ("עגבניות שרי", 1))
        # Leading 'ברקוד ' prefix stripped for fallback barcode items
        self.assertEqual(
            parse_list_item("ברקוד 7290000066318 (אופליין)"), ("7290000066318", 1)
        )
        self.assertEqual(
            parse_list_item("ברקוד 7290000066318 ×3 (אופליין)"), ("7290000066318", 3)
        )

    def test_normalize_match_key(self) -> None:
        self.assertEqual(
            normalize_match_key("חלב תנובה 3 אחוז"),
            normalize_match_key("תנובה 3% חלב"),
        )
        self.assertEqual(
            normalize_match_key("קוטג' 5 אחוזים"),
            normalize_match_key("5% קוטג"),
        )


# ---------------------------------------------------------------------------
# 2. URL Security & Parser Unit Tests
# ---------------------------------------------------------------------------


class TestSecurityAndParsers(unittest.TestCase):
    def test_normalize_base_url_enforces_public_https(self) -> None:
        self.assertEqual(
            normalize_base_url("https://www.shufersal.co.il/"),
            "https://www.shufersal.co.il",
        )
        for bad in (
            "http://www.shufersal.co.il",
            "https://user:pass@www.shufersal.co.il",
            "https://www.shufersal.co.il/online/he",
            "https://www.shufersal.co.il?x=1",
            "https://localhost",
            "https://foo.local",
            "https://127.0.0.1",
            "https://10.0.0.5",
            "https://192.168.1.1",
            "https://[::1]",
        ):
            with self.subTest(url=bad):
                with self.assertRaises(ShufersalInvalidUrlError):
                    normalize_base_url(bad)

    def test_parse_csrf_meta_both_orders(self) -> None:
        self.assertEqual(
            parse_csrf_meta('<meta name="_csrf" content="tok-123"/>'), "tok-123"
        )
        self.assertEqual(
            parse_csrf_meta('<meta content="tok-456" name="_csrf">'), "tok-456"
        )
        # Reject control characters in CSRF meta
        self.assertIsNone(
            parse_csrf_meta('<meta name="_csrf" content="bad\r\nX-Inject: 1"/>')
        )
        self.assertIsNone(
            parse_csrf_meta('<meta name="_csrf" content="bad\x00tok"/>')
        )

    def test_parse_cart_lines_and_summary(self) -> None:
        html_cart = """
        <article class="miglog-prod miglog-sellingmethod-by_unit"
                 data-product-code="P_66318" data-entry-number="3" data-entry-qty="2.0">
          <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="
               data-src="/medias/p66318.jpg?w=120&amp;h=120" />
          <div class="miglog-prod-name"><a href="/p">חלב &amp; שמנת 3%</a></div>
          <span class="miglog-prod-totalPrize">14.40</span>
        </article>
        <article class="miglog-prod" data-miglog-sellingmethod="BY_WEIGHT"
                 data-product-code="P_22229" data-entry-number="4" data-entry-qty="1.5">
          <img src="https://res.cloudinary.com/shufersal/p22229.png" />
          <div class="miglog-prod-name"><a href="/p2">עגבניות שרי</a></div>
          <span class="miglog-prod-totalPrize">29.85</span>
        </article>
        <article class="miglog-prod" data-miglog-sellingmethod="BY_UNIT"
                 data-product-code="P_11110" data-entry-number="5" data-entry-qty="1.0">
          <img src="javascript:alert(1)" />
          <div class="miglog-prod-name"><a href="/p3">ביצים</a></div>
          <span class="miglog-prod-totalPrize">14.50</span>
        </article>
        """
        lines = parse_cart_lines(html_cart)
        self.assertEqual(len(lines), 3)
        self.assertEqual(lines[0].product_code, "P_66318")
        self.assertEqual(lines[0].entry_number, 3)
        self.assertEqual(lines[0].quantity, 2)
        self.assertEqual(lines[0].name, "חלב & שמנת 3%")
        self.assertEqual(lines[0].selling_method, "BY_UNIT")
        self.assertEqual(lines[0].line_total, 14.40)
        self.assertEqual(
            lines[0].image_url,
            "https://www.shufersal.co.il/medias/p66318.jpg?w=120&h=120",
        )
        self.assertEqual(lines[1].selling_method, "BY_WEIGHT")
        self.assertEqual(
            lines[1].image_url,
            "https://res.cloudinary.com/shufersal/p22229.png",
        )
        self.assertIsNone(lines[2].image_url)

        summary = parse_cart_summary(
            '<div class="miglog-cart-summary-totalprice">1,234.50</div>'
            '<div>סה״כ חסכת: שקלים חדשים 45.20</div>'
            '<span id="cartTotalItems">14</span>'
        )
        self.assertEqual(summary.to_pay, 1234.50)
        self.assertEqual(summary.savings, 45.20)
        self.assertEqual(summary.item_count, 14)

    def test_parse_cookie_header(self) -> None:
        parsed = parse_cookie_header("Cookie: accjwt=abc=123; XSRF-TOKEN=xyz; badpair")
        self.assertEqual(parsed, {"accjwt": "abc=123", "XSRF-TOKEN": "xyz"})
        # Reject CR/LF/NUL in cookie values and names
        injected = parse_cookie_header(
            "accjwt=good; bad1=foo\r\nX-Evil: 1; bad2=bar\x00baz; bad\x00name=1"
        )
        self.assertEqual(injected, {"accjwt": "good"})

    def test_parse_search_results(self) -> None:
        prods = parse_search_results(
            {
                "results": [
                    {
                        "code": "P_66318",
                        "sku": "66318",
                        "name": "חלב &quot;תנובה&quot; 3%",
                        "brandName": "תנובה",
                        "unitDescription": "1 ליטר",
                        "sellingMethod": {"code": "BY_UNIT"},
                        "stock": {"stockLevelStatus": {"code": "inStock"}},
                        "price": {"value": 7.2, "formattedValue": "₪7.20"},
                    }
                ]
            }
        )
        self.assertEqual(len(prods), 1)
        self.assertEqual(prods[0].barcode, "7290000066318")
        self.assertEqual(prods[0].name, 'חלב "תנובה" 3%')
        self.assertTrue(prods[0].in_stock)
        self.assertIsNone(prods[0].image_url)
        self.assertFalse(prods[0].previously_ordered)
        as_dict = prods[0].to_dict()
        self.assertIn("image_url", as_dict)
        self.assertIn("previously_ordered", as_dict)
        self.assertIsNone(as_dict["image_url"])
        self.assertFalse(as_dict["previously_ordered"])

    def test_parse_search_results_image_url_extraction_and_sanitization(self) -> None:
        prods = parse_search_results(
            {
                "results": [
                    {
                        "code": "P_1",
                        "name": "Format priority + relative media URL",
                        "images": [
                            {"format": "zoom", "url": "https://cdn.example.com/z.jpg"},
                            {
                                "format": "product",
                                "imageType": "GALLERY",
                                "url": "/medias/gallery.jpg",
                            },
                            {
                                "format": "product",
                                "imageType": "PRIMARY",
                                "url": "/medias/sys_master/p1.jpg?w=200&amp;h=200",
                            },
                        ],
                    },
                    {
                        "code": "P_2",
                        "name": "Skips unsafe preferred entry and falls back to valid thumbnail",
                        "images": [
                            {"format": "product", "url": "javascript:alert(1)"},
                            {"format": "thumbnail", "url": "https://res.cloudinary.com/shufersal/p2.png"},
                        ],
                    },
                    {
                        "code": "P_3",
                        "name": "First valid unformatted entry",
                        "images": [
                            {"url": "http://www.shufersal.co.il/insecure.jpg"},
                            {"url": "/medias/custom.webp"},
                        ],
                    },
                    {
                        "code": "P_4",
                        "name": "Fallback imageUrl",
                        "imageUrl": "/medias/fallback_4.jpg",
                    },
                    {
                        "code": "P_5",
                        "name": "Fallback thumbnailUrl",
                        "thumbnailUrl": "HTTPS://cdn.example.com/thumb_5.jpg",
                    },
                    {
                        "code": "P_6",
                        "name": "Fallback image dict",
                        "image": {"url": "https://cdn.example.com/img_6.jpg"},
                    },
                    {
                        "code": "P_7",
                        "name": "All unsafe URLs rejected",
                        "images": [
                            {"format": "product", "url": "javascript:alert(1)"},
                            {"format": "thumbnail", "url": "data:image/svg+xml,<svg/>"},
                            {"format": "small", "url": "http://www.shufersal.co.il/a.jpg"},
                            {"format": "medium", "url": "//evil.example.com/a.jpg"},
                            {"format": "zoom", "url": "/\\evil.example.com/a.jpg"},
                            {"url": "https://user:pass@cdn.example.com/a.jpg"},
                            {"url": "https://cdn.example.com/a.jpg\r\nX-Inject: 1"},
                            {"url": "https://cdn.example.com/a.jpg\x00"},
                            {"url": "https://cdn.example.com/a&#10;b.jpg"},
                        ],
                        "imageUrl": "http://insecure.example.com/p7.jpg",
                        "thumbnailUrl": "data:text/html,boom",
                        "image": "javascript:void(0)",
                    },
                ]
            }
        )
        by_code = {p.code: p for p in prods}
        self.assertEqual(
            by_code["P_1"].image_url,
            "https://www.shufersal.co.il/medias/sys_master/p1.jpg?w=200&h=200",
        )
        self.assertEqual(
            by_code["P_2"].image_url,
            "https://res.cloudinary.com/shufersal/p2.png",
        )
        self.assertEqual(
            by_code["P_3"].image_url,
            "https://www.shufersal.co.il/medias/custom.webp",
        )
        self.assertEqual(
            by_code["P_4"].image_url,
            "https://www.shufersal.co.il/medias/fallback_4.jpg",
        )
        self.assertEqual(
            by_code["P_5"].image_url,
            "https://cdn.example.com/thumb_5.jpg",
        )
        self.assertEqual(
            by_code["P_6"].image_url,
            "https://cdn.example.com/img_6.jpg",
        )
        self.assertIsNone(by_code["P_7"].image_url)
        self.assertEqual(
            by_code["P_1"].to_dict()["image_url"],
            "https://www.shufersal.co.il/medias/sys_master/p1.jpg?w=200&h=200",
        )


# ---------------------------------------------------------------------------
# 3. Live HTTP API Client Tests (against in-process aiohttp fake server)
# ---------------------------------------------------------------------------


class TestShufersalApiClient(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.fake = _FakeShufersalServer()
        self.runner = web.AppRunner(self.fake.build_app())
        await self.runner.setup()
        self.site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await self.site.start()
        port = self.site._server.sockets[0].getsockname()[1]
        self.base_url = f"http://127.0.0.1:{port}"
        self.off_template = f"{self.base_url}/off/{{barcode}}.json"
        self.session = aiohttp.ClientSession(cookie_jar=aiohttp.CookieJar(unsafe=True))

    async def asyncTearDown(self) -> None:
        await self.session.close()
        await self.runner.cleanup()

    def _client(self, **kw: Any) -> ShufersalApiClient:
        return ShufersalApiClient(
            self.session,
            base_url=self.base_url,
            allow_private_url=True,
            openfoodfacts_url_template=self.off_template,
            **kw,
        )

    async def test_credentials_login_and_signed_in_probe(self) -> None:
        client = self._client(
            username=self.fake.valid_email, password=self.fake.valid_password
        )
        self.assertTrue(await client.async_login(force=True))
        self.assertTrue(await client.async_check_signed_in())

    async def test_invalid_credentials_raises_auth_error(self) -> None:
        client = self._client(username=self.fake.valid_email, password="wrong")
        with self.assertRaises(ShufersalAuthError):
            await client.async_login(force=True)

    async def test_cookie_header_auth(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        self.assertTrue(await client.async_login())

    async def test_search_strips_colon_and_find_by_sku(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        results = await client.async_search_products("חלב:תנובה", limit=5)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0].code, "P_66318")
        # Verify user colon was stripped before appending :relevance
        last_req = self.fake.request_log[-1]
        q_param = dict(last_req["ordered_params"])["q"]
        self.assertEqual(q_param, "חלב תנובה:relevance")

        prod = await client.async_find_by_sku("7290000066318")
        self.assertIsNotNone(prod)
        assert prod is not None
        self.assertEqual(prod.code, "P_66318")

    async def test_add_bulk_405_csrf_refresh_retry_once(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        self.fake.next_405_once = True
        lines = await client.async_add_bulk([("P_11110", 2)])
        added = next(l for l in lines if l.product_code == "P_11110")
        self.assertEqual(added.quantity, 2)

        # Confirm exact sequence: addGrid (405) -> getSelectedTimeslot -> addGrid (200)
        paths = [r["path"] for r in self.fake.request_log]
        self.assertEqual(
            paths,
            [
                "/online/he/cart/addGrid",
                "/online/he/timeSlot/preselection/getSelectedTimeslot",
                "/online/he/cart/addGrid",
            ],
        )

    async def test_cart_update_and_remove_query_order_and_fresh_entry_numbers(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        await client.async_add_bulk([("P_11110", 1)])
        # Now P_66318 is entry 0, P_11110 is entry 1.
        # Update P_11110 qty -> 3
        self.fake.request_log.clear()
        lines = await client.async_set_quantity("P_11110", 3)
        self.assertEqual(
            next(l for l in lines if l.product_code == "P_11110").quantity, 3
        )
        # First request must be fresh cart/load, second cart/update with exact ordered keys
        self.assertEqual(self.fake.request_log[0]["path"], "/online/he/cart/load")
        update_req = self.fake.request_log[1]
        self.assertEqual(
            [k for k, _ in update_req["ordered_params"]],
            [
                "entryNumber",
                "qty",
                "sellingMethod",
                "comment",
                "cartContext[openFrom]",
                "cartContext[recommendationType]",
            ],
        )

        # Remove entry 0 (P_66318); P_11110 shifts to entry 0!
        self.fake.request_log.clear()
        await client.async_set_quantity("P_66318", 0)
        remove_req = self.fake.request_log[1]
        self.assertEqual(
            [k for k, _ in remove_req["ordered_params"]],
            [
                "entryNumber",
                "qty",
                "sellingMethod",
                "cartContext[openFrom]",
                "cartContext[recommendationType]",
                "cartContext[action]",
            ],
        )
        self.assertEqual(dict(remove_req["ordered_params"])["cartContext[action]"], "remove")

        # Now removing P_11110 MUST fetch fresh entryNumber=0 (not stale 1)
        self.fake.request_log.clear()
        lines_after = await client.async_set_quantity("P_11110", 0)
        self.assertEqual(lines_after, [])
        self.assertEqual(
            dict(self.fake.request_log[1]["ordered_params"])["entryNumber"], "0"
        )

    async def test_waf_block_fail_closed_never_retries(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        for mode in ("403", "429", "waf_body", "captcha_redirect"):
            with self.subTest(block_mode=mode):
                self.fake.request_log.clear()
                self.fake.block_mode = mode
                with self.assertRaises(ShufersalBlockedError):
                    await client.async_get_cart_lines()
                # Strictly NO retries on block!
                self.assertEqual(len(self.fake.request_log), 1)
        self.fake.block_mode = None

    async def test_orders_skip_delivery_item_and_openfoodfacts_fallback(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        active, closed = await client.async_get_orders()
        self.assertEqual(len(active), 1)
        self.assertEqual(len(closed), 1)
        entries = await client.async_get_order_detail("ORD-100")
        self.assertEqual([e.product_code for e in entries], ["P_11110"])

        off_hit = await client.async_lookup_openfoodfacts("7290000099996")
        self.assertIsNotNone(off_hit)
        assert off_hit is not None
        self.assertEqual(off_hit["product_name"], "במבה אוסם")
        self.assertIsNone(await client.async_lookup_openfoodfacts("7290000000000"))

        wishlists = await client.async_get_wishlists()
        self.assertEqual(wishlists[0].list_id, "wl_1")
        wl_items = await client.async_get_wishlist_items("wl_1")
        self.assertEqual(wl_items[0].code, "P_66318")
        slots = await client.async_get_delivery_slots()
        self.assertEqual(len(slots), 1)
        selected = await client.async_get_selected_timeslot()
        self.assertIsNotNone(selected)

    async def test_csrf_cookie_scoped_paths_and_control_char_rejection(self) -> None:
        from yarl import URL

        for cookie_path in ("/", "/online", "/online/he"):
            with self.subTest(cookie_path=cookie_path):
                self.session.cookie_jar.clear()
                self.fake.xsrf_cookie_path = cookie_path
                self.fake.expected_csrf = f"csrf-{cookie_path.strip('/') or 'root'}"
                client = self._client(
                    cookie_header=f"accjwt={self.fake.valid_accjwt}"
                )
                await client._refresh_csrf_token()
                self.assertEqual(client._get_csrf_token(), self.fake.expected_csrf)

        # Control character in percent-encoded XSRF-TOKEN cookie must be rejected
        self.session.cookie_jar.clear()
        client = self._client(cookie_header=f"accjwt={self.fake.valid_accjwt}")
        self.session.cookie_jar.update_cookies(
            {"XSRF-TOKEN": "tok%0d%0aInjected"}, response_url=URL(client._endpoint("/"))
        )
        self.assertIsNone(client._get_csrf_token())

    async def test_http_401_mapped_to_auth_error(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        self.fake.force_401 = True
        try:
            with self.assertRaises(ShufersalAuthError):
                await client.async_get_cart_lines()
        finally:
            self.fake.force_401 = False

    async def test_remove_empty_200_verifies_cart_instead_of_clearing(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        self.fake.empty_remove_200 = True
        try:
            self.fake.request_log.clear()
            with self.assertRaises(ShufersalApiError):
                await client.async_set_quantity("P_66318", 0)
            # Must verify via cart/load after non-cart HTTP 200
            self.assertEqual(
                [r["path"] for r in self.fake.request_log],
                [
                    "/online/he/cart/load",
                    "/online/he/cart/update",
                    "/online/he/cart/load",
                    "/online/he/A",
                    "/online/he/cart/update",
                    "/online/he/cart/load",
                ],
            )
        finally:
            self.fake.empty_remove_200 = False

    async def test_redirect_origin_normalization_and_blocking(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        parsed = urlparse(self.base_url)
        # Same-origin uppercase scheme/host and explicit port should pass
        self.fake.redirect_probe_location = (
            f"HTTP://{parsed.hostname.upper()}:{parsed.port}/online/he/login-hop"
        )
        status, _url, _body = await client._request(
            "GET", client._endpoint("/redirect-probe")
        )
        self.assertEqual(status, 200)

        # Credentials in redirect URL must be blocked
        self.fake.redirect_probe_location = (
            f"http://user:pass@{parsed.hostname}:{parsed.port}/online/he/login-hop"
        )
        with self.assertRaises(ShufersalApiError):
            await client._request("GET", client._endpoint("/redirect-probe"))

        # Different host must be blocked
        self.fake.redirect_probe_location = "https://evil.example.com/online/he/"
        with self.assertRaises(ShufersalApiError):
            await client._request("GET", client._endpoint("/redirect-probe"))
        self.fake.redirect_probe_location = None

    async def test_openfoodfacts_does_not_follow_redirects(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        self.fake.off_redirect_location = "/online/he/login-hop"
        self.fake.request_log.clear()
        try:
            res = await client.async_lookup_openfoodfacts("7290000099996")
            self.assertIsNone(res)
            self.assertEqual(
                [r["path"] for r in self.fake.request_log],
                ["/off/7290000099996.json"],
            )
        finally:
            self.fake.off_redirect_location = None

    async def test_malformed_json_shapes_raise_api_error(self) -> None:
        client = self._client(
            cookie_header=f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}"
        )
        self.fake.raw_orders_body = json.dumps(["not-a-dict"])
        with self.assertRaises(ShufersalApiError):
            await client.async_get_orders()
        self.fake.raw_orders_body = None

        self.fake.raw_wishlists_body = json.dumps("not-a-list-or-dict")
        with self.assertRaises(ShufersalApiError):
            await client.async_get_wishlists()

        self.fake.raw_wishlists_body = json.dumps(
            [{"id": "wl_bad", "name": "Bad", "itemCount": "not-a-number"}]
        )
        with self.assertRaises(ShufersalApiError):
            await client.async_get_wishlists()
        self.fake.raw_wishlists_body = None

        self.fake.raw_slots_body = json.dumps(12345)
        with self.assertRaises(ShufersalApiError):
            await client.async_get_delivery_slots()
        self.fake.raw_slots_body = None


# ---------------------------------------------------------------------------
# 4. Coordinator, Direct-to-Cart Fallback, Sync, Store, Entities & Diagnostics
# ---------------------------------------------------------------------------


class TestCoordinatorAndEntities(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.fake = _FakeShufersalServer()
        self.runner = web.AppRunner(self.fake.build_app())
        await self.runner.setup()
        self.site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await self.site.start()
        port = self.site._server.sockets[0].getsockname()[1]
        self.base_url = f"http://127.0.0.1:{port}"
        self.session = aiohttp.ClientSession(cookie_jar=aiohttp.CookieJar(unsafe=True))
        self.hass = _FakeHass()
        self.entry = ConfigEntry(
            entry_id="test_entry",
            title="Shufersal Home",
            data={
                "auth_method": "cookies",
                CONF_COOKIE_HEADER: f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}",
            },
            options={
                CONF_SCAN_MODE: SCAN_MODE_DIRECT_TO_CART,
                CONF_SHOPPING_LIST_ENTITY: "todo.shopping_list",
                CONF_OPENFOODFACTS_FALLBACK: True,
            },
        )
        self.client = ShufersalApiClient(
            self.session,
            cookie_header=self.entry.data[CONF_COOKIE_HEADER],
            base_url=self.base_url,
            allow_private_url=True,
            openfoodfacts_url_template=f"{self.base_url}/off/{{barcode}}.json",
        )
        self.store = ShufersalCatalogStore(self.hass, self.entry.entry_id)
        await self.store.async_load()
        self.coordinator = ShufersalCoordinator(
            self.hass, self.entry, self.client, self.store, scan_interval=300
        )
        self.entry.runtime_data = self.coordinator
        await self.coordinator.async_config_entry_first_refresh()

    async def asyncTearDown(self) -> None:
        await self.session.close()
        await self.runner.cleanup()

    async def test_scan_direct_to_cart_and_increment(self) -> None:
        # P_66318 is already in cart with qty 1 -> scanning should increment to 2
        res = await self.coordinator.async_scan_barcode("7290000066318", quantity=1)
        self.assertEqual(res["status"], "added_to_cart")
        self.assertEqual(res["destination"], "shufersal_cart")
        self.assertEqual(res["product_code"], "P_66318")
        line = next(
            l for l in self.coordinator.data.cart_lines if l.product_code == "P_66318"
        )
        self.assertEqual(line.quantity, 2)
        # Bus event fired with required keys
        self.assertEqual(len(self.hass.bus.events), 1)
        ev_name, ev_data = self.hass.bus.events[-1]
        self.assertEqual(ev_name, EVENT_BARCODE_SCANNED)
        self.assertEqual(
            set(ev_data.keys()),
            {
                "barcode",
                "status",
                "product_name",
                "product_code",
                "price",
                "destination",
                "message",
                "message_he",
            },
        )

    async def test_scan_modes_both_and_shopping_list(self) -> None:
        res_both = await self.coordinator.async_scan_barcode(
            "7290000011110", quantity=2, target=SCAN_MODE_BOTH
        )
        self.assertEqual(res_both["status"], "added_to_both")
        self.assertEqual(res_both["destination"], "both")
        self.assertTrue(
            any(
                "ביצים" in it["summary"]
                for it in self.hass.services.todo_items["todo.shopping_list"]
            )
        )

        res_list = await self.coordinator.async_scan_barcode(
            "7290000066318", quantity=1, target=SCAN_MODE_SHOPPING_LIST
        )
        self.assertEqual(res_list["status"], "added_to_shopping_list")
        self.assertEqual(res_list["destination"], "shopping_list")

    async def test_scan_bulletproof_fallbacks(self) -> None:
        # 1. By weight -> fallback_by_weight
        res_w = await self.coordinator.async_scan_barcode("7290000022229")
        self.assertEqual(res_w["status"], "fallback_by_weight")
        self.assertEqual(res_w["destination"], "shopping_list")

        # 2. Out of stock -> fallback_out_of_stock
        res_oos = await self.coordinator.async_scan_barcode("7290000033338")
        self.assertEqual(res_oos["status"], "fallback_out_of_stock")
        self.assertEqual(res_oos["destination"], "shopping_list")

        # 3. Unknown barcode resolved via Open Food Facts -> fallback_unknown with OFF name
        res_off = await self.coordinator.async_scan_barcode("7290000099996")
        self.assertEqual(res_off["status"], "fallback_unknown")
        self.assertIn("במבה אוסם", res_off["product_name"])
        self.assertTrue(
            any(
                "במבה אוסם" in it["summary"]
                for it in self.hass.services.todo_items["todo.shopping_list"]
            )
        )

        # 4. Shufersal blocked/offline -> fallback_offline (never lost!)
        self.fake.block_mode = "403"
        res_offl = await self.coordinator.async_scan_barcode("7290000066318")
        self.fake.block_mode = None
        self.assertEqual(res_offl["status"], "fallback_offline")
        self.assertEqual(res_offl["destination"], "shopping_list")

    async def test_import_order_history_learn_and_sync_shopping_list(self) -> None:
        imp = await self.coordinator.async_import_order_history(max_orders=5)
        self.assertEqual(imp["orders_scanned"], 2)
        self.assertGreaterEqual(imp["products_learned"], 1)

        # Learn a custom barcode mapping
        await self.coordinator.async_learn_barcode(
            barcode="96385074",
            product_code="P_11110",
            product_name="ביצים L תבנית 12",
        )
        learned_scan = await self.coordinator.async_scan_barcode("96385074", quantity=1)
        self.assertEqual(learned_scan["status"], "added_to_cart")
        self.assertEqual(learned_scan["product_code"], "P_11110")

        # Remove P_11110 so sync can test adding it fresh, while P_66318 stays in cart
        await self.coordinator.async_remove_cart_item("P_11110")
        self.hass.services.todo_items["todo.shopping_list"] = [
            {"uid": "1", "summary": "ביצים L תבנית 12 x2", "status": "needs_action"},
            {"uid": "2", "summary": "חלב תנובה 3% 1 ליטר", "status": "needs_action"},
            {"uid": "3", "summary": "עגבניות שרי", "status": "needs_action"},
            {"uid": "4", "summary": "קוטג' תנובה 5%", "status": "needs_action"},
            {"uid": "5", "summary": "מוצר שלא קיים בכלל", "status": "needs_action"},
            {"uid": "6", "summary": "תנובה", "status": "needs_action"},
        ]
        sync = await self.coordinator.async_sync_shopping_list(mark_completed=True)
        self.assertEqual(len(sync["added"]), 1)
        self.assertEqual(sync["added"][0]["product_code"], "P_11110")
        self.assertEqual(len(sync["already_in_cart"]), 1)
        self.assertEqual(len(sync["by_weight"]), 1)
        self.assertEqual(len(sync["out_of_stock"]), 1)
        self.assertEqual(len(sync["not_found"]), 1)
        self.assertEqual(len(sync["ambiguous"]), 1)

    async def test_search_products_prioritizes_previously_ordered_and_preserves_order(
        self,
    ) -> None:
        # Populate 5 matching products in deterministic Shufersal relevance order
        self.fake.catalog = {
            "P_50001": {
                "code": "P_50001",
                "sku": "50001",
                "name": "יוגורט טבעי א",
                "brandName": "תנובה",
                "unitDescription": "200 גרם",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 5.0, "formattedValue": "₪5.00"},
                "images": [{"format": "product", "url": "/medias/p50001.jpg"}],
            },
            "P_50002": {
                "code": "P_50002",
                "sku": "50002",
                "name": "יוגורט ביו ב",
                "brandName": "תנובה",
                "unitDescription": "200 גרם",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 5.5, "formattedValue": "₪5.50"},
                "images": [
                    {"format": "thumbnail", "url": "https://res.cloudinary.com/shufersal/p50002.png"}
                ],
            },
            "P_50003": {
                "code": "P_50003",
                "sku": "50003",
                "name": "יוגורט יווני ג",
                "brandName": "שטראוס",
                "unitDescription": "200 גרם",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 6.0, "formattedValue": "₪6.00"},
            },
            "P_11110": {
                "code": "P_11110",
                "sku": "11110",
                "name": "יוגורט עיזים ד",
                "brandName": "גד",
                "unitDescription": "200 גרם",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 7.0, "formattedValue": "₪7.00"},
                "images": [{"format": "product", "url": "/medias/p11110.jpg"}],
            },
            "P_66318": {
                "code": "P_66318",
                "sku": "66318",
                "name": "יוגורט פרו ה",
                "brandName": "תנובה",
                "unitDescription": "200 גרם",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 7.5, "formattedValue": "₪7.50"},
            },
        }

        # Learn P_11110 from order history and P_50002 from manual catalog
        await self.coordinator.async_import_order_history(max_orders=5)
        await self.store.async_learn_barcode(
            "96385074",
            product_code="P_50002",
            product_name="יוגורט ביו ב",
            source="manual",
        )
        # Remap P_66318's barcode to a DIFFERENT product; P_66318 must NOT be falsely marked
        await self.store.async_learn_barcode(
            "7290000066318",
            product_code="P_99999",
            product_name="מוצר אחר",
            source="manual",
        )

        # Full search: previously_ordered (P_50002, P_11110) first in original order,
        # then unseen (P_50001, P_50003, P_66318) in original order
        res = await self.coordinator.async_search_products("יוגורט", limit=5)
        codes = [r["code"] for r in res["results"]]
        self.assertEqual(codes, ["P_50002", "P_11110", "P_50001", "P_50003", "P_66318"])
        self.assertEqual(
            [r["previously_ordered"] for r in res["results"]],
            [True, True, False, False, False],
        )
        self.assertEqual(
            res["results"][0]["image_url"],
            "https://res.cloudinary.com/shufersal/p50002.png",
        )
        self.assertEqual(
            res["results"][1]["image_url"],
            "https://www.shufersal.co.il/medias/p11110.jpg",
        )
        self.assertEqual(
            res["results"][2]["image_url"],
            "https://www.shufersal.co.il/medias/p50001.jpg",
        )

        # Smaller limit=2 fetches wider candidate pool, promotes P_50002 & P_11110, slices to 2
        res_small = await self.coordinator.async_search_products("יוגורט", limit=2)
        self.assertEqual(
            [r["code"] for r in res_small["results"]],
            ["P_50002", "P_11110"],
        )
        self.assertTrue(all(r["previously_ordered"] for r in res_small["results"]))

    async def test_entities_and_diagnostics_redaction(self) -> None:
        # Exact translation keys required by frontend strategy contract
        self.assertEqual(
            [d.translation_key for d in SENSORS],
            [
                "cart_total",
                "cart_savings",
                "cart_items",
                "active_order",
                "selected_delivery_slot",
                "last_scanned_product",
                "learned_products",
            ],
        )
        self.assertEqual(
            [d.translation_key for d in BINARY_SENSORS],
            ["session_active", "has_active_order"],
        )
        self.assertEqual(
            [d.translation_key for d in BUTTONS],
            ["sync_shopping_list", "refresh_cart", "import_order_history"],
        )

        # Exercise sensors, binary sensors, buttons, and todo entity
        sensor_map = {
            d.key: ShufersalSensorEntity(self.coordinator, self.entry, d)
            for d in SENSORS
        }
        self.assertEqual(sensor_map["cart_total"].native_value, 7.20)
        self.assertEqual(sensor_map["cart_savings"].native_value, 12.50)
        self.assertEqual(sensor_map["cart_items"].native_value, 1)
        self.assertEqual(sensor_map["active_order"].native_value, "בהכנה")
        self.assertEqual(
            sensor_map["selected_delivery_slot"].native_value,
            "2026-12-27 18:00-20:00",
        )

        bs_map = {
            d.key: ShufersalBinarySensorEntity(self.coordinator, self.entry, d)
            for d in BINARY_SENSORS
        }
        self.assertTrue(bs_map["session_active"].is_on)
        self.assertTrue(bs_map["has_active_order"].is_on)

        todo_ent = ShufersalCartTodoEntity(self.coordinator, self.entry)
        self.assertEqual(todo_ent._attr_translation_key, "shufersal_cart")
        self.assertEqual(len(todo_ent.todo_items), 1)
        await todo_ent.async_create_todo_item(TodoItem(summary="7290000011110 x2"))
        self.assertEqual(len(todo_ent.todo_items), 2)
        await todo_ent.async_update_todo_item(
            TodoItem(uid="P_11110", status=TodoItemStatus.COMPLETED)
        )
        self.assertEqual(len(todo_ent.todo_items), 1)

        refresh_btn = ShufersalButtonEntity(self.coordinator, self.entry, BUTTONS[1])
        await refresh_btn.async_press()

        diag = await async_get_config_entry_diagnostics(self.hass, self.entry)
        self.assertEqual(diag["entry"][CONF_COOKIE_HEADER], "**REDACTED**")
        self.assertEqual(diag["state"]["cart_item_count"], 1)

    async def test_domain_services_registration_and_execution(self) -> None:
        from custom_components.shufersal import async_setup
        from homeassistant.core import ServiceCall, SupportsResponse

        registered: dict[tuple[str, str], dict[str, Any]] = {}

        def _has_service(domain: str, name: str) -> bool:
            return (domain, name) in registered

        def _async_register(
            domain: str,
            name: str,
            handler: Any,
            schema: Any = None,
            supports_response: Any = SupportsResponse.NONE,
        ) -> None:
            registered[(domain, name)] = {
                "handler": handler,
                "schema": schema,
                "supports_response": supports_response,
            }

        self.hass.services.has_service = _has_service  # type: ignore[attr-defined]
        self.hass.services.async_register = _async_register  # type: ignore[attr-defined]
        self.hass.config_entries = types.SimpleNamespace(  # type: ignore[attr-defined]
            async_loaded_entries=lambda domain: [self.entry]
        )

        self.assertTrue(await async_setup(self.hass, {}))
        expected_services = {
            ("shufersal", "scan_barcode"): SupportsResponse.OPTIONAL,
            ("shufersal", "search_products"): SupportsResponse.ONLY,
            ("shufersal", "add_to_cart"): SupportsResponse.OPTIONAL,
            ("shufersal", "remove_from_cart"): SupportsResponse.OPTIONAL,
            ("shufersal", "sync_shopping_list"): SupportsResponse.OPTIONAL,
            ("shufersal", "learn_barcode"): SupportsResponse.OPTIONAL,
            ("shufersal", "import_order_history"): SupportsResponse.OPTIONAL,
        }
        for key, expected_resp in expected_services.items():
            self.assertIn(key, registered)
            self.assertEqual(registered[key]["supports_response"], expected_resp)

        # Register two fake HA users to test actor_name resolution from call.context.user_id
        self.hass.auth.users["user_alice"] = types.SimpleNamespace(name="Alice")
        self.hass.auth.users["user_bob"] = types.SimpleNamespace(name="Bob")

        # Call search_products service (with explicit entry_id)
        search_out = await registered[("shufersal", "search_products")]["handler"](
            ServiceCall(
                {"query": "חלב", "limit": 20, "entry_id": self.entry.entry_id},
                return_response=True,
            )
        )
        self.assertEqual(search_out["query"], "חלב")
        self.assertEqual(search_out["results"][0]["code"], "P_66318")

        # Call scan_barcode service as Alice
        scan_out = await registered[("shufersal", "scan_barcode")]["handler"](
            ServiceCall(
                {"barcode": "7290000011110", "quantity": 1},
                return_response=True,
                context=types.SimpleNamespace(user_id="user_alice"),
            )
        )
        self.assertEqual(scan_out["status"], "added_to_cart")
        self.assertEqual(
            self.store.get_cart_attribution("P_11110"),
            {"added_by": "Alice", "updated_by": []},
        )

        # Call add_to_cart service with increment=False as Bob -> preserves added_by, appends Bob to updated_by
        add_out = await registered[("shufersal", "add_to_cart")]["handler"](
            ServiceCall(
                {"product_code": "P_11110", "quantity": 2, "increment": False},
                return_response=True,
                context=types.SimpleNamespace(user_id="user_bob"),
            )
        )
        self.assertTrue(add_out["ok"])
        self.assertEqual(add_out["quantity"], 2)
        self.assertEqual(
            self.store.get_cart_attribution("P_11110"),
            {"added_by": "Alice", "updated_by": ["Bob"]},
        )

        # Call remove_from_cart service to remove P_11110
        rm_out = await registered[("shufersal", "remove_from_cart")]["handler"](
            ServiceCall(
                {"product_codes": ["P_11110"]},
                return_response=True,
                context=types.SimpleNamespace(user_id="user_bob"),
            )
        )
        self.assertEqual(rm_out, {"removed": ["P_11110"], "failed": []})
        self.assertIsNone(self.store.get_cart_attribution("P_11110"))

        # Call learn_barcode service (both with and without return_response)
        learn_none = await registered[("shufersal", "learn_barcode")]["handler"](
            ServiceCall({"barcode": "96385074", "product_code": "P_66318"})
        )
        self.assertIsNone(learn_none)
        learn_out = await registered[("shufersal", "learn_barcode")]["handler"](
            ServiceCall(
                {"barcode": "96385074", "product_code": "P_66318"},
                return_response=True,
            )
        )
        self.assertEqual(learn_out["product_code"], "P_66318")
        self.assertEqual(learn_out["price"], 7.20)
        self.assertEqual(learn_out["selling_method"], "BY_UNIT")
        self.assertEqual(self.store.lookup_barcode("96385074")["product_code"], "P_66318")

        # Call import_order_history service
        imp_out = await registered[("shufersal", "import_order_history")]["handler"](
            ServiceCall({"max_orders": 5}, return_response=True)
        )
        self.assertEqual(imp_out["orders_scanned"], 2)

        # Interactive service auth error marks session inactive & starts reauth
        self.fake.force_401 = True
        try:
            for svc_name, payload in (
                ("search_products", {"query": "חלב"}),
                ("add_to_cart", {"product_code": "P_66318", "quantity": 1}),
                ("remove_from_cart", {"product_codes": ["P_66318"]}),
                ("sync_shopping_list", {}),
                ("import_order_history", {"max_orders": 2}),
            ):
                with self.subTest(service=svc_name):
                    self.coordinator.data.session_active = True
                    self.entry.reauth_calls.clear()
                    if svc_name == "sync_shopping_list":
                        self.hass.services.todo_items["todo.shopping_list"] = [
                            {"uid": "u1", "summary": "חלב", "status": "needs_action"}
                        ]
                    with self.assertRaises(HomeAssistantError):
                        await registered[("shufersal", svc_name)]["handler"](
                            ServiceCall(payload, return_response=True)
                        )
                    self.assertFalse(self.coordinator.data.session_active)
                    self.assertGreaterEqual(len(self.entry.reauth_calls), 1)
        finally:
            self.fake.force_401 = False

    async def test_setup_entry_detaches_clientsession_on_unload(self) -> None:
        import custom_components.shufersal as init_mod

        created: list[dict[str, Any]] = []
        orig_create = init_mod.async_create_clientsession
        orig_normalize = init_mod.normalize_base_url
        orig_client_cls = init_mod.ShufersalApiClient

        def _fake_create(hass: Any, **kw: Any) -> aiohttp.ClientSession:
            connector = aiohttp.TCPConnector()
            sess = aiohttp.ClientSession(
                connector=connector,
                connector_owner=False,
                cookie_jar=aiohttp.CookieJar(unsafe=True),
            )
            record: dict[str, Any] = {
                "kwargs": kw,
                "session": sess,
                "connector": connector,
                "detached": False,
            }
            orig_detach = sess.detach

            def _tracked_detach() -> None:
                record["detached"] = True
                orig_detach()

            sess.detach = _tracked_detach  # type: ignore[method-assign]
            created.append(record)
            return sess

        def _fake_client(*args: Any, **kw: Any) -> ShufersalApiClient:
            kw["allow_private_url"] = True
            return orig_client_cls(*args, **kw)

        init_mod.async_create_clientsession = _fake_create  # type: ignore[assignment]
        init_mod.normalize_base_url = lambda u: normalize_base_url(u, allow_private=True)  # type: ignore[assignment]
        init_mod.ShufersalApiClient = _fake_client  # type: ignore[assignment]
        forwarded: list[Any] = []
        self.hass.config_entries = types.SimpleNamespace(  # type: ignore[attr-defined]
            async_forward_entry_setups=lambda entry, platforms: asyncio.sleep(
                0, result=forwarded.append(platforms)
            )
        )
        entry = ConfigEntry(
            entry_id="reload_entry",
            title="Reload Test",
            data={
                "auth_method": "cookies",
                CONF_COOKIE_HEADER: f"accjwt={self.fake.valid_accjwt}; XSRF-TOKEN={self.fake.expected_csrf}",
                "base_url": self.base_url,
            },
        )
        try:
            ok = await init_mod.async_setup_entry(self.hass, entry)
            self.assertTrue(ok)
            self.assertEqual(len(created), 1)
            self.assertIs(created[0]["kwargs"].get("auto_cleanup"), False)
            self.assertEqual(len(entry._unload_cbs), 2)
            # Run unload callbacks (client.async_close then session.detach)
            for cb in entry._unload_cbs:
                res = cb()
                if asyncio.iscoroutine(res):
                    await res
            self.assertTrue(created[0]["detached"])
        finally:
            init_mod.async_create_clientsession = orig_create
            init_mod.normalize_base_url = orig_normalize
            init_mod.ShufersalApiClient = orig_client_cls
            for item in created:
                if not item["session"].closed:
                    await item["session"].close()
                if not item["connector"].closed:
                    await item["connector"].close()

    async def test_coordinator_guards_manual_overrides_and_failed_fallback(self) -> None:
        # 1. BY_UNIT & in_stock guards for direct product_code and cached/manual entries
        with self.assertRaises(HomeAssistantError):
            await self.coordinator.async_add_to_cart(product_code="P_22229")
        with self.assertRaises(HomeAssistantError):
            await self.coordinator.async_add_to_cart(product_code="P_44447")
        with self.assertRaises(HomeAssistantError):
            await self.coordinator.async_add_to_cart(product_code="P_33338")

        # 2. learn_barcode populates real selling_method and price from live lookup
        learned_w = await self.coordinator.async_learn_barcode(
            barcode="96385074",
            product_code="P_22229",
            product_name="עגבניות שרי שלי",
        )
        self.assertEqual(learned_w["selling_method"], "BY_WEIGHT")
        self.assertEqual(learned_w["price"], 19.90)
        # Cached manual BY_WEIGHT entry must be blocked by async_add_to_cart
        with self.assertRaises(HomeAssistantError):
            await self.coordinator.async_add_to_cart(barcode="96385074")

        # learn_barcode falls back safely when offline
        self.fake.block_mode = "403"
        learned_offline = await self.coordinator.async_learn_barcode(
            barcode="7290000055551",
            product_code="P_99999",
            product_name="מוצר אופליין",
        )
        self.fake.block_mode = None
        self.assertEqual(learned_offline["product_code"], "P_99999")
        self.assertEqual(learned_offline["selling_method"], "BY_UNIT")

        # 3. Manual barcode & name override respected FIRST in async_sync_shopping_list
        # Override barcode 7290000066318 (normally P_66318) -> P_11110!
        await self.coordinator.async_learn_barcode(
            barcode="7290000066318",
            product_code="P_11110",
            product_name="ביצים מיוחדות",
        )
        self.hass.services.todo_items["todo.shopping_list"] = [
            {
                "uid": "m1",
                "summary": "ברקוד 7290000066318 ×2 (אופליין)",
                "status": "needs_action",
            },
        ]
        sync_res = await self.coordinator.async_sync_shopping_list(mark_completed=True)
        self.assertEqual(len(sync_res["added"]), 1)
        self.assertEqual(sync_res["added"][0]["product_code"], "P_11110")
        self.assertEqual(sync_res["added"][0]["quantity"], 2)

        # 4. Auth failure during scan_barcode find_by_sku marks session inactive & starts reauth
        self.coordinator.data.session_active = True
        self.entry.reauth_calls.clear()
        self.fake.force_401 = True
        try:
            scan_401 = await self.coordinator.async_scan_barcode("7290000011110")
        finally:
            self.fake.force_401 = False
        self.assertEqual(scan_401["status"], "fallback_offline")
        self.assertFalse(self.coordinator.data.session_active)
        self.assertGreaterEqual(len(self.entry.reauth_calls), 1)

        # 5. Failed fallback sets destination="none" and status="failed_fallback"
        self.coordinator.register_cart_todo_entity_id("todo.shopping_list")
        res_fail = await self.coordinator.async_scan_barcode(
            "7290000022229", target=SCAN_MODE_DIRECT_TO_CART
        )
        self.assertEqual(res_fail["status"], "failed_fallback")
        self.assertEqual(res_fail["destination"], "none")
        res_fail_list = await self.coordinator.async_scan_barcode(
            "7290000011110", target=SCAN_MODE_SHOPPING_LIST
        )
        self.assertEqual(res_fail_list["status"], "failed_fallback")
        self.assertEqual(res_fail_list["destination"], "none")
        self.coordinator.register_cart_todo_entity_id("todo.shufersal_cart")

    async def test_entity_regressions_binary_sensor_sensor_todo_button_diagnostics(
        self,
    ) -> None:
        # 1. SessionActiveBinarySensor stays available=True ('off') after ConfigEntryAuthFailed
        session_desc = next(d for d in BINARY_SENSORS if d.key == "session_active")
        session_bs = ShufersalSessionActiveBinarySensor(
            self.coordinator, self.entry, session_desc
        )
        self.coordinator.last_update_success = False
        self.coordinator.mark_session_inactive()
        self.assertTrue(session_bs.available)
        self.assertFalse(session_bs.is_on)
        self.coordinator.last_update_success = True
        self.coordinator.data.session_active = True

        # 2. Sensor string truncation to 255 chars and cart_items lines capped at 50
        last_scan_desc = next(
            d for d in SENSORS if d.key == "last_scanned_product"
        )
        last_scan_sensor = ShufersalSensorEntity(
            self.coordinator, self.entry, last_scan_desc
        )
        self.coordinator.data.last_scanned = {"product_name": "א" * 300}
        self.assertEqual(len(last_scan_sensor.native_value), 255)

        cart_items_desc = next(d for d in SENSORS if d.key == "cart_items")
        cart_items_sensor = ShufersalSensorEntity(
            self.coordinator, self.entry, cart_items_desc
        )
        self.coordinator.data.cart_lines = [
            CartLine(
                entry_number=i,
                product_code=f"P_{10000 + i}",
                barcode=None,
                name=f"Item {i}",
                quantity=1,
                raw_quantity=1.0,
                selling_method="BY_UNIT",
                line_total=5.0,
            )
            for i in range(60)
        ]
        attrs = cart_items_sensor.extra_state_attributes
        assert attrs is not None
        self.assertEqual(attrs["line_count"], 60)
        self.assertEqual(len(attrs["lines"]), 50)
        self.assertTrue(attrs["truncated"])

        # 3. Todo entity: no SET_DESCRIPTION_ON_ITEM, rejects BY_WEIGHT/BY_PACKAGE, reauth on 401
        todo_ent = ShufersalCartTodoEntity(self.coordinator, self.entry)
        self.assertFalse(
            todo_ent._attr_supported_features
            & TodoListEntityFeature.SET_DESCRIPTION_ON_ITEM
        )
        with self.assertRaises(HomeAssistantError):
            await todo_ent.async_create_todo_item(TodoItem(summary="עגבניות שרי"))
        with self.assertRaises(HomeAssistantError):
            await todo_ent.async_create_todo_item(TodoItem(summary="אבטיח שלם"))

        self.fake.force_401 = True
        try:
            self.coordinator.data.session_active = True
            self.entry.reauth_calls.clear()
            with self.assertRaises(HomeAssistantError):
                await todo_ent.async_create_todo_item(TodoItem(summary="חלב"))
            self.assertFalse(self.coordinator.data.session_active)
            self.assertGreaterEqual(len(self.entry.reauth_calls), 1)

            # 4. Button entity triggers mark_session_inactive + reauth on ShufersalAuthError
            self.coordinator.data.session_active = True
            self.entry.reauth_calls.clear()
            import_btn = ShufersalButtonEntity(self.coordinator, self.entry, BUTTONS[2])
            with self.assertRaises(HomeAssistantError):
                await import_btn.async_press()
            self.assertFalse(self.coordinator.data.session_active)
            self.assertGreaterEqual(len(self.entry.reauth_calls), 1)
        finally:
            self.fake.force_401 = False

        # 5. Diagnostics redacts JSESSIONID and XSRF-TOKEN
        self.entry.data["JSESSIONID"] = "secret-jsess"
        self.entry.data["XSRF-TOKEN"] = "secret-xsrf"
        diag = await async_get_config_entry_diagnostics(self.hass, self.entry)
        self.assertEqual(diag["entry"]["JSESSIONID"], "**REDACTED**")
        self.assertEqual(diag["entry"]["XSRF-TOKEN"], "**REDACTED**")

    async def test_config_flow_and_options_flow_import_and_menu(self) -> None:
        from custom_components.shufersal.config_flow import (
            ShufersalConfigFlow,
            ShufersalOptionsFlow,
        )

        flow = ShufersalConfigFlow()
        flow.async_show_menu = lambda **kw: {"type": "menu", **kw}  # type: ignore[attr-defined]
        user_menu = await flow.async_step_user()
        self.assertEqual(user_menu["menu_options"], ["credentials", "cookies"])
        reauth_menu = await flow.async_step_reauth({})
        self.assertEqual(reauth_menu["step_id"], "reauth_confirm")
        reconf_menu = await flow.async_step_reconfigure()
        self.assertEqual(reconf_menu["step_id"], "reconfigure")

        opt_flow = ShufersalOptionsFlow()
        opt_flow.hass = self.hass  # type: ignore[attr-defined]
        opt_flow.config_entry = self.entry
        opt_flow.async_create_entry = lambda **kw: {"type": "create_entry", **kw}  # type: ignore[attr-defined]
        opt_flow.async_show_form = lambda **kw: {"type": "form", **kw}  # type: ignore[attr-defined]
        saved = await opt_flow.async_step_init(
            {
                CONF_SCAN_MODE: SCAN_MODE_BOTH,
                CONF_SHOPPING_LIST_ENTITY: "todo.kitchen",
                "scan_interval": 120,
                CONF_OPENFOODFACTS_FALLBACK: False,
            }
        )
        self.assertEqual(saved["data"][CONF_SCAN_MODE], SCAN_MODE_BOTH)
        self.assertEqual(saved["data"]["scan_interval"], 120)

        # Reject Shufersal todo entity via entity registry platform check
        self.hass._entity_registry = types.SimpleNamespace(  # type: ignore[attr-defined]
            async_get=lambda eid: (
                types.SimpleNamespace(platform="shufersal")
                if eid == "todo.shufersal_cart"
                else None
            )
        )
        bad_opt = await opt_flow.async_step_init(
            {
                CONF_SCAN_MODE: SCAN_MODE_DIRECT_TO_CART,
                CONF_SHOPPING_LIST_ENTITY: "todo.shufersal_cart",
                "scan_interval": 300,
                CONF_OPENFOODFACTS_FALLBACK: True,
            }
        )
        self.assertEqual(bad_opt["type"], "form")
        self.assertEqual(
            bad_opt["errors"][CONF_SHOPPING_LIST_ENTITY], "invalid_shopping_list"
        )

    async def test_cart_attribution_lifecycle_and_persistence(self) -> None:
        # 1. Store-level unit checks: whitespace cleanup, empty ignored, added_by preserved, no duplicate updated_by
        self.assertFalse(self.store.record_cart_actor("P_11110", "   ", is_new_line=True))
        self.assertIsNone(self.store.get_cart_attribution("P_11110"))

        self.assertTrue(self.store.record_cart_actor("P_11110", "  Alice  ", is_new_line=True))
        self.assertEqual(
            self.store.get_cart_attribution("P_11110"),
            {"added_by": "Alice", "updated_by": []},
        )
        # Same actor updating does not add to updated_by
        self.assertFalse(self.store.record_cart_actor("P_11110", "Alice", is_new_line=False))
        # Second actor added to updated_by; original added_by NEVER overwritten
        self.assertTrue(self.store.record_cart_actor("P_11110", "Bob", is_new_line=False))
        self.assertFalse(self.store.record_cart_actor("P_11110", "Bob", is_new_line=False))
        # Even if is_new_line=True while entry already has added_by, added_by is preserved
        self.assertTrue(self.store.record_cart_actor("P_11110", "Charlie", is_new_line=True))
        self.assertEqual(
            self.store.get_cart_attribution("P_11110"),
            {"added_by": "Alice", "updated_by": ["Bob", "Charlie"]},
        )

        # Persists cleanly through async_save / async_load
        await self.store.async_save()
        reloaded = ShufersalCatalogStore(self.hass, self.entry.entry_id)
        reloaded._store._data = self.store._store._data
        await reloaded.async_load()
        self.assertEqual(
            reloaded.get_cart_attribution("P_11110"),
            {"added_by": "Alice", "updated_by": ["Bob", "Charlie"]},
        )

        # Pruned when code is no longer in live cart
        self.assertTrue(self.store.prune_cart_attribution({"P_66318"}))
        self.assertIsNone(self.store.get_cart_attribution("P_11110"))
        self.assertFalse(self.store.prune_cart_attribution({"P_66318"}))

    async def test_add_to_cart_increment_false_and_remove_from_cart_multiple(self) -> None:
        # Add P_11110 as Alice (new line)
        res1 = await self.coordinator.async_add_to_cart(
            product_code="P_11110", quantity=1, increment=True, actor_name="Alice"
        )
        self.assertEqual(res1["quantity"], 1)
        self.assertEqual(
            self.store.get_cart_attribution("P_11110"),
            {"added_by": "Alice", "updated_by": []},
        )

        # Bob updates exact quantity via increment=False -> sets qty=4 via async_set_quantity and records updated_by
        self.fake.request_log.clear()
        res2 = await self.coordinator.async_add_to_cart(
            product_code="P_11110", quantity=4, increment=False, actor_name="Bob"
        )
        self.assertEqual(res2["quantity"], 4)
        self.assertTrue(
            any(r["path"] == "/online/he/cart/update" for r in self.fake.request_log)
        )
        self.assertEqual(
            self.store.get_cart_attribution("P_11110"),
            {"added_by": "Alice", "updated_by": ["Bob"]},
        )

        # Bob updates again -> no duplicate in updated_by
        res3 = await self.coordinator.async_add_to_cart(
            product_code="P_11110", quantity=3, increment=False, actor_name="Bob"
        )
        self.assertEqual(res3["quantity"], 3)
        self.assertEqual(
            self.store.get_cart_attribution("P_11110"),
            {"added_by": "Alice", "updated_by": ["Bob"]},
        )

        # Also attribute P_66318 (already in cart) when Alice updates it
        await self.coordinator.async_add_to_cart(
            product_code="P_66318", quantity=2, increment=False, actor_name="Alice"
        )
        self.assertEqual(
            self.store.get_cart_attribution("P_66318"),
            {"added_by": "Alice", "updated_by": []},
        )

        # Remove BOTH P_66318 and P_11110 sequentially via async_remove_from_cart
        # (P_66318 is entry 0, removing it shifts P_11110 to entry 0 -> fresh entryNumber fetch!)
        self.fake.request_log.clear()
        rm = await self.coordinator.async_remove_from_cart(
            ["P_66318", "P_11110"], actor_name="Bob"
        )
        self.assertEqual(rm, {"removed": ["P_66318", "P_11110"], "failed": []})
        self.assertEqual(self.coordinator.data.cart_lines, [])
        self.assertIsNone(self.store.get_cart_attribution("P_66318"))
        self.assertIsNone(self.store.get_cart_attribution("P_11110"))
        # Both update calls used entryNumber=0 because fresh cart/load ran before each removal
        update_reqs = [
            r for r in self.fake.request_log if r["path"] == "/online/he/cart/update"
        ]
        self.assertEqual(len(update_reqs), 2)
        self.assertEqual(
            [dict(r["ordered_params"])["entryNumber"] for r in update_reqs],
            ["0", "0"],
        )

    async def test_cart_items_sensor_attributes_urls_images_and_attribution(self) -> None:
        # Give P_66318 a live image in cart HTML and P_11110 only a cached store image
        self.fake.cart[0]["image_url"] = "/medias/cart_milk.jpg"
        self.fake.catalog["P_11110"]["images"] = [
            {"format": "product", "url": "https://res.cloudinary.com/shufersal/eggs.jpg"}
        ]
        # Learn P_11110 via scan so store caches its image_url
        await self.coordinator.async_scan_barcode(
            "7290000011110", quantity=1, actor_name="Alice"
        )
        await self.coordinator.async_add_to_cart(
            product_code="P_11110", quantity=3, increment=False, actor_name="Bob"
        )
        # Ensure store.lookup_product_code persists image_url
        cached_eggs = self.store.lookup_product_code("P_11110")
        self.assertIsNotNone(cached_eggs)
        assert cached_eggs is not None
        self.assertEqual(
            cached_eggs.get("image_url"),
            "https://res.cloudinary.com/shufersal/eggs.jpg",
        )

        cart_items_desc = next(d for d in SENSORS if d.key == "cart_items")
        cart_items_sensor = ShufersalSensorEntity(
            self.coordinator, self.entry, cart_items_desc
        )
        attrs = cart_items_sensor.extra_state_attributes
        assert attrs is not None
        by_code = {line["code"]: line for line in attrs["lines"]}

        milk = by_code["P_66318"]
        self.assertEqual(milk["name"], "חלב תנובה 3% 1 ליטר")
        self.assertEqual(milk["quantity"], 1)
        self.assertEqual(milk["selling_method"], "BY_UNIT")
        self.assertEqual(milk["line_total"], 7.20)
        self.assertEqual(
            milk["product_url"], "https://www.shufersal.co.il/online/he/p/P_66318"
        )
        self.assertEqual(
            milk["image_url"], "https://www.shufersal.co.il/medias/cart_milk.jpg"
        )
        self.assertIsNone(milk["added_by"])
        self.assertEqual(milk["updated_by"], [])

        eggs = by_code["P_11110"]
        self.assertEqual(eggs["quantity"], 3)
        self.assertEqual(eggs["selling_method"], "BY_UNIT")
        self.assertAlmostEqual(eggs["line_total"], 43.50, places=2)
        self.assertEqual(
            eggs["product_url"], "https://www.shufersal.co.il/online/he/p/P_11110"
        )
        self.assertEqual(
            eggs["image_url"], "https://res.cloudinary.com/shufersal/eggs.jpg"
        )
        self.assertEqual(eggs["added_by"], "Alice")
        self.assertEqual(eggs["updated_by"], ["Bob"])

    async def test_search_products_limit_20_to_30_and_candidate_pool_40(self) -> None:
        # Build 38 matching products where item #35 was previously ordered
        self.fake.catalog = {
            f"P_{70000 + i}": {
                "code": f"P_{70000 + i}",
                "sku": str(70000 + i),
                "name": f"גבינה מוצר {i}",
                "brandName": "תנובה",
                "unitDescription": "250 גרם",
                "sellingMethod": {"code": "BY_UNIT"},
                "stock": {"stockLevelStatus": {"code": "inStock"}},
                "price": {"value": 10.0 + i * 0.1, "formattedValue": f"₪{10.0 + i * 0.1:.2f}"},
                "images": [{"format": "product", "url": f"/medias/p{70000 + i}.jpg"}],
            }
            for i in range(38)
        }
        await self.store.async_learn_product(
            "P_70035", "גבינה מוצר 35", source="order_history"
        )

        # Default limit=20 fetches 40 candidates -> P_70035 (at rank 35) surfaces first!
        self.fake.request_log.clear()
        res20 = await self.coordinator.async_search_products("גבינה", limit=20)
        self.assertEqual(len(res20["results"]), 20)
        self.assertEqual(res20["results"][0]["code"], "P_70035")
        self.assertTrue(res20["results"][0]["previously_ordered"])
        self.assertFalse(res20["results"][1]["previously_ordered"])
        # Verify candidate fetch limit was 40
        search_req = next(
            r for r in self.fake.request_log if r["path"] == "/online/he/search/results"
        )
        self.assertEqual(dict(search_req["ordered_params"])["limit"], "40")

        # Limit=30 returns 30 products, still promoting P_70035 first (and search did NOT pollute previously_ordered)
        res30 = await self.coordinator.async_search_products("גבינה", limit=30)
        self.assertEqual(len(res30["results"]), 30)
        self.assertEqual(res30["results"][0]["code"], "P_70035")
        self.assertTrue(res30["results"][0]["previously_ordered"])
        self.assertTrue(all(not r["previously_ordered"] for r in res30["results"][1:]))
        # Cached image from search is available for cart enrichment without marking as learned
        self.assertEqual(
            self.store.get_product_image("P_70000"),
            "https://www.shufersal.co.il/medias/p70000.jpg",
        )
        self.assertFalse(self.store.is_known_product("P_70000"))


# ---------------------------------------------------------------------------
# 5. Static Validation of Manifest, Translations, Services & Blueprints
# ---------------------------------------------------------------------------


class TestMetadataAndBlueprints(unittest.TestCase):
    def test_manifest_and_hacs_json(self) -> None:
        manifest = json.loads((INTEGRATION_DIR / "manifest.json").read_text("utf-8"))
        self.assertEqual(manifest["domain"], "shufersal")
        self.assertEqual(manifest["version"], "1.2.1")
        self.assertEqual(VERSION, "1.2.1")
        self.assertEqual(manifest["requirements"], [])
        self.assertTrue(manifest["config_flow"])
        # Hassfest key ordering: domain, name, then alphabetical
        keys = list(manifest.keys())
        self.assertEqual(keys[:2], ["domain", "name"])
        self.assertEqual(keys[2:], sorted(keys[2:]))

        hacs = json.loads((REPO_ROOT / "hacs.json").read_text("utf-8"))
        self.assertEqual(hacs["name"], "Shufersal Online")
        self.assertEqual(hacs["homeassistant"], "2025.8.0")

    def test_translations_parity(self) -> None:
        strings = json.loads((INTEGRATION_DIR / "strings.json").read_text("utf-8"))
        en = json.loads(
            (INTEGRATION_DIR / "translations" / "en.json").read_text("utf-8")
        )
        he = json.loads(
            (INTEGRATION_DIR / "translations" / "he.json").read_text("utf-8")
        )

        def _leaf_paths(obj: Any, prefix: str = "") -> set[str]:
            if isinstance(obj, dict):
                out: set[str] = set()
                for k, v in obj.items():
                    out |= _leaf_paths(v, f"{prefix}.{k}" if prefix else k)
                return out
            return {prefix}

        self.assertEqual(_leaf_paths(strings), _leaf_paths(en))
        self.assertEqual(_leaf_paths(strings), _leaf_paths(he))

    def test_services_yaml_and_blueprints_valid(self) -> None:
        services = yaml.safe_load(
            (INTEGRATION_DIR / "services.yaml").read_text("utf-8")
        )
        self.assertEqual(
            set(services.keys()),
            {
                "scan_barcode",
                "search_products",
                "add_to_cart",
                "remove_from_cart",
                "sync_shopping_list",
                "learn_barcode",
                "import_order_history",
            },
        )
        limit_field = services["search_products"]["fields"]["limit"]
        self.assertEqual(limit_field["default"], 20)
        self.assertEqual(limit_field["selector"]["number"]["max"], 30)

        class _BlueprintLoader(yaml.SafeLoader):
            pass

        _BlueprintLoader.add_constructor(
            "!input", lambda loader, node: f"!input {loader.construct_scalar(node)}"
        )

        bp_dir = REPO_ROOT / "blueprints" / "automation" / "shufersal"
        parsed_bps: dict[str, Any] = {}
        for name in (
            "barcode_scan_voice_feedback.yaml",
            "esphome_scanner_bridge.yaml",
        ):
            parsed = yaml.load(
                (bp_dir / name).read_text("utf-8"), Loader=_BlueprintLoader
            )
            self.assertEqual(parsed["blueprint"]["domain"], "automation")
            parsed_bps[name] = parsed

        # Verify ESPHome scanner bridge guards reconnects & attribute updates
        bridge = parsed_bps["esphome_scanner_bridge.yaml"]
        self.assertEqual(
            bridge["triggers"][0].get("not_from"), ["unknown", "unavailable"]
        )
        cond_tpl = bridge["conditions"][0]["value_template"]
        self.assertIn("trigger.to_state.state != trigger.from_state.state", cond_tpl)

        # Verify voice feedback blueprint makes TTS language optional (default "")
        voice = parsed_bps["barcode_scan_voice_feedback.yaml"]
        self.assertEqual(voice["blueprint"]["input"]["language"]["default"], "")
        self.assertIn("if", voice["actions"][0])
        self.assertIn("language", voice["actions"][0]["then"][0]["data"])
        self.assertNotIn("language", voice["actions"][0]["else"][0]["data"])


if __name__ == "__main__":
    unittest.main()
