"""Persistent local barcode & product-name catalog backed by HA Store."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .barcode import barcode_from_shufersal_code, normalize_barcode, normalize_match_key
from .const import SELLING_METHOD_BY_UNIT, STORE_KEY_PREFIX, STORE_VERSION


def _utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()


class ShufersalCatalogStore:
    """Stores learned barcode -> product and normalized name -> product mappings."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self._store: Store[dict[str, Any]] = Store(
            hass, STORE_VERSION, f"{STORE_KEY_PREFIX}_{entry_id}"
        )
        self._barcodes: dict[str, dict[str, Any]] = {}
        self._name_keys: dict[str, dict[str, Any]] = {}

    @property
    def learned_count(self) -> int:
        """Return total unique learned barcode and name entries."""
        codes = {
            item["product_code"]
            for item in (*self._barcodes.values(), *self._name_keys.values())
            if item.get("product_code")
        }
        code_less_barcodes = sum(
            1 for item in self._barcodes.values() if not item.get("product_code")
        )
        return len(codes) + code_less_barcodes

    async def async_load(self) -> None:
        """Load persisted catalog from disk."""
        raw = await self._store.async_load()
        if not isinstance(raw, dict):
            return
        barcodes = raw.get("barcodes")
        name_keys = raw.get("name_keys")
        if isinstance(barcodes, dict):
            self._barcodes = dict(barcodes)
        if isinstance(name_keys, dict):
            self._name_keys = dict(name_keys)

    async def async_save(self) -> None:
        """Persist catalog to disk."""
        await self._store.async_save(
            {
                "barcodes": self._barcodes,
                "name_keys": self._name_keys,
            }
        )

    def lookup_barcode(self, barcode: str) -> dict[str, Any] | None:
        """Look up a learned entry by raw or normalized barcode."""
        if not barcode:
            return None
        norm = normalize_barcode(barcode)
        if norm and norm in self._barcodes:
            return dict(self._barcodes[norm])
        stripped = "".join(ch for ch in str(barcode) if ch.isdigit())
        if stripped and stripped in self._barcodes:
            return dict(self._barcodes[stripped])
        return None

    def lookup_name(self, name: str) -> dict[str, Any] | None:
        """Look up a remembered product by word-order-independent normalized name."""
        key = normalize_match_key(name)
        if not key:
            return None
        hit = self._name_keys.get(key)
        return dict(hit) if hit else None

    def lookup_product_code(self, product_code: str) -> dict[str, Any] | None:
        """Look up a learned entry by Shufersal product code."""
        code = (product_code or "").strip()
        if not code:
            return None
        for item in self._barcodes.values():
            if item.get("product_code") == code:
                return dict(item)
        for item in self._name_keys.values():
            if item.get("product_code") == code:
                return dict(item)
        return None

    def is_known_product(
        self, product_code: str, *, barcode: str | None = None
    ) -> bool:
        """Return True if a product code (or matching barcode) exists in the learned catalog."""
        code = (product_code or "").strip()
        if code and self.lookup_product_code(code) is not None:
            return True
        if barcode:
            hit = self.lookup_barcode(barcode)
            if hit is not None:
                hit_code = str(hit.get("product_code") or "").strip()
                if not hit_code or not code or hit_code == code:
                    return True
        return False

    async def async_learn_barcode(
        self,
        barcode: str,
        *,
        product_code: str | None = None,
        product_name: str | None = None,
        brand: str = "",
        price: float | None = None,
        selling_method: str = SELLING_METHOD_BY_UNIT,
        in_stock: bool | None = None,
        source: str = "manual",
        save: bool = True,
    ) -> dict[str, Any]:
        """Store a barcode mapping (and its normalized name mapping if named)."""
        norm = normalize_barcode(barcode) or "".join(
            ch for ch in str(barcode) if ch.isdigit()
        )
        if not norm:
            raise ValueError("Barcode must contain digits")

        existing = self._barcodes.get(norm, {})
        resolved_in_stock = (
            in_stock if in_stock is not None else existing.get("in_stock")
        )
        record: dict[str, Any] = {
            "barcode": norm,
            "product_code": product_code or existing.get("product_code"),
            "product_name": (product_name or existing.get("product_name") or norm).strip(),
            "brand": brand or existing.get("brand", ""),
            "price": price if price is not None else existing.get("price"),
            "selling_method": selling_method
            or existing.get("selling_method", SELLING_METHOD_BY_UNIT),
            "source": source,
            "updated_at": _utc_now_iso(),
        }
        if resolved_in_stock is not None:
            record["in_stock"] = bool(resolved_in_stock)
        self._barcodes[norm] = record

        if record["product_code"] and record["product_name"]:
            name_key = normalize_match_key(record["product_name"])
            if name_key:
                name_rec: dict[str, Any] = {
                    "product_code": record["product_code"],
                    "barcode": norm,
                    "product_name": record["product_name"],
                    "selling_method": record["selling_method"],
                    "source": source,
                    "updated_at": record["updated_at"],
                }
                if resolved_in_stock is not None:
                    name_rec["in_stock"] = bool(resolved_in_stock)
                self._name_keys[name_key] = name_rec

        if save:
            await self.async_save()
        return dict(record)

    async def async_learn_product(
        self,
        product_code: str,
        product_name: str,
        *,
        barcode: str | None = None,
        brand: str = "",
        price: float | None = None,
        selling_method: str = SELLING_METHOD_BY_UNIT,
        in_stock: bool | None = None,
        source: str = "order_history",
        save: bool = True,
    ) -> bool:
        """Learn a product by code, name, and derived/explicit barcode.

        Returns True if a new or enriched mapping was stored.
        """
        code = (product_code or "").strip()
        name = " ".join((product_name or "").split())
        if not code or not name:
            return False

        derived_barcode = (
            normalize_barcode(barcode)
            if barcode
            else barcode_from_shufersal_code(code)
        )
        changed = False
        now = _utc_now_iso()

        if derived_barcode:
            prev = self._barcodes.get(derived_barcode)
            # Do not overwrite an explicit manual mapping with automated history
            if prev is None or prev.get("source") != "manual" or source == "manual":
                if (
                    prev is None
                    or prev.get("product_code") != code
                    or prev.get("product_name") != name
                ):
                    changed = True
                resolved_stock = (
                    in_stock
                    if in_stock is not None
                    else (prev.get("in_stock") if prev else None)
                )
                bc_rec: dict[str, Any] = {
                    "barcode": derived_barcode,
                    "product_code": code,
                    "product_name": name,
                    "brand": brand or (prev.get("brand", "") if prev else ""),
                    "price": price if price is not None else (prev.get("price") if prev else None),
                    "selling_method": selling_method or SELLING_METHOD_BY_UNIT,
                    "source": source,
                    "updated_at": now,
                }
                if resolved_stock is not None:
                    bc_rec["in_stock"] = bool(resolved_stock)
                self._barcodes[derived_barcode] = bc_rec

        name_key = normalize_match_key(name)
        if name_key:
            prev_name = self._name_keys.get(name_key)
            if prev_name is None or prev_name.get("source") != "manual" or source == "manual":
                if prev_name is None or prev_name.get("product_code") != code:
                    changed = True
                resolved_name_stock = (
                    in_stock
                    if in_stock is not None
                    else (prev_name.get("in_stock") if prev_name else None)
                )
                nm_rec: dict[str, Any] = {
                    "product_code": code,
                    "barcode": derived_barcode,
                    "product_name": name,
                    "selling_method": selling_method or SELLING_METHOD_BY_UNIT,
                    "source": source,
                    "updated_at": now,
                }
                if resolved_name_stock is not None:
                    nm_rec["in_stock"] = bool(resolved_name_stock)
                self._name_keys[name_key] = nm_rec

        if save and changed:
            await self.async_save()
        return changed
