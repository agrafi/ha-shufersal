"""Sensor platform for Shufersal Online."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import ShufersalConfigEntry
from .const import DEFAULT_BASE_URL, DOMAIN, SITE_PREFIX
from .coordinator import ShufersalCoordinator, ShufersalData


MAX_STATE_LENGTH = 255
MAX_CART_LINES_ATTR = 50


def _build_cart_items_attrs(
    coordinator: ShufersalCoordinator, data: ShufersalData
) -> dict[str, Any]:
    """Build rich cart_items sensor attributes with product URLs, images, and attribution."""
    store = coordinator.store
    lines_out: list[dict[str, Any]] = []
    for line in data.cart_lines[:MAX_CART_LINES_ATTR]:
        cached = store.lookup_product_code(line.product_code)
        image_url = (
            line.image_url
            or (cached.get("image_url") if cached else None)
            or store.get_product_image(line.product_code)
        )
        attribution = store.get_cart_attribution(line.product_code)
        added_by = attribution.get("added_by") if attribution else None
        updated_by = list(attribution.get("updated_by") or []) if attribution else []
        lines_out.append(
            {
                "code": line.product_code,
                "name": line.name,
                "quantity": line.quantity,
                "selling_method": line.selling_method,
                "line_total": line.line_total,
                "product_url": (
                    f"{DEFAULT_BASE_URL}{SITE_PREFIX}/p/"
                    f"{quote(line.product_code, safe='')}"
                ),
                "image_url": image_url,
                "added_by": added_by,
                "updated_by": updated_by,
            }
        )
    return {
        "line_count": len(data.cart_lines),
        "truncated": len(data.cart_lines) > MAX_CART_LINES_ATTR,
        "lines": lines_out,
    }


@dataclass(frozen=True, kw_only=True)
class ShufersalSensorEntityDescription(SensorEntityDescription):
    """Describes a Shufersal sensor entity."""

    value_fn: Callable[[ShufersalData], Any]
    attrs_fn: Callable[[ShufersalData], dict[str, Any]] | None = None
    coord_attrs_fn: (
        Callable[[ShufersalCoordinator, ShufersalData], dict[str, Any]] | None
    ) = None


SENSORS: tuple[ShufersalSensorEntityDescription, ...] = (
    ShufersalSensorEntityDescription(
        key="cart_total",
        translation_key="cart_total",
        device_class=SensorDeviceClass.MONETARY,
        native_unit_of_measurement="ILS",
        suggested_display_precision=2,
        value_fn=lambda data: data.cart_summary.to_pay,
        attrs_fn=lambda data: {
            "currency": "ILS",
            "item_count": data.cart_summary.item_count,
            "line_count": len(data.cart_lines),
        },
    ),
    ShufersalSensorEntityDescription(
        key="cart_savings",
        translation_key="cart_savings",
        device_class=SensorDeviceClass.MONETARY,
        native_unit_of_measurement="ILS",
        suggested_display_precision=2,
        value_fn=lambda data: data.cart_summary.savings,
    ),
    ShufersalSensorEntityDescription(
        key="cart_items",
        translation_key="cart_items",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda data: data.cart_summary.item_count,
        coord_attrs_fn=_build_cart_items_attrs,
    ),
    ShufersalSensorEntityDescription(
        key="active_order",
        translation_key="active_order",
        value_fn=lambda data: (
            data.active_orders[0].status_text if data.active_orders else "none"
        ),
        attrs_fn=lambda data: (
            {
                "order_code": data.active_orders[0].code,
                "status": data.active_orders[0].status,
                "delivery_date": data.active_orders[0].delivery_date,
                "total_price": data.active_orders[0].total_price,
                "active_count": len(data.active_orders),
            }
            if data.active_orders
            else {"active_count": 0}
        ),
    ),
    ShufersalSensorEntityDescription(
        key="selected_delivery_slot",
        translation_key="selected_delivery_slot",
        value_fn=lambda data: (
            data.selected_slot.display if data.selected_slot else None
        ),
        attrs_fn=lambda data: (
            {
                "date": data.selected_slot.date,
                "from_hour": data.selected_slot.from_hour,
                "to_hour": data.selected_slot.to_hour,
                "available": data.selected_slot.available,
            }
            if data.selected_slot
            else {}
        ),
    ),
    ShufersalSensorEntityDescription(
        key="last_scanned_product",
        translation_key="last_scanned_product",
        value_fn=lambda data: (
            (data.last_scanned.get("product_name") or data.last_scanned.get("barcode"))
            if data.last_scanned
            else None
        ),
        attrs_fn=lambda data: dict(data.last_scanned) if data.last_scanned else {},
    ),
    ShufersalSensorEntityDescription(
        key="learned_products",
        translation_key="learned_products",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda data: data.learned_count,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ShufersalConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Shufersal sensor entities."""
    coordinator = entry.runtime_data
    async_add_entities(
        ShufersalSensorEntity(coordinator, entry, description)
        for description in SENSORS
    )


class ShufersalSensorEntity(
    CoordinatorEntity[ShufersalCoordinator], SensorEntity
):
    """Representation of a Shufersal Online sensor."""

    _attr_has_entity_name = True
    entity_description: ShufersalSensorEntityDescription

    def __init__(
        self,
        coordinator: ShufersalCoordinator,
        entry: ShufersalConfigEntry,
        description: ShufersalSensorEntityDescription,
    ) -> None:
        super().__init__(coordinator)
        self.entity_description = description
        self._attr_unique_id = f"{entry.entry_id}_{description.key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=entry.title or "Shufersal Online",
            manufacturer="Shufersal",
            model="Shufersal Online (SAP Commerce)",
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def native_value(self) -> Any:
        """Return the sensor value, truncating strings to 255 chars max."""
        if not self.coordinator.data:
            return None
        value = self.entity_description.value_fn(self.coordinator.data)
        if isinstance(value, str) and len(value) > MAX_STATE_LENGTH:
            return value[:MAX_STATE_LENGTH]
        return value

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        """Return additional sensor attributes."""
        if not self.coordinator.data:
            return None
        if self.entity_description.coord_attrs_fn is not None:
            return self.entity_description.coord_attrs_fn(
                self.coordinator, self.coordinator.data
            )
        if self.entity_description.attrs_fn is None:
            return None
        return self.entity_description.attrs_fn(self.coordinator.data)
