"""To-do list platform exposing the live Shufersal Online cart."""

from __future__ import annotations

import re
from typing import Any

from homeassistant.components.todo import (
    TodoItem,
    TodoItemStatus,
    TodoListEntity,
    TodoListEntityFeature,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import ShufersalConfigEntry
from .api import ShufersalAuthError, ShufersalError
from .barcode import has_valid_check_digit, normalize_match_key, parse_list_item
from .const import DOMAIN, SELLING_METHOD_BY_UNIT
from .coordinator import ShufersalCoordinator


def _device_info(entry: ShufersalConfigEntry) -> DeviceInfo:
    return DeviceInfo(
        identifiers={(DOMAIN, entry.entry_id)},
        name=entry.title or "Shufersal Online",
        manufacturer="Shufersal",
        model="Shufersal Online (SAP Commerce)",
        entry_type=DeviceEntryType.SERVICE,
    )


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ShufersalConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the Shufersal cart todo entity."""
    async_add_entities([ShufersalCartTodoEntity(entry.runtime_data, entry)])


class ShufersalCartTodoEntity(
    CoordinatorEntity[ShufersalCoordinator], TodoListEntity
):
    """Represents the live Shufersal Online shopping cart as a Home Assistant To-Do list."""

    _attr_has_entity_name = True
    _attr_translation_key = "shufersal_cart"
    _attr_supported_features = (
        TodoListEntityFeature.CREATE_TODO_ITEM
        | TodoListEntityFeature.UPDATE_TODO_ITEM
        | TodoListEntityFeature.DELETE_TODO_ITEM
    )

    def __init__(
        self, coordinator: ShufersalCoordinator, entry: ShufersalConfigEntry
    ) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{entry.entry_id}_shufersal_cart"
        self._attr_device_info = _device_info(entry)

    async def async_added_to_hass(self) -> None:
        """Register entity ID with coordinator to prevent self-sync loops."""
        await super().async_added_to_hass()
        if self.entity_id:
            self.coordinator.register_cart_todo_entity_id(self.entity_id)

    @property
    def todo_items(self) -> list[TodoItem]:
        """Return current Shufersal cart lines as TodoItem objects."""
        data = self.coordinator.data
        if not data:
            return []
        items: list[TodoItem] = []
        for line in data.cart_lines:
            summary = (
                f"{line.name} ×{line.quantity}" if line.quantity != 1 else line.name
            )
            desc = (
                f"{line.line_total:.2f} ₪"
                if line.line_total is not None
                else None
            )
            items.append(
                TodoItem(
                    uid=line.product_code,
                    summary=summary,
                    status=TodoItemStatus.NEEDS_ACTION,
                    description=desc,
                )
            )
        return items

    def _handle_auth_error(self) -> None:
        self.coordinator.mark_session_inactive()
        hass = getattr(self, "hass", None) or self.coordinator.hass
        self.coordinator.entry.async_start_reauth(hass)

    async def async_create_todo_item(self, item: TodoItem) -> None:
        """Add an item (by barcode, remembered name, or live search) to Shufersal cart."""
        summary = (item.summary or "").strip()
        if not summary:
            raise HomeAssistantError("Item name or barcode cannot be empty")

        clean_name, qty = parse_list_item(summary)
        if not clean_name:
            raise HomeAssistantError("Item name or barcode cannot be empty")
        digits = re.sub(r"\D+", "", clean_name)
        is_barcode = (
            digits == clean_name
            and len(digits) in (8, 12, 13)
            and (
                (len(digits) == 12 and has_valid_check_digit(f"0{digits}"))
                or has_valid_check_digit(digits)
            )
        )

        try:
            if is_barcode:
                await self.coordinator.async_add_to_cart(
                    barcode=digits, quantity=qty, increment=True
                )
                return

            remembered = self.coordinator.store.lookup_name(clean_name)
            if remembered and remembered.get("product_code"):
                rem_method = str(
                    remembered.get("selling_method") or SELLING_METHOD_BY_UNIT
                ).upper()
                if rem_method != SELLING_METHOD_BY_UNIT:
                    raise HomeAssistantError(
                        f"Product '{clean_name}' is sold as {rem_method} "
                        "and cannot be added by unit"
                    )
                await self.coordinator.async_add_to_cart(
                    product_code=str(remembered["product_code"]),
                    quantity=qty,
                    increment=True,
                )
                return

            results = await self.coordinator.client.async_search_products(
                clean_name, limit=5
            )
            target_key = normalize_match_key(clean_name)
            exact = [
                prod
                for prod in results
                if normalize_match_key(prod.name) == target_key
            ]
            pool = exact if exact else results
            non_unit = next(
                (
                    prod
                    for prod in pool
                    if prod.selling_method != SELLING_METHOD_BY_UNIT
                ),
                None,
            )
            candidate = next(
                (
                    prod
                    for prod in pool
                    if prod.in_stock and prod.selling_method == SELLING_METHOD_BY_UNIT
                ),
                None,
            )
            if candidate is None:
                if non_unit is not None:
                    raise HomeAssistantError(
                        f"Product '{non_unit.name}' is sold as {non_unit.selling_method} "
                        "and cannot be added by unit"
                    )
                raise HomeAssistantError(
                    f"No in-stock unit product found in Shufersal for '{clean_name}'"
                )
            await self.coordinator.async_add_to_cart(
                product_code=candidate.code, quantity=qty, increment=True
            )
        except ShufersalAuthError as err:
            self._handle_auth_error()
            raise HomeAssistantError(str(err)) from err
        except ShufersalError as err:
            raise HomeAssistantError(str(err)) from err

    async def async_update_todo_item(self, item: TodoItem) -> None:
        """Mark completed to remove from cart, or edit summary quantity to update qty."""
        if not item.uid:
            raise HomeAssistantError("Missing cart product code (uid)")
        try:
            if item.status == TodoItemStatus.COMPLETED:
                await self.coordinator.async_remove_cart_item(item.uid)
                return

            if item.summary:
                _name, new_qty = parse_list_item(item.summary)
                await self.coordinator.async_set_cart_item_quantity(
                    item.uid, new_qty
                )
        except ShufersalAuthError as err:
            self._handle_auth_error()
            raise HomeAssistantError(str(err)) from err
        except ShufersalError as err:
            raise HomeAssistantError(str(err)) from err

    async def async_delete_todo_items(self, uids: list[str]) -> None:
        """Remove one or more items from the Shufersal cart sequentially."""
        try:
            for uid in uids:
                await self.coordinator.async_remove_cart_item(uid)
        except ShufersalAuthError as err:
            self._handle_auth_error()
            raise HomeAssistantError(str(err)) from err
        except ShufersalError as err:
            raise HomeAssistantError(str(err)) from err
