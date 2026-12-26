"""Config flow and options flow for Shufersal Online."""

from __future__ import annotations

from collections.abc import Mapping
import logging
from typing import Any

import aiohttp
import voluptuous as vol

from homeassistant import config_entries
from homeassistant.config_entries import ConfigFlowResult
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.aiohttp_client import async_create_clientsession
from homeassistant.helpers.selector import (
    BooleanSelector,
    EntitySelector,
    EntitySelectorConfig,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from .api import (
    ShufersalApiClient,
    ShufersalAuthError,
    ShufersalBlockedError,
    ShufersalConnectionError,
    ShufersalInvalidUrlError,
    normalize_base_url,
    parse_cookie_header,
)
from .const import (
    AUTH_METHOD_COOKIES,
    AUTH_METHOD_CREDENTIALS,
    CONF_ACCOUNT_LABEL,
    CONF_AUTH_METHOD,
    CONF_BASE_URL,
    CONF_COOKIE_HEADER,
    CONF_OPENFOODFACTS_FALLBACK,
    CONF_SCAN_INTERVAL,
    CONF_SCAN_MODE,
    CONF_SHOPPING_LIST_ENTITY,
    DEFAULT_BASE_URL,
    DEFAULT_OPENFOODFACTS_FALLBACK,
    DEFAULT_SCAN_INTERVAL,
    DEFAULT_SCAN_MODE,
    DEFAULT_SHOPPING_LIST_ENTITY,
    DOMAIN,
    MAX_SCAN_INTERVAL,
    MIN_SCAN_INTERVAL,
    VALID_SCAN_MODES,
)

_LOGGER = logging.getLogger(__name__)


async def _async_validate_credentials(
    hass: HomeAssistant,
    username: str,
    password: str,
    raw_base_url: str | None = None,
) -> tuple[str | None, dict[str, str]]:
    """Validate email/password authentication against Shufersal."""
    errors: dict[str, str] = {}
    if not username.strip():
        errors[CONF_USERNAME] = "invalid_auth"
        return None, errors
    if not password:
        errors[CONF_PASSWORD] = "invalid_auth"
        return None, errors

    try:
        base_url = normalize_base_url(raw_base_url or DEFAULT_BASE_URL)
    except ShufersalInvalidUrlError:
        errors["base"] = "invalid_url"
        return None, errors

    session = async_create_clientsession(
        hass, cookie_jar=aiohttp.CookieJar(), auto_cleanup=False
    )
    client = ShufersalApiClient(
        session,
        username=username.strip(),
        password=password,
        base_url=base_url,
        owns_session=False,
    )
    try:
        await client.async_login(force=True)
    except ShufersalBlockedError:
        errors["base"] = "blocked"
    except ShufersalAuthError:
        errors["base"] = "invalid_auth"
    except ShufersalConnectionError:
        errors["base"] = "cannot_connect"
    except Exception:  # noqa: BLE001
        _LOGGER.exception("Unexpected error during Shufersal login validation")
        errors["base"] = "unknown"
    finally:
        await client.async_close()
        session.detach()

    return (None if errors else base_url), errors


async def _async_validate_cookies(
    hass: HomeAssistant,
    cookie_header: str,
    raw_base_url: str | None = None,
) -> tuple[str | None, dict[str, str]]:
    """Validate browser Cookie header authentication against Shufersal."""
    errors: dict[str, str] = {}
    if not parse_cookie_header(cookie_header):
        errors[CONF_COOKIE_HEADER] = "invalid_cookies"
        return None, errors

    try:
        base_url = normalize_base_url(raw_base_url or DEFAULT_BASE_URL)
    except ShufersalInvalidUrlError:
        errors["base"] = "invalid_url"
        return None, errors

    session = async_create_clientsession(
        hass, cookie_jar=aiohttp.CookieJar(), auto_cleanup=False
    )
    client = ShufersalApiClient(
        session,
        cookie_header=cookie_header.strip(),
        base_url=base_url,
        owns_session=False,
    )
    try:
        signed_in = await client.async_check_signed_in()
        if not signed_in:
            errors["base"] = "invalid_auth"
    except ShufersalBlockedError:
        errors["base"] = "blocked"
    except ShufersalAuthError:
        errors["base"] = "invalid_auth"
    except ShufersalConnectionError:
        errors["base"] = "cannot_connect"
    except Exception:  # noqa: BLE001
        _LOGGER.exception("Unexpected error during Shufersal cookie validation")
        errors["base"] = "unknown"
    finally:
        await client.async_close()
        session.detach()

    return (None if errors else base_url), errors


def _credentials_schema(username_default: str = "") -> vol.Schema:
    return vol.Schema(
        {
            vol.Required(CONF_USERNAME, default=username_default): TextSelector(
                TextSelectorConfig(type=TextSelectorType.EMAIL, autocomplete="username")
            ),
            vol.Required(CONF_PASSWORD): TextSelector(
                TextSelectorConfig(
                    type=TextSelectorType.PASSWORD, autocomplete="current-password"
                )
            ),
        }
    )


def _cookies_schema(label_default: str = "Shufersal Online") -> vol.Schema:
    return vol.Schema(
        {
            vol.Optional(CONF_ACCOUNT_LABEL, default=label_default): TextSelector(
                TextSelectorConfig(type=TextSelectorType.TEXT)
            ),
            vol.Required(CONF_COOKIE_HEADER): TextSelector(
                TextSelectorConfig(type=TextSelectorType.PASSWORD, multiline=False)
            ),
        }
    )


class ShufersalConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Handle a config flow for Shufersal Online."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Let the user choose email/password or browser cookie authentication."""
        return self.async_show_menu(
            step_id="user",
            menu_options=[AUTH_METHOD_CREDENTIALS, AUTH_METHOD_COOKIES],
        )

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        """Start re-authentication flow when session or password expires."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Offer both authentication methods during reauth."""
        return self.async_show_menu(
            step_id="reauth_confirm",
            menu_options=[AUTH_METHOD_CREDENTIALS, AUTH_METHOD_COOKIES],
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Offer both authentication methods during reconfigure."""
        return self.async_show_menu(
            step_id="reconfigure",
            menu_options=[AUTH_METHOD_CREDENTIALS, AUTH_METHOD_COOKIES],
        )

    def _current_entry_for_update(self) -> config_entries.ConfigEntry | None:
        if self.source == config_entries.SOURCE_REAUTH:
            return self._get_reauth_entry()
        if self.source == config_entries.SOURCE_RECONFIGURE:
            return self._get_reconfigure_entry()
        return None

    async def async_step_credentials(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle email & password login step (for user, reauth, and reconfigure)."""
        errors: dict[str, str] = {}
        existing_entry = self._current_entry_for_update()
        username_default = (
            str(existing_entry.data.get(CONF_USERNAME, "")) if existing_entry else ""
        )

        if user_input is not None:
            username = str(user_input.get(CONF_USERNAME, "")).strip()
            password = str(user_input.get(CONF_PASSWORD, ""))
            username_default = username

            base_url, errors = await _async_validate_credentials(
                self.hass, username, password
            )
            if not errors and base_url:
                new_data = {
                    CONF_AUTH_METHOD: AUTH_METHOD_CREDENTIALS,
                    CONF_USERNAME: username,
                    CONF_PASSWORD: password,
                    CONF_COOKIE_HEADER: "",
                    CONF_BASE_URL: base_url,
                }
                if existing_entry is not None:
                    return self.async_update_reload_and_abort(
                        existing_entry, data_updates=new_data
                    )

                await self.async_set_unique_id(username.lower())
                self._abort_if_unique_id_configured()
                return self.async_create_entry(
                    title=f"Shufersal ({username})",
                    data=new_data,
                )

        return self.async_show_form(
            step_id=AUTH_METHOD_CREDENTIALS,
            data_schema=_credentials_schema(username_default),
            errors=errors,
        )

    async def async_step_cookies(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle browser Cookie header step (for user, reauth, and reconfigure)."""
        errors: dict[str, str] = {}
        existing_entry = self._current_entry_for_update()
        label_default = (
            str(
                existing_entry.data.get(CONF_ACCOUNT_LABEL)
                or existing_entry.title
                or "Shufersal Online"
            )
            if existing_entry
            else "Shufersal Online"
        )

        if user_input is not None:
            label = (
                str(user_input.get(CONF_ACCOUNT_LABEL) or "").strip()
                or "Shufersal Online"
            )
            cookie_header = str(user_input.get(CONF_COOKIE_HEADER) or "").strip()
            label_default = label

            base_url, errors = await _async_validate_cookies(
                self.hass, cookie_header
            )
            if not errors and base_url:
                new_data = {
                    CONF_AUTH_METHOD: AUTH_METHOD_COOKIES,
                    CONF_ACCOUNT_LABEL: label,
                    CONF_COOKIE_HEADER: cookie_header,
                    CONF_USERNAME: "",
                    CONF_PASSWORD: "",
                    CONF_BASE_URL: base_url,
                }
                if existing_entry is not None:
                    return self.async_update_reload_and_abort(
                        existing_entry, data_updates=new_data
                    )

                await self.async_set_unique_id(f"cookies_{label.lower()}")
                self._abort_if_unique_id_configured()
                return self.async_create_entry(
                    title=label,
                    data=new_data,
                )

        return self.async_show_form(
            step_id=AUTH_METHOD_COOKIES,
            data_schema=_cookies_schema(label_default),
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(
        config_entry: config_entries.ConfigEntry,
    ) -> ShufersalOptionsFlow:
        """Return the options flow handler."""
        return ShufersalOptionsFlow()


class ShufersalOptionsFlow(config_entries.OptionsFlowWithReload):
    """Handle Shufersal Online options."""

    def _is_shufersal_todo_entity(self, entity_id: str) -> bool:
        """Return True if entity_id belongs to the Shufersal integration."""
        if not entity_id:
            return False
        hass = getattr(self, "hass", None)
        if hass is not None:
            ent_reg = er.async_get(hass)
            if ent_reg is not None:
                reg_entry = ent_reg.async_get(entity_id)
                if reg_entry is not None and getattr(reg_entry, "platform", None) == DOMAIN:
                    return True
            config_entries_mgr = getattr(hass, "config_entries", None)
            if config_entries_mgr is not None and hasattr(
                config_entries_mgr, "async_loaded_entries"
            ):
                for entry in config_entries_mgr.async_loaded_entries(DOMAIN):
                    coord = getattr(entry, "runtime_data", None)
                    if coord is not None and getattr(
                        coord, "_cart_todo_entity_id", None
                    ) == entity_id:
                        return True
        coord = getattr(self.config_entry, "runtime_data", None)
        if coord is not None and getattr(coord, "_cart_todo_entity_id", None) == entity_id:
            return True
        return False

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Manage Shufersal scan mode, fallback list, polling, and OFF fallback."""
        errors: dict[str, str] = {}
        opts = self.config_entry.options
        current_values = dict(opts)

        if user_input is not None:
            current_values = dict(user_input)
            scan_mode = str(user_input.get(CONF_SCAN_MODE, DEFAULT_SCAN_MODE))
            if scan_mode not in VALID_SCAN_MODES:
                scan_mode = DEFAULT_SCAN_MODE
            shopping_list_entity = str(
                user_input.get(
                    CONF_SHOPPING_LIST_ENTITY, DEFAULT_SHOPPING_LIST_ENTITY
                )
            ).strip()
            scan_interval = max(
                MIN_SCAN_INTERVAL,
                min(
                    MAX_SCAN_INTERVAL,
                    int(user_input.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL)),
                ),
            )
            if (
                not shopping_list_entity.startswith("todo.")
                or self._is_shufersal_todo_entity(shopping_list_entity)
            ):
                errors[CONF_SHOPPING_LIST_ENTITY] = "invalid_shopping_list"
            else:
                return self.async_create_entry(
                    title="",
                    data={
                        CONF_SCAN_MODE: scan_mode,
                        CONF_SHOPPING_LIST_ENTITY: shopping_list_entity,
                        CONF_SCAN_INTERVAL: scan_interval,
                        CONF_OPENFOODFACTS_FALLBACK: bool(
                            user_input.get(
                                CONF_OPENFOODFACTS_FALLBACK,
                                DEFAULT_OPENFOODFACTS_FALLBACK,
                            )
                        ),
                    },
                )

        schema = vol.Schema(
            {
                vol.Required(
                    CONF_SCAN_MODE,
                    default=current_values.get(CONF_SCAN_MODE, DEFAULT_SCAN_MODE),
                ): SelectSelector(
                    SelectSelectorConfig(
                        options=list(VALID_SCAN_MODES),
                        translation_key="scan_mode",
                        mode=SelectSelectorMode.DROPDOWN,
                    )
                ),
                vol.Required(
                    CONF_SHOPPING_LIST_ENTITY,
                    default=current_values.get(
                        CONF_SHOPPING_LIST_ENTITY, DEFAULT_SHOPPING_LIST_ENTITY
                    ),
                ): EntitySelector(EntitySelectorConfig(domain="todo")),
                vol.Required(
                    CONF_SCAN_INTERVAL,
                    default=current_values.get(
                        CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL
                    ),
                ): NumberSelector(
                    NumberSelectorConfig(
                        min=MIN_SCAN_INTERVAL,
                        max=MAX_SCAN_INTERVAL,
                        step=10,
                        unit_of_measurement="s",
                        mode=NumberSelectorMode.BOX,
                    )
                ),
                vol.Required(
                    CONF_OPENFOODFACTS_FALLBACK,
                    default=current_values.get(
                        CONF_OPENFOODFACTS_FALLBACK, DEFAULT_OPENFOODFACTS_FALLBACK
                    ),
                ): BooleanSelector(),
            }
        )
        return self.async_show_form(
            step_id="init", data_schema=schema, errors=errors
        )
