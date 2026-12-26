"""Button platform for Shufersal Online."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from homeassistant.components.button import ButtonEntity, ButtonEntityDescription
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import ShufersalConfigEntry
from .api import ShufersalAuthError, ShufersalError
from .const import DOMAIN
from .coordinator import ShufersalCoordinator


@dataclass(frozen=True, kw_only=True)
class ShufersalButtonEntityDescription(ButtonEntityDescription):
    """Describes a Shufersal action button."""

    press_fn: Callable[[ShufersalCoordinator], Awaitable[object]]


BUTTONS: tuple[ShufersalButtonEntityDescription, ...] = (
    ShufersalButtonEntityDescription(
        key="sync_shopping_list",
        translation_key="sync_shopping_list",
        press_fn=lambda coord: coord.async_sync_shopping_list(),
    ),
    ShufersalButtonEntityDescription(
        key="refresh_cart",
        translation_key="refresh_cart",
        press_fn=lambda coord: coord.async_request_refresh(),
    ),
    ShufersalButtonEntityDescription(
        key="import_order_history",
        translation_key="import_order_history",
        press_fn=lambda coord: coord.async_import_order_history(),
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ShufersalConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Shufersal button entities."""
    coordinator = entry.runtime_data
    async_add_entities(
        ShufersalButtonEntity(coordinator, entry, description)
        for description in BUTTONS
    )


class ShufersalButtonEntity(
    CoordinatorEntity[ShufersalCoordinator], ButtonEntity
):
    """Representation of a Shufersal Online action button."""

    _attr_has_entity_name = True
    entity_description: ShufersalButtonEntityDescription

    def __init__(
        self,
        coordinator: ShufersalCoordinator,
        entry: ShufersalConfigEntry,
        description: ShufersalButtonEntityDescription,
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

    async def async_press(self) -> None:
        """Execute the button's coordinator action."""
        try:
            await self.entity_description.press_fn(self.coordinator)
        except ShufersalAuthError as err:
            self.coordinator.mark_session_inactive()
            hass = getattr(self, "hass", None) or self.coordinator.hass
            self.coordinator.entry.async_start_reauth(hass)
            raise HomeAssistantError(str(err)) from err
        except ShufersalError as err:
            raise HomeAssistantError(str(err)) from err
