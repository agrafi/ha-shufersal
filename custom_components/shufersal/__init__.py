"""The Shufersal Online integration for Home Assistant."""

from __future__ import annotations

import logging
from typing import Any

import aiohttp
import voluptuous as vol

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.exceptions import ConfigEntryError, HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_create_clientsession
from homeassistant.helpers.typing import ConfigType

from .api import (
    ShufersalApiClient,
    ShufersalAuthError,
    ShufersalError,
    ShufersalInvalidUrlError,
    normalize_base_url,
)
from .const import (
    ATTR_BARCODE,
    ATTR_ENTRY_ID,
    ATTR_INCREMENT,
    ATTR_LIMIT,
    ATTR_MARK_COMPLETED,
    ATTR_MAX_ORDERS,
    ATTR_PRODUCT_CODE,
    ATTR_PRODUCT_CODES,
    ATTR_PRODUCT_NAME,
    ATTR_QUANTITY,
    ATTR_QUERY,
    ATTR_TARGET,
    ATTR_TODO_ENTITY_ID,
    AUTH_METHOD_COOKIES,
    CONF_AUTH_METHOD,
    CONF_BASE_URL,
    CONF_COOKIE_HEADER,
    CONF_SCAN_INTERVAL,
    DEFAULT_BASE_URL,
    DEFAULT_IMPORT_ORDERS,
    DEFAULT_SCAN_INTERVAL,
    DEFAULT_SEARCH_LIMIT,
    DOMAIN,
    MAX_IMPORT_ORDERS,
    MAX_QUANTITY,
    MAX_REMOVE_CODES,
    MAX_SCAN_INTERVAL,
    MAX_SEARCH_LIMIT,
    MIN_IMPORT_ORDERS,
    MIN_QUANTITY,
    MIN_REMOVE_CODES,
    MIN_SCAN_INTERVAL,
    MIN_SEARCH_LIMIT,
    PLATFORMS,
    SERVICE_ADD_TO_CART,
    SERVICE_IMPORT_ORDER_HISTORY,
    SERVICE_LEARN_BARCODE,
    SERVICE_REMOVE_FROM_CART,
    SERVICE_SCAN_BARCODE,
    SERVICE_SEARCH_PRODUCTS,
    SERVICE_SYNC_SHOPPING_LIST,
    VALID_SCAN_MODES,
)
from .coordinator import ShufersalCoordinator
from .frontend import async_register_frontend
from .store import ShufersalCatalogStore

_LOGGER = logging.getLogger(__name__)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type ShufersalConfigEntry = ConfigEntry[ShufersalCoordinator]

SCAN_BARCODE_SCHEMA = vol.Schema(
    {
        vol.Required(ATTR_BARCODE): cv.string,
        vol.Optional(ATTR_QUANTITY, default=1): vol.All(
            vol.Coerce(int), vol.Range(min=MIN_QUANTITY, max=MAX_QUANTITY)
        ),
        vol.Optional(ATTR_ENTRY_ID): cv.string,
        vol.Optional(ATTR_TARGET): vol.In(VALID_SCAN_MODES),
    }
)

