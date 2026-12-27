"""DataUpdateCoordinator and scan/cart/sync orchestration for Shufersal Online."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
import logging
import re
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed, HomeAssistantError
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .api import (
    CartLine,
    CartSummary,
    DeliverySlot,
    OrderSummary,
    ShufersalApiClient,
    ShufersalAuthError,
    ShufersalBlockedError,
    ShufersalError,
    ShufersalProduct,
)
from .barcode import (
    has_valid_check_digit,
    normalize_barcode,
    normalize_match_key,
    parse_list_item,
)
from .const import (
    CONF_OPENFOODFACTS_FALLBACK,
    CONF_SHOPPING_LIST_ENTITY,
    CONF_SCAN_MODE,
    DEFAULT_OPENFOODFACTS_FALLBACK,
    DEFAULT_SCAN_MODE,
    DEFAULT_SEARCH_LIMIT,
    DEFAULT_SHOPPING_LIST_ENTITY,
    DOMAIN,
    EVENT_BARCODE_SCANNED,
    MAX_QUANTITY,
    MAX_REMOVE_CODES,
    MAX_SEARCH_LIMIT,
    MIN_QUANTITY,
    MIN_SEARCH_LIMIT,
    SCAN_MODE_BOTH,
    SCAN_MODE_DIRECT_TO_CART,
    SCAN_MODE_SHOPPING_LIST,
    SELLING_METHOD_BY_UNIT,
)
from .store import ShufersalCatalogStore

_LOGGER = logging.getLogger(__name__)


@dataclass(slots=True)
class ShufersalData:
    """Snapshot of Shufersal account, cart, orders, and scan state."""

    session_active: bool = False
    cart_lines: list[CartLine] = field(default_factory=list)
    cart_summary: CartSummary = field(default_factory=CartSummary)
    active_orders: list[OrderSummary] = field(default_factory=list)
    selected_slot: DeliverySlot | None = None
    last_scanned: dict[str, Any] | None = None
    learned_count: int = 0
    last_sync_result: dict[str, Any] | None = None
    last_updated: datetime | None = None


class ShufersalCoordinator(DataUpdateCoordinator[ShufersalData]):
    """Coordinates Shufersal polling, serialized cart mutations, and barcode scans."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        client: ShufersalApiClient,
        store: ShufersalCatalogStore,
        *,
        scan_interval: int,
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            name=f"{DOMAIN}_{entry.entry_id}",
            update_interval=timedelta(seconds=scan_interval),
            config_entry=entry,
        )
        self.entry = entry
        self.client = client
        self.store = store
        self._cart_lock = asyncio.Lock()
        self._last_scanned: dict[str, Any] | None = None
        self._last_sync_result: dict[str, Any] | None = None
        self._cart_todo_entity_id: str | None = None

    def register_cart_todo_entity_id(self, entity_id: str) -> None:
        """Record the Shufersal cart todo entity ID to avoid self-sync loops."""
        self._cart_todo_entity_id = entity_id

    @property
    def scan_mode(self) -> str:
        """Return configured default barcode scan mode."""
        return str(self.entry.options.get(CONF_SCAN_MODE, DEFAULT_SCAN_MODE))

    @property
    def shopping_list_entity(self) -> str:
        """Return configured fallback / target HA todo shopping list entity."""
        return str(
            self.entry.options.get(
                CONF_SHOPPING_LIST_ENTITY, DEFAULT_SHOPPING_LIST_ENTITY
            )
        )

    @property
    def openfoodfacts_fallback(self) -> bool:
        """Return whether Open Food Facts lookup is enabled for unknown barcodes."""
        return bool(
            self.entry.options.get(
                CONF_OPENFOODFACTS_FALLBACK, DEFAULT_OPENFOODFACTS_FALLBACK
            )
        )

    async def _async_ensure_session(self) -> None:
        """Ensure the Shufersal session is authenticated."""
        if await self.client.async_check_signed_in():
            return
        await self.client.async_login(force=True)

    async def _async_update_data(self) -> ShufersalData:
        """Poll cart lines, summary, active orders, and selected timeslot."""
        try:
            await self._async_ensure_session()
            cart_lines = await self.client.async_get_cart_lines()
            cart_summary = await self.client.async_get_cart_summary()
        except ShufersalAuthError as err:
            self.mark_session_inactive()
            raise ConfigEntryAuthFailed(
                f"Shufersal authentication required: {err}"
            ) from err
        except ShufersalBlockedError as err:
            raise UpdateFailed(
                f"Shufersal blocked requests (WAF/CAPTCHA); polling paused until next interval: {err}"
            ) from err
        except ShufersalError as err:
            raise UpdateFailed(f"Error updating Shufersal cart: {err}") from err

        active_orders: list[OrderSummary] = []
        selected_slot: DeliverySlot | None = None

        try:
            active_orders, _closed = await self.client.async_get_orders()
        except ShufersalAuthError as err:
            self.mark_session_inactive()
            raise ConfigEntryAuthFailed(str(err)) from err
        except ShufersalBlockedError as err:
            raise UpdateFailed(str(err)) from err
        except ShufersalError as err:
            _LOGGER.debug("Non-fatal error fetching Shufersal orders: %s", err)
            if self.data:
                active_orders = list(self.data.active_orders)

        try:
            selected_slot = await self.client.async_get_selected_timeslot()
        except ShufersalAuthError as err:
            self.mark_session_inactive()
            raise ConfigEntryAuthFailed(str(err)) from err
        except ShufersalBlockedError as err:
            raise UpdateFailed(str(err)) from err
        except ShufersalError as err:
            _LOGGER.debug("Non-fatal error fetching selected timeslot: %s", err)
            if self.data:
                selected_slot = self.data.selected_slot

        if cart_summary.item_count == 0 and cart_lines:
            cart_summary.item_count = sum(max(1, line.quantity) for line in cart_lines)

        store_changed = self.store.prune_cart_attribution(
            {line.product_code for line in cart_lines}
        )
        for line in cart_lines:
            if line.image_url:
                if self.store.cache_product_image(line.product_code, line.image_url):
                    store_changed = True
        if store_changed:
            await self.store.async_save()

        return ShufersalData(
            session_active=True,
            cart_lines=cart_lines,
            cart_summary=cart_summary,
            active_orders=active_orders,
            selected_slot=selected_slot,
            last_scanned=self._last_scanned,
            learned_count=self.store.learned_count,
            last_sync_result=self._last_sync_result,
            last_updated=datetime.now(UTC),
        )

    def mark_session_inactive(self) -> None:
        """Mark the Shufersal session inactive and notify entity listeners."""
        if self.data is not None:
            self.data.session_active = False
            self.async_set_updated_data(self.data)

    def _handle_interactive_auth_error(self) -> None:
        """Mark session inactive and trigger HA re-auth on interactive auth failures."""
        self.mark_session_inactive()
        self.entry.async_start_reauth(self.hass)

    def _publish_state(
        self,
        *,
        cart_lines: list[CartLine] | None = None,
        cart_summary: CartSummary | None = None,
        session_active: bool | None = None,
    ) -> None:
        prev = self.data or ShufersalData()
        new_lines = cart_lines if cart_lines is not None else prev.cart_lines
        new_summary = cart_summary if cart_summary is not None else prev.cart_summary
        self.async_set_updated_data(
            ShufersalData(
                session_active=(
                    session_active
                    if session_active is not None
                    else prev.session_active
                ),
                cart_lines=new_lines,
                cart_summary=new_summary,
                active_orders=prev.active_orders,
                selected_slot=prev.selected_slot,
                last_scanned=self._last_scanned,
                learned_count=self.store.learned_count,
                last_sync_result=self._last_sync_result,
                last_updated=datetime.now(UTC),
            )
        )

    async def _async_refresh_summary_best_effort(
        self, lines: list[CartLine]
    ) -> CartSummary:
        try:
            summary = await self.client.async_get_cart_summary()
        except ShufersalError:
            prev_summary = self.data.cart_summary if self.data else CartSummary()
            summary = CartSummary(
                to_pay=prev_summary.to_pay,
                savings=prev_summary.savings,
                item_count=sum(max(1, line.quantity) for line in lines),
            )
        if summary.item_count == 0 and lines:
            summary.item_count = sum(max(1, line.quantity) for line in lines)
        return summary

    async def async_search_products(
        self, query: str, limit: int = DEFAULT_SEARCH_LIMIT
    ) -> dict[str, Any]:
        """Search Shufersal products, prioritizing previously ordered items first."""
        clamped_limit = max(MIN_SEARCH_LIMIT, min(MAX_SEARCH_LIMIT, int(limit)))
        fetch_limit = min(max(clamped_limit * 2, 20), 40)
        try:
            products = await self.client.async_search_products(
                query, limit=fetch_limit
            )
        except ShufersalAuthError:
            self._handle_interactive_auth_error()
            raise
        store_changed = False
        for prod in products:
            if self.store.is_known_product(prod.code, barcode=prod.barcode):
                prod.previously_ordered = True
            if prod.image_url:
                if self.store.cache_product_image(prod.code, prod.image_url):
                    store_changed = True
        if store_changed:
            await self.store.async_save()
        products.sort(key=lambda prod: not prod.previously_ordered)
        products = products[:clamped_limit]
        return {
            "query": query,
            "results": [prod.to_dict() for prod in products],
        }

    @staticmethod
    def _validate_unit_and_stock(
        label: str,
        *,
        selling_method: str | None = None,
        in_stock: bool | None = None,
    ) -> None:
        """Raise HomeAssistantError if product is known non-BY_UNIT or out of stock."""
        if selling_method:
            norm_method = str(selling_method).strip().upper()
            if norm_method and norm_method != SELLING_METHOD_BY_UNIT:
                raise HomeAssistantError(
                    f"Product '{label}' is sold as {norm_method} and cannot be added by unit"
                )
        if in_stock is False:
            raise HomeAssistantError(f"Product '{label}' is currently out of stock")

    async def async_add_to_cart(
        self,
        *,
        product_code: str | None = None,
        barcode: str | None = None,
        quantity: int = 1,
        increment: bool = True,
        actor_name: str | None = None,
    ) -> dict[str, Any]:
        """Add or increment a BY_UNIT product in the Shufersal cart under lock."""
        qty = max(MIN_QUANTITY, min(MAX_QUANTITY, int(quantity)))
        resolved_code = (product_code or "").strip() or None
        resolved_name = ""
        known_selling_method: str | None = None
        known_in_stock: bool | None = None
        discovered_image_url: str | None = None

        try:
            if not resolved_code and barcode:
                cached = self.store.lookup_barcode(barcode)
                if cached and cached.get("product_code"):
                    resolved_code = str(cached["product_code"])
                    resolved_name = str(cached.get("product_name") or "")
                    known_selling_method = cached.get("selling_method")
                    known_in_stock = cached.get("in_stock")
                else:
                    prod = await self.client.async_find_by_sku(barcode)
                    if prod is None:
                        raise HomeAssistantError(
                            f"Barcode '{barcode}' was not found in Shufersal"
                        )
                    self._validate_unit_and_stock(
                        prod.name,
                        selling_method=prod.selling_method,
                        in_stock=prod.in_stock,
                    )
                    resolved_code = prod.code
                    resolved_name = prod.name
                    known_selling_method = prod.selling_method
                    known_in_stock = prod.in_stock
                    discovered_image_url = prod.image_url
                    await self.store.async_learn_product(
                        prod.code,
                        prod.name,
                        barcode=prod.barcode or barcode,
                        brand=prod.brand,
                        price=prod.price,
                        selling_method=prod.selling_method,
                        in_stock=prod.in_stock,
                        image_url=prod.image_url,
                        source="scan",
                    )

            if not resolved_code:
                raise HomeAssistantError(
                    "Either product_code or barcode must be provided"
                )

            # Enforce BY_UNIT and in_stock guards for cached/manual/direct product_code entries
            if known_selling_method is None and known_in_stock is None:
                cached_by_code = self.store.lookup_product_code(resolved_code)
                if cached_by_code:
                    resolved_name = resolved_name or str(
                        cached_by_code.get("product_name") or ""
                    )
                    known_selling_method = cached_by_code.get("selling_method")
                    known_in_stock = cached_by_code.get("in_stock")
                elif self.data:
                    cart_hit = next(
                        (
                            line
                            for line in self.data.cart_lines
                            if line.product_code == resolved_code
                        ),
                        None,
                    )
                    if cart_hit is not None:
                        resolved_name = resolved_name or cart_hit.name
                        known_selling_method = cart_hit.selling_method

                if known_selling_method is None and known_in_stock is None:
                    live_check = await self.client.async_find_by_sku(resolved_code)
                    if live_check is not None and live_check.code == resolved_code:
                        resolved_name = resolved_name or live_check.name
                        known_selling_method = live_check.selling_method
                        known_in_stock = live_check.in_stock
                        discovered_image_url = discovered_image_url or live_check.image_url

            self._validate_unit_and_stock(
                resolved_name or resolved_code,
                selling_method=known_selling_method,
                in_stock=known_in_stock,
            )

            async with self._cart_lock:
                current_lines = await self.client.async_get_cart_lines()
                existing = next(
                    (
                        line
                        for line in current_lines
                        if line.product_code == resolved_code
                    ),
                    None,
                )
                is_new_line = existing is None
                store_changed = False
                if is_new_line:
                    # Prune stale attribution if the item left the cart externally
                    if self.store.prune_cart_attribution(
                        {line.product_code for line in current_lines}
                    ):
                        store_changed = True
                if existing is not None:
                    self._validate_unit_and_stock(
                        existing.name or resolved_name or resolved_code,
                        selling_method=existing.selling_method,
                    )
                    target_qty = (
                        min(MAX_QUANTITY, existing.quantity + qty)
                        if increment
                        else qty
                    )
                    updated_lines = await self.client.async_set_quantity(
                        resolved_code, target_qty
                    )
                else:
                    target_qty = qty
                    updated_lines = await self.client.async_add_bulk(
                        [(resolved_code, target_qty)]
                    )

                updated_line = next(
                    (
                        line
                        for line in updated_lines
                        if line.product_code == resolved_code
                    ),
                    None,
                )
                if updated_line and updated_line.name:
                    resolved_name = updated_line.name

                line_img = (
                    (updated_line.image_url if updated_line else None)
                    or discovered_image_url
                )
                if line_img and self.store.cache_product_image(resolved_code, line_img):
                    store_changed = True
                if actor_name and self.store.record_cart_actor(
                    resolved_code, actor_name, is_new_line=is_new_line
                ):
                    store_changed = True
                if self.store.prune_cart_attribution(
                    {line.product_code for line in updated_lines}
                ):
                    store_changed = True
                if store_changed:
                    await self.store.async_save()

                summary = await self._async_refresh_summary_best_effort(updated_lines)
                self._publish_state(
                    cart_lines=updated_lines, cart_summary=summary, session_active=True
                )
        except ShufersalAuthError:
            self._handle_interactive_auth_error()
            raise

        return {
            "ok": True,
            "product_code": resolved_code,
            "quantity": updated_line.quantity if updated_line else target_qty,
            "product_name": resolved_name or resolved_code,
        }

    async def async_set_cart_item_quantity(
        self,
        product_code: str,
        quantity: int,
        *,
        actor_name: str | None = None,
    ) -> list[CartLine]:
        """Set exact quantity (or 0 to remove) for a cart item under lock."""
        target_qty = max(0, min(MAX_QUANTITY, int(quantity)))
        try:
            async with self._cart_lock:
                updated_lines = await self.client.async_set_quantity(
                    product_code, target_qty
                )
                store_changed = self.store.prune_cart_attribution(
                    {line.product_code for line in updated_lines}
                )
                if target_qty > 0 and actor_name:
                    if self.store.record_cart_actor(
                        product_code, actor_name, is_new_line=False
                    ):
                        store_changed = True
                if store_changed:
                    await self.store.async_save()
                summary = await self._async_refresh_summary_best_effort(updated_lines)
                self._publish_state(
                    cart_lines=updated_lines, cart_summary=summary, session_active=True
                )
                return updated_lines
        except ShufersalAuthError:
            self._handle_interactive_auth_error()
            raise

    async def async_remove_cart_item(
        self, product_code: str, *, actor_name: str | None = None
    ) -> list[CartLine]:
        """Remove a cart line item under lock."""
        return await self.async_set_cart_item_quantity(
            product_code, 0, actor_name=actor_name
        )

    async def async_remove_from_cart(
        self,
        product_codes: list[str],
        *,
        actor_name: str | None = None,
    ) -> dict[str, list[str]]:
        """Remove one or more items sequentially from the Shufersal cart under lock."""
        _ = actor_name
        cleaned_codes: list[str] = []
        seen: set[str] = set()
        for raw in product_codes or []:
            code = str(raw or "").strip()
            if code and code not in seen:
                seen.add(code)
                cleaned_codes.append(code)
        if not cleaned_codes:
            raise HomeAssistantError("At least one product_code must be provided")
        if len(cleaned_codes) > MAX_REMOVE_CODES:
            raise HomeAssistantError(
                f"Cannot remove more than {MAX_REMOVE_CODES} products in a single call"
            )

        removed: list[str] = []
        failed: list[str] = []
        latest_lines: list[CartLine] | None = None

        try:
            async with self._cart_lock:
                for code in cleaned_codes:
                    try:
                        latest_lines = await self.client.async_set_quantity(code, 0)
                        removed.append(code)
                    except (ShufersalAuthError, ShufersalBlockedError):
                        raise
                    except ShufersalError as err:
                        _LOGGER.warning(
                            "Failed to remove %s from Shufersal cart: %s", code, err
                        )
                        failed.append(code)

                if latest_lines is None:
                    try:
                        latest_lines = await self.client.async_get_cart_lines()
                    except ShufersalError:
                        latest_lines = (
                            list(self.data.cart_lines) if self.data else []
                        )

                if self.store.prune_cart_attribution(
                    {line.product_code for line in latest_lines}
                ):
                    await self.store.async_save()

                summary = await self._async_refresh_summary_best_effort(latest_lines)
                self._publish_state(
                    cart_lines=latest_lines,
                    cart_summary=summary,
                    session_active=True,
                )
        except ShufersalAuthError:
            self._handle_interactive_auth_error()
            raise

        return {
            "removed": removed,
            "failed": failed,
        }

    async def _async_add_to_shopping_list(self, item_text: str) -> bool:
        """Append an item to the configured Home Assistant shopping list todo entity."""
        target_entity = self.shopping_list_entity
        if not target_entity or target_entity == self._cart_todo_entity_id:
            _LOGGER.warning(
                "Cannot add fallback item to shopping list entity '%s'", target_entity
            )
            return False
        try:
            await self.hass.services.async_call(
                "todo",
                "add_item",
                {"item": item_text},
                target={"entity_id": target_entity},
                blocking=True,
            )
            return True
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning(
                "Failed to add '%s' to shopping list %s: %s",
                item_text,
                target_entity,
                err,
            )
            return False

    @staticmethod
    def _format_list_label(name: str, quantity: int, suffix: str = "") -> str:
        base = name.strip()
        if quantity > 1:
            base = f"{base} ×{quantity}"
        if suffix:
            base = f"{base} ({suffix})"
        return base

    async def async_scan_barcode(
        self,
        barcode: str,
        *,
        quantity: int = 1,
        target: str | None = None,
        actor_name: str | None = None,
    ) -> dict[str, Any]:
        """Resolve a scanned barcode and route to Shufersal cart, shopping list, or both.

        Defaults to direct-to-cart with automatic fallback to the configured
        shopping list so a scanned item is never lost.
        """
        qty = max(MIN_QUANTITY, min(MAX_QUANTITY, int(quantity)))
        raw_digits = re.sub(r"\D+", "", str(barcode or ""))
        norm_barcode = normalize_barcode(barcode) or raw_digits
        if not norm_barcode:
            raise HomeAssistantError("Invalid barcode: no digits found")

        mode = (target or self.scan_mode or DEFAULT_SCAN_MODE).strip()
        if mode not in (
            SCAN_MODE_DIRECT_TO_CART,
            SCAN_MODE_SHOPPING_LIST,
            SCAN_MODE_BOTH,
        ):
            mode = DEFAULT_SCAN_MODE

        product_code: str | None = None
        product_name: str | None = None
        price: float | None = None
        selling_method: str = SELLING_METHOD_BY_UNIT
        in_stock: bool = True
        candidates: list[dict[str, Any]] = []
        shufersal_error: ShufersalError | None = None

        # Step 1: Local learned catalog (manual overrides + order history + prior scans)
        cached = self.store.lookup_barcode(norm_barcode)
        if cached:
            product_code = cached.get("product_code")
            product_name = cached.get("product_name")
            price = cached.get("price")
            selling_method = str(
                cached.get("selling_method") or SELLING_METHOD_BY_UNIT
            )
            if cached.get("in_stock") is not None:
                in_stock = bool(cached["in_stock"])

        # Step 2: Live Shufersal SKU lookup (refresh stock/price, or resolve unknown)
        is_manual_mapping = bool(cached and cached.get("source") == "manual" and product_code)
        if not is_manual_mapping:
            try:
                live_prod = await self.client.async_find_by_sku(norm_barcode)
            except ShufersalAuthError as err:
                shufersal_error = err
                live_prod = None
                self._handle_interactive_auth_error()
            except ShufersalError as err:
                shufersal_error = err
                live_prod = None
            if live_prod is not None:
                product_code = live_prod.code
                product_name = live_prod.name
                price = live_prod.price
                selling_method = live_prod.selling_method
                in_stock = live_prod.in_stock
                candidates = [live_prod.to_dict()]
                await self.store.async_learn_product(
                    live_prod.code,
                    live_prod.name,
                    barcode=live_prod.barcode or norm_barcode,
                    brand=live_prod.brand,
                    price=live_prod.price,
                    selling_method=live_prod.selling_method,
                    in_stock=live_prod.in_stock,
                    image_url=live_prod.image_url,
                    source="scan",
                )

        # Step 3: Open Food Facts fallback if still unknown
        if not product_name and self.openfoodfacts_fallback:
            off_info = await self.client.async_lookup_openfoodfacts(norm_barcode)
            if off_info and off_info.get("product_name"):
                brand = off_info.get("brand", "")
                off_name = off_info["product_name"]
                product_name = (
                    f"{off_name} ({brand})"
                    if brand and brand.lower() not in off_name.lower()
                    else off_name
                )

        display_name = product_name or f"ברקוד {norm_barcode}"

        # Step 4: Route according to mode, with bulletproof fallback
        status: str
        destination: str
        message: str
        message_he: str

        if mode == SCAN_MODE_SHOPPING_LIST:
            label = self._format_list_label(display_name, qty)
            if await self._async_add_to_shopping_list(label):
                destination = "shopping_list"
                if product_name:
                    status = "added_to_shopping_list"
                    message = f"Added {display_name} (x{qty}) to shopping list."
                    message_he = f"נוסף לרשימת הקניות: {display_name} (כמות {qty})."
                else:
                    status = "unknown_added_to_shopping_list"
                    message = f"Unknown barcode {norm_barcode} added to shopping list."
                    message_he = f"ברקוד לא מוכר {norm_barcode} נוסף לרשימת הקניות."
            else:
                status = "failed_fallback"
                destination = "none"
                message = f"Failed to add {display_name} to shopping list."
                message_he = f"הוספת {display_name} לרשימת הקניות נכשלה."
        else:
            # direct_to_cart or both
            if shufersal_error is not None:
                label = self._format_list_label(display_name, qty, "אופליין")
                if await self._async_add_to_shopping_list(label):
                    status = "fallback_offline"
                    destination = "shopping_list"
                    message = (
                        f"Shufersal is unavailable; added {display_name} to shopping list instead."
                    )
                    message_he = (
                        f"שופרסל אינו זמין כרגע; {display_name} נוסף לרשימת הקניות במקום לעגלה."
                    )
                else:
                    status = "failed_fallback"
                    destination = "none"
                    message = (
                        f"Shufersal is unavailable and fallback to shopping list failed for {display_name}."
                    )
                    message_he = (
                        f"שופרסל אינו זמין כרגע וגם ההוספה לרשימת הקניות נכשלה עבור {display_name}."
                    )
            elif not product_code:
                label = self._format_list_label(display_name, qty)
                if await self._async_add_to_shopping_list(label):
                    status = "fallback_unknown"
                    destination = "shopping_list"
                    message = (
                        f"{display_name} not found in Shufersal; added to shopping list."
                    )
                    message_he = (
                        f"{display_name} לא נמצא בשופרסל; נוסף לרשימת הקניות."
                    )
                else:
                    status = "failed_fallback"
                    destination = "none"
                    message = (
                        f"{display_name} not found in Shufersal and fallback to shopping list failed."
                    )
                    message_he = (
                        f"{display_name} לא נמצא בשופרסל וגם ההוספה לרשימת הקניות נכשלה."
                    )
            elif selling_method != SELLING_METHOD_BY_UNIT:
                label = self._format_list_label(display_name, qty, "במשקל")
                if await self._async_add_to_shopping_list(label):
                    status = "fallback_by_weight"
                    destination = "shopping_list"
                    message = (
                        f"{display_name} is sold by weight; added to shopping list instead of cart."
                    )
                    message_he = (
                        f"{display_name} נמכר במשקל; נוסף לרשימת הקניות במקום לעגלה."
                    )
                else:
                    status = "failed_fallback"
                    destination = "none"
                    message = (
                        f"{display_name} is sold by weight and fallback to shopping list failed."
                    )
                    message_he = (
                        f"{display_name} נמכר במשקל וגם ההוספה לרשימת הקניות נכשלה."
                    )
            elif not in_stock:
                label = self._format_list_label(display_name, qty, "אזל מהמלאי")
                if await self._async_add_to_shopping_list(label):
                    status = "fallback_out_of_stock"
                    destination = "shopping_list"
                    message = (
                        f"{display_name} is out of stock at Shufersal; added to shopping list."
                    )
                    message_he = (
                        f"{display_name} אזל מהמלאי בשופרסל; נוסף לרשימת הקניות."
                    )
                else:
                    status = "failed_fallback"
                    destination = "none"
                    message = (
                        f"{display_name} is out of stock at Shufersal and fallback to shopping list failed."
                    )
                    message_he = (
                        f"{display_name} אזל מהמלאי בשופרסל וגם ההוספה לרשימת הקניות נכשלה."
                    )
            else:
                try:
                    add_res = await self.async_add_to_cart(
                        product_code=product_code,
                        quantity=qty,
                        increment=True,
                        actor_name=actor_name,
                    )
                    if add_res.get("product_name"):
                        product_name = str(add_res["product_name"])
                        display_name = product_name
                    if mode == SCAN_MODE_BOTH:
                        label = self._format_list_label(display_name, qty)
                        if await self._async_add_to_shopping_list(label):
                            status = "added_to_both"
                            destination = "both"
                            message = (
                                f"Added {display_name} (x{qty}) to Shufersal cart and shopping list."
                            )
                            message_he = (
                                f"נוסף לעגלת שופרסל ולרשימת הקניות: {display_name} (כמות {qty})."
                            )
                        else:
                            status = "added_to_cart"
                            destination = "shufersal_cart"
                            message = (
                                f"Added {display_name} (x{qty}) to Shufersal cart, "
                                "but adding to shopping list failed."
                            )
                            message_he = (
                                f"נוסף לעגלת שופרסל: {display_name} (כמות {qty}), "
                                "אך ההוספה לרשימת הקניות נכשלה."
                            )
                    else:
                        status = "added_to_cart"
                        destination = "shufersal_cart"
                        message = f"Added {display_name} (x{qty}) to Shufersal cart."
                        message_he = (
                            f"נוסף לעגלת שופרסל: {display_name} (כמות {qty})."
                        )
                except ShufersalError as err:
                    _LOGGER.warning(
                        "Direct-to-cart add failed for %s (%s), falling back to shopping list: %s",
                        product_code,
                        norm_barcode,
                        err,
                    )
                    if isinstance(err, ShufersalAuthError):
                        self._handle_interactive_auth_error()
                    label = self._format_list_label(display_name, qty, "אופליין")
                    if await self._async_add_to_shopping_list(label):
                        status = "fallback_offline"
                        destination = "shopping_list"
                        message = (
                            f"Could not reach Shufersal cart; added {display_name} to shopping list."
                        )
                        message_he = (
                            f"לא ניתן להוסיף לעגלת שופרסל כרגע; {display_name} נוסף לרשימת הקניות."
                        )
                    else:
                        status = "failed_fallback"
                        destination = "none"
                        message = (
                            f"Could not reach Shufersal cart and fallback to shopping list failed for {display_name}."
                        )
                        message_he = (
                            f"לא ניתן להוסיף לעגלת שופרסל וגם ההוספה לרשימת הקניות נכשלה עבור {display_name}."
                        )

        event_payload = {
            "barcode": norm_barcode,
            "status": status,
            "product_name": product_name or display_name,
            "product_code": product_code,
            "price": price,
            "destination": destination,
            "message": message,
            "message_he": message_he,
        }
        result = {
            **event_payload,
            "candidates": candidates,
        }

        self._last_scanned = dict(result)
        self._publish_state()
        self.hass.bus.async_fire(EVENT_BARCODE_SCANNED, event_payload)
        return result

    async def async_sync_shopping_list(
        self,
        *,
        todo_entity_id: str | None = None,
        mark_completed: bool = True,
        actor_name: str | None = None,
    ) -> dict[str, list[dict[str, Any]]]:
        """Sync uncompleted items from a Home Assistant todo list into Shufersal cart."""
        entity_id = (todo_entity_id or self.shopping_list_entity).strip()
        if not entity_id:
            raise HomeAssistantError("No shopping list todo entity configured")
        if entity_id == self._cart_todo_entity_id:
            raise HomeAssistantError(
                "Cannot sync Shufersal cart todo entity with itself"
            )

        resp = await self.hass.services.async_call(
            "todo",
            "get_items",
            {"status": ["needs_action"]},
            target={"entity_id": entity_id},
            blocking=True,
            return_response=True,
        )
        raw_items: list[dict[str, Any]] = []
        if isinstance(resp, dict):
            entity_block = resp.get(entity_id)
            if isinstance(entity_block, dict) and isinstance(
                entity_block.get("items"), list
            ):
                raw_items = entity_block["items"]

        report: dict[str, list[dict[str, Any]]] = {
            "added": [],
            "already_in_cart": [],
            "ambiguous": [],
            "out_of_stock": [],
            "by_weight": [],
            "not_found": [],
        }

        if not raw_items:
            self._last_sync_result = report
            self._publish_state()
            return report

        try:
            current_lines = await self.client.async_get_cart_lines()
            in_cart_codes = {line.product_code for line in current_lines}

            async def _mark_done(item_summary: str, uid: str | None) -> None:
                if not mark_completed:
                    return
                payload: dict[str, Any] = {
                    "item": uid or item_summary,
                    "status": "completed",
                }
                try:
                    await self.hass.services.async_call(
                        "todo",
                        "update_item",
                        payload,
                        target={"entity_id": entity_id},
                        blocking=True,
                    )
                except Exception as err:  # noqa: BLE001
                    _LOGGER.debug(
                        "Could not mark '%s' completed on %s: %s",
                        item_summary,
                        entity_id,
                        err,
                    )

            for item in raw_items:
                summary = str(item.get("summary") or "").strip()
                uid = item.get("uid")
                if not summary:
                    continue
                clean_name, qty = parse_list_item(summary)
                if not clean_name:
                    continue

                selected: ShufersalProduct | None = None
                cached_code: str | None = None
                cached_name: str | None = None
                cached_selling: str = SELLING_METHOD_BY_UNIT
                cached_in_stock: bool | None = None

                digits_only = re.sub(r"\D+", "", clean_name)
                digits_exact = digits_only == clean_name.strip() and bool(digits_only)
                cached_barcode = (
                    self.store.lookup_barcode(digits_only) if digits_exact else None
                )
                is_barcode_query = digits_exact and (
                    (
                        len(digits_only) in (8, 12, 13)
                        and (
                            (
                                len(digits_only) == 12
                                and has_valid_check_digit(f"0{digits_only}")
                            )
                            or has_valid_check_digit(digits_only)
                        )
                    )
                    or cached_barcode is not None
                )

                if is_barcode_query:
                    if cached_barcode and cached_barcode.get("product_code"):
                        cached_code = str(cached_barcode["product_code"])
                        cached_name = str(
                            cached_barcode.get("product_name") or clean_name
                        )
                        cached_selling = str(
                            cached_barcode.get("selling_method")
                            or SELLING_METHOD_BY_UNIT
                        )
                        cached_in_stock = cached_barcode.get("in_stock")
                    if cached_barcode and cached_barcode.get("source") == "manual" and cached_code:
                        live = await self.client.async_find_by_sku(cached_code)
                        if live is not None and live.code == cached_code:
                            selected = live
                    else:
                        selected = await self.client.async_find_by_sku(digits_only)
                else:
                    remembered = self.store.lookup_name(clean_name)
                    if remembered and remembered.get("product_code"):
                        cached_code = str(remembered["product_code"])
                        cached_name = str(
                            remembered.get("product_name") or clean_name
                        )
                        cached_selling = str(
                            remembered.get("selling_method")
                            or SELLING_METHOD_BY_UNIT
                        )
                        cached_in_stock = remembered.get("in_stock")
                        if remembered.get("source") == "manual":
                            live = await self.client.async_find_by_sku(cached_code)
                            if live is not None and live.code == cached_code:
                                selected = live
                        elif remembered.get("barcode"):
                            selected = await self.client.async_find_by_sku(
                                str(remembered["barcode"])
                            )
                        else:
                            selected = await self.client.async_find_by_sku(cached_code)
                    else:
                        results = await self.client.async_search_products(
                            clean_name, limit=5
                        )
                        if not results:
                            report["not_found"].append({"item": summary})
                            continue
                        target_key = normalize_match_key(clean_name)
                        exact = [
                            r
                            for r in results
                            if normalize_match_key(r.name) == target_key
                        ]
                        if len(exact) == 1:
                            selected = exact[0]
                        elif len(results) == 1:
                            selected = results[0]
                        else:
                            report["ambiguous"].append(
                                {
                                    "item": summary,
                                    "candidates": [r.to_dict() for r in results[:5]],
                                }
                            )
                            continue

                prod_code = selected.code if selected else cached_code
                prod_name = selected.name if selected else (cached_name or clean_name)
                selling_method = (
                    selected.selling_method if selected else cached_selling
                )
                in_stock = (
                    selected.in_stock
                    if selected
                    else (cached_in_stock if cached_in_stock is not None else True)
                )

                if not prod_code:
                    report["not_found"].append({"item": summary})
                    continue

                if prod_code in in_cart_codes:
                    report["already_in_cart"].append(
                        {
                            "item": summary,
                            "product_code": prod_code,
                            "product_name": prod_name,
                        }
                    )
                    await _mark_done(summary, uid)
                    continue

                if selling_method != SELLING_METHOD_BY_UNIT:
                    report["by_weight"].append(
                        {
                            "item": summary,
                            "product_code": prod_code,
                            "product_name": prod_name,
                            "selling_method": selling_method,
                        }
                    )
                    continue

                if not in_stock:
                    report["out_of_stock"].append(
                        {
                            "item": summary,
                            "product_code": prod_code,
                            "product_name": prod_name,
                        }
                    )
                    continue

                await self.async_add_to_cart(
                    product_code=prod_code,
                    quantity=qty,
                    increment=True,
                    actor_name=actor_name,
                )
                in_cart_codes.add(prod_code)
                report["added"].append(
                    {
                        "item": summary,
                        "product_code": prod_code,
                        "product_name": prod_name,
                        "quantity": qty,
                    }
                )
                await _mark_done(summary, uid)
        except ShufersalAuthError:
            self._handle_interactive_auth_error()
            raise

        self._last_sync_result = report
        self._publish_state()
        return report

    async def async_learn_barcode(
        self,
        *,
        barcode: str,
        product_code: str | None = None,
        product_name: str | None = None,
    ) -> dict[str, Any]:
        """Teach the local catalog a barcode -> Shufersal product mapping."""
        code = (product_code or "").strip() or None
        name = (product_name or "").strip() or None
        brand = ""
        price: float | None = None
        selling_method = SELLING_METHOD_BY_UNIT
        in_stock: bool | None = None
        image_url: str | None = None

        if code:
            try:
                prod = await self.client.async_find_by_sku(code)
            except ShufersalAuthError:
                self._handle_interactive_auth_error()
                prod = None
            except ShufersalError:
                prod = None
            if prod:
                if not name:
                    name = prod.name
                brand = prod.brand
                price = prod.price
                selling_method = prod.selling_method
                in_stock = prod.in_stock
                image_url = prod.image_url
        elif name and not code:
            try:
                results = await self.client.async_search_products(name, limit=3)
            except ShufersalAuthError:
                self._handle_interactive_auth_error()
                results = []
            except ShufersalError:
                results = []
            if results:
                target_key = normalize_match_key(name)
                exact = next(
                    (
                        r
                        for r in results
                        if normalize_match_key(r.name) == target_key
                    ),
                    None,
                )
                if exact is not None:
                    code = exact.code
                    name = exact.name
                    brand = exact.brand
                    price = exact.price
                    selling_method = exact.selling_method
                    in_stock = exact.in_stock
                    image_url = exact.image_url

        try:
            record = await self.store.async_learn_barcode(
                barcode,
                product_code=code,
                product_name=name,
                brand=brand,
                price=price,
                selling_method=selling_method,
                in_stock=in_stock,
                image_url=image_url,
                source="manual",
                save=True,
            )
        except ValueError as err:
            raise HomeAssistantError(str(err)) from err

        self._publish_state()
        return record

    async def async_import_order_history(
        self, *, max_orders: int = 10
    ) -> dict[str, int]:
        """Import purchased items from recent Shufersal orders into the local catalog."""
        clamped = max(1, min(20, int(max_orders)))
        try:
            active, closed = await self.client.async_get_orders()
            orders = [*active, *closed][:clamped]

            orders_scanned = 0
            products_learned = 0

            for order in orders:
                entries = await self.client.async_get_order_detail(order.code)
                orders_scanned += 1
                for entry in entries:
                    learned = await self.store.async_learn_product(
                        entry.product_code,
                        entry.name,
                        barcode=entry.barcode,
                        selling_method=entry.selling_method,
                        in_stock=entry.in_stock,
                        image_url=entry.image_url,
                        source="order_history",
                        save=False,
                    )
                    if learned:
                        products_learned += 1
        except ShufersalAuthError:
            self._handle_interactive_auth_error()
            raise

        if products_learned > 0:
            await self.store.async_save()

        self._publish_state()
        return {
            "orders_scanned": orders_scanned,
            "products_learned": products_learned,
        }
