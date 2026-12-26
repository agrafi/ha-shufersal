"""Binary sensor platform for Shufersal Online."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
    BinarySensorEntityDescription,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import ShufersalConfigEntry
from .const import DOMAIN
from .coordinator import ShufersalCoordinator, ShufersalData


@dataclass(frozen=True, kw_only=True)
class ShufersalBinarySensorEntityDescription(BinarySensorEntityDescription):
    """Describes a Shufersal binary sensor."""

    is_on_fn: Callable[[ShufersalData], bool]


BINARY_SENSORS: tuple[ShufersalBinarySensorEntityDescription, ...] = (
    ShufersalBinarySensorEntityDescription(
        key="session_active",
        translation_key="session_active",
        device_class=BinarySensorDeviceClass.CONNECTIVITY,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=lambda data: bool(data.session_active),
    ),
    ShufersalBinarySensorEntityDescription(
        key="has_active_order",
        translation_key="has_active_order",
        is_on_fn=lambda data: bool(data.active_orders),
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ShufersalConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Shufersal binary sensor entities."""
    coordinator = entry.runtime_data
    entities: list[ShufersalBinarySensorEntity] = []
    for description in BINARY_SENSORS:
        if description.key == "session_active":
            entities.append(
                ShufersalSessionActiveBinarySensor(coordinator, entry, description)
            )
        else:
            entities.append(
                ShufersalBinarySensorEntity(coordinator, entry, description)
            )
    async_add_entities(entities)


class ShufersalBinarySensorEntity(
    CoordinatorEntity[ShufersalCoordinator], BinarySensorEntity
):
    """Representation of a Shufersal binary sensor."""

    _attr_has_entity_name = True
    entity_description: ShufersalBinarySensorEntityDescription

    def __init__(
        self,
        coordinator: ShufersalCoordinator,
        entry: ShufersalConfigEntry,
        description: ShufersalBinarySensorEntityDescription,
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
    def is_on(self) -> bool:
        """Return true if the binary sensor is on."""
        if not self.coordinator.data:
            return False
        return self.entity_description.is_on_fn(self.coordinator.data)


class ShufersalSessionActiveBinarySensor(ShufersalBinarySensorEntity):
    """Session-active diagnostic binary sensor that stays available ('off') on auth failures."""

    @property
    def available(self) -> bool:
        """Remain available reporting 'off' when session_active is False even after ConfigEntryAuthFailed."""
        if (
            self.coordinator.data is not None
            and not self.coordinator.data.session_active
        ):
            return True
        return super().available