SEARCH_PRODUCTS_SCHEMA = vol.Schema(
    {
        vol.Required(ATTR_QUERY): cv.string,
        vol.Optional(ATTR_LIMIT, default=DEFAULT_SEARCH_LIMIT): vol.All(
            vol.Coerce(int), vol.Range(min=MIN_SEARCH_LIMIT, max=MAX_SEARCH_LIMIT)
        ),
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)

ADD_TO_CART_SCHEMA = vol.Schema(
    {
        vol.Optional(ATTR_PRODUCT_CODE): cv.string,
        vol.Optional(ATTR_BARCODE): cv.string,
        vol.Optional(ATTR_QUANTITY, default=1): vol.All(
            vol.Coerce(int), vol.Range(min=MIN_QUANTITY, max=MAX_QUANTITY)
        ),
        vol.Optional(ATTR_INCREMENT, default=True): cv.boolean,
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)

REMOVE_FROM_CART_SCHEMA = vol.Schema(
    {
        vol.Required(ATTR_PRODUCT_CODES): vol.All(
            cv.ensure_list,
            [cv.string],
            vol.Length(min=MIN_REMOVE_CODES, max=MAX_REMOVE_CODES),
        ),
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)

SYNC_SHOPPING_LIST_SCHEMA = vol.Schema(
    {
        vol.Optional(ATTR_TODO_ENTITY_ID): cv.entity_id,
        vol.Optional(ATTR_MARK_COMPLETED, default=True): cv.boolean,
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)

LEARN_BARCODE_SCHEMA = vol.Schema(
    {
        vol.Required(ATTR_BARCODE): cv.string,
        vol.Optional(ATTR_PRODUCT_CODE): cv.string,
        vol.Optional(ATTR_PRODUCT_NAME): cv.string,
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)

IMPORT_ORDER_HISTORY_SCHEMA = vol.Schema(
    {
        vol.Optional(ATTR_MAX_ORDERS, default=DEFAULT_IMPORT_ORDERS): vol.All(
            vol.Coerce(int),
            vol.Range(min=MIN_IMPORT_ORDERS, max=MAX_IMPORT_ORDERS),
        ),
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)


def _resolve_coordinator(
    hass: HomeAssistant, entry_id: str | None
) -> ShufersalCoordinator:
    """Resolve the target ShufersalCoordinator from loaded config entries."""
    target = str(entry_id).strip() if entry_id is not None else ""
    target = target or None
    entries: list[ShufersalConfigEntry] = hass.config_entries.async_loaded_entries(
        DOMAIN
    )
    if target:
        for entry in entries:
            if (
                entry.entry_id == target
                and getattr(entry, "runtime_data", None) is not None
            ):
                return entry.runtime_data
        get_entry = getattr(hass.config_entries, "async_get_entry", None)
        if callable(get_entry):
            entry = get_entry(target)
            if (
                entry is not None
                and getattr(entry, "domain", DOMAIN) == DOMAIN
                and getattr(entry, "runtime_data", None) is not None
            ):
                return entry.runtime_data
        raise HomeAssistantError(f"Shufersal config entry '{target}' is not loaded")

    loaded = [e for e in entries if getattr(e, "runtime_data", None) is not None]
    if not loaded:
        raise HomeAssistantError("No loaded Shufersal Online accounts found")
    if len(loaded) > 1:
        raise HomeAssistantError(
            "Multiple Shufersal accounts exist; please specify entry_id"
        )
    return loaded[0].runtime_data


def _handle_service_auth_error(
    hass: HomeAssistant, coord: ShufersalCoordinator
) -> None:
    """Mark session inactive and start HA re-auth on interactive auth failure."""
    coord.mark_session_inactive()
    coord.entry.async_start_reauth(hass)


async def _resolve_actor_name(
    hass: HomeAssistant, call: ServiceCall
) -> str | None:
    """Best-effort resolve Home Assistant user name from service call context."""
    context = getattr(call, "context", None)
    user_id = getattr(context, "user_id", None) if context is not None else None
    if not user_id:
        return None
    auth = getattr(hass, "auth", None)
    get_user = getattr(auth, "async_get_user", None) if auth is not None else None
    if not callable(get_user):
        return None
    try:
        user = await get_user(user_id)
    except Exception:  # noqa: BLE001
        return None
    name = getattr(user, "name", None) if user is not None else None
    if isinstance(name, str):
        cleaned = name.strip()
        return cleaned or None
    return None


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register Shufersal domain services and bundled frontend module once."""
    await async_register_frontend(hass)

    if not hass.services.has_service(DOMAIN, SERVICE_SCAN_BARCODE):

        async def handle_scan_barcode(call: ServiceCall) -> dict[str, Any] | None:
            coord = _resolve_coordinator(hass, call.data.get(ATTR_ENTRY_ID))
            actor_name = await _resolve_actor_name(hass, call)
            try:
                result = await coord.async_scan_barcode(
                    str(call.data[ATTR_BARCODE]),
                    quantity=int(call.data.get(ATTR_QUANTITY, 1)),
                    target=call.data.get(ATTR_TARGET),
                    actor_name=actor_name,
                )
            except ShufersalAuthError as err:
                _handle_service_auth_error(hass, coord)
                raise HomeAssistantError(str(err)) from err
            except ShufersalError as err:
                raise HomeAssistantError(str(err)) from err
            return result if call.return_response else None

        hass.services.async_register(
            DOMAIN,
            SERVICE_SCAN_BARCODE,
            handle_scan_barcode,
            schema=SCAN_BARCODE_SCHEMA,
            supports_response=SupportsResponse.OPTIONAL,
        )

    if not hass.services.has_service(DOMAIN, SERVICE_SEARCH_PRODUCTS):

        async def handle_search_products(call: ServiceCall) -> dict[str, Any]:
            coord = _resolve_coordinator(hass, call.data.get(ATTR_ENTRY_ID))
            try:
                return await coord.async_search_products(
                    str(call.data[ATTR_QUERY]),
                    limit=int(call.data.get(ATTR_LIMIT, DEFAULT_SEARCH_LIMIT)),
                )
            except ShufersalAuthError as err:
                _handle_service_auth_error(hass, coord)
                raise HomeAssistantError(str(err)) from err
            except ShufersalError as err:
                raise HomeAssistantError(str(err)) from err

        hass.services.async_register(
            DOMAIN,
            SERVICE_SEARCH_PRODUCTS,
            handle_search_products,
            schema=SEARCH_PRODUCTS_SCHEMA,
            supports_response=SupportsResponse.ONLY,
        )

    if not hass.services.has_service(DOMAIN, SERVICE_ADD_TO_CART):

        async def handle_add_to_cart(call: ServiceCall) -> dict[str, Any] | None:
            coord = _resolve_coordinator(hass, call.data.get(ATTR_ENTRY_ID))
            actor_name = await _resolve_actor_name(hass, call)
            try:
                result = await coord.async_add_to_cart(
                    product_code=call.data.get(ATTR_PRODUCT_CODE),
                    barcode=call.data.get(ATTR_BARCODE),
                    quantity=int(call.data.get(ATTR_QUANTITY, 1)),
                    increment=bool(call.data.get(ATTR_INCREMENT, True)),
                    actor_name=actor_name,
                )
            except ShufersalAuthError as err:
                _handle_service_auth_error(hass, coord)
                raise HomeAssistantError(str(err)) from err
            except ShufersalError as err:
                raise HomeAssistantError(str(err)) from err
            return result if call.return_response else None

        hass.services.async_register(
            DOMAIN,
            SERVICE_ADD_TO_CART,
            handle_add_to_cart,
            schema=ADD_TO_CART_SCHEMA,
            supports_response=SupportsResponse.OPTIONAL,
        )

    if not hass.services.has_service(DOMAIN, SERVICE_REMOVE_FROM_CART):

        async def handle_remove_from_cart(
            call: ServiceCall,
        ) -> dict[str, Any] | None:
            coord = _resolve_coordinator(hass, call.data.get(ATTR_ENTRY_ID))
            actor_name = await _resolve_actor_name(hass, call)
            raw_codes = call.data.get(ATTR_PRODUCT_CODES, [])
            if isinstance(raw_codes, str):
                codes = [raw_codes]
            else:
                codes = [str(c) for c in raw_codes]
            try:
                result = await coord.async_remove_from_cart(
                    codes,
                    actor_name=actor_name,
                )
            except ShufersalAuthError as err:
                _handle_service_auth_error(hass, coord)
                raise HomeAssistantError(str(err)) from err
            except ShufersalError as err:
                raise HomeAssistantError(str(err)) from err
            return result if call.return_response else None

        hass.services.async_register(
            DOMAIN,
            SERVICE_REMOVE_FROM_CART,
            handle_remove_from_cart,
            schema=REMOVE_FROM_CART_SCHEMA,
            supports_response=SupportsResponse.OPTIONAL,
        )

    if not hass.services.has_service(DOMAIN, SERVICE_SYNC_SHOPPING_LIST):

        async def handle_sync_shopping_list(
            call: ServiceCall,
        ) -> dict[str, Any] | None:
            coord = _resolve_coordinator(hass, call.data.get(ATTR_ENTRY_ID))
            actor_name = await _resolve_actor_name(hass, call)
            try:
                result = await coord.async_sync_shopping_list(
                    todo_entity_id=call.data.get(ATTR_TODO_ENTITY_ID),
                    mark_completed=bool(call.data.get(ATTR_MARK_COMPLETED, True)),
                    actor_name=actor_name,
                )
            except ShufersalAuthError as err:
                _handle_service_auth_error(hass, coord)
                raise HomeAssistantError(str(err)) from err
            except ShufersalError as err:
                raise HomeAssistantError(str(err)) from err
            return result if call.return_response else None

        hass.services.async_register(
            DOMAIN,
            SERVICE_SYNC_SHOPPING_LIST,
            handle_sync_shopping_list,
            schema=SYNC_SHOPPING_LIST_SCHEMA,
            supports_response=SupportsResponse.OPTIONAL,
        )

    if not hass.services.has_service(DOMAIN, SERVICE_LEARN_BARCODE):

        async def handle_learn_barcode(call: ServiceCall) -> dict[str, Any] | None:
            coord = _resolve_coordinator(hass, call.data.get(ATTR_ENTRY_ID))
            try:
                result = await coord.async_learn_barcode(
                    barcode=str(call.data[ATTR_BARCODE]),
                    product_code=call.data.get(ATTR_PRODUCT_CODE),
                    product_name=call.data.get(ATTR_PRODUCT_NAME),
                )
            except ShufersalAuthError as err:
                _handle_service_auth_error(hass, coord)
                raise HomeAssistantError(str(err)) from err
            except ShufersalError as err:
                raise HomeAssistantError(str(err)) from err
            return result if call.return_response else None

        hass.services.async_register(
            DOMAIN,
            SERVICE_LEARN_BARCODE,
            handle_learn_barcode,
            schema=LEARN_BARCODE_SCHEMA,
            supports_response=SupportsResponse.OPTIONAL,
        )

    if not hass.services.has_service(DOMAIN, SERVICE_IMPORT_ORDER_HISTORY):

        async def handle_import_order_history(
            call: ServiceCall,
        ) -> dict[str, Any] | None:
            coord = _resolve_coordinator(hass, call.data.get(ATTR_ENTRY_ID))
            try:
                result = await coord.async_import_order_history(
                    max_orders=int(call.data.get(ATTR_MAX_ORDERS, DEFAULT_IMPORT_ORDERS))
                )
            except ShufersalAuthError as err:
                _handle_service_auth_error(hass, coord)
                raise HomeAssistantError(str(err)) from err
            except ShufersalError as err:
                raise HomeAssistantError(str(err)) from err
            return result if call.return_response else None

        hass.services.async_register(
            DOMAIN,
            SERVICE_IMPORT_ORDER_HISTORY,
            handle_import_order_history,
            schema=IMPORT_ORDER_HISTORY_SCHEMA,
            supports_response=SupportsResponse.OPTIONAL,
        )

    return True


async def async_setup_entry(hass: HomeAssistant, entry: ShufersalConfigEntry) -> bool:
    """Set up Shufersal Online from a config entry."""
    await async_register_frontend(hass)

    try:
        base_url = normalize_base_url(entry.data.get(CONF_BASE_URL) or DEFAULT_BASE_URL)
    except ShufersalInvalidUrlError as err:
        raise ConfigEntryError(f"Invalid Shufersal base URL: {err}") from err

    session = async_create_clientsession(
        hass, cookie_jar=aiohttp.CookieJar(), auto_cleanup=False
    )
    auth_method = entry.data.get(CONF_AUTH_METHOD)
    if auth_method == AUTH_METHOD_COOKIES:
        client = ShufersalApiClient(
            session=session,
            cookie_header=entry.data.get(CONF_COOKIE_HEADER, ""),
            base_url=base_url,
            owns_session=False,
        )
    else:
        client = ShufersalApiClient(
            session=session,
            username=entry.data.get(CONF_USERNAME, ""),
            password=entry.data.get(CONF_PASSWORD, ""),
            base_url=base_url,
            owns_session=False,
        )
    entry.async_on_unload(client.async_close)
    entry.async_on_unload(session.detach)

    store = ShufersalCatalogStore(hass, entry.entry_id)
    await store.async_load()

    raw_interval = entry.options.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL)
    scan_interval = max(MIN_SCAN_INTERVAL, min(MAX_SCAN_INTERVAL, int(raw_interval)))
    coordinator = ShufersalCoordinator(
        hass, entry, client, store, scan_interval=scan_interval
    )

    try:
        await coordinator.async_config_entry_first_refresh()
    except Exception:
        await client.async_close()
        session.detach()
        raise

    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ShufersalConfigEntry) -> bool:
    """Unload a Shufersal config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
