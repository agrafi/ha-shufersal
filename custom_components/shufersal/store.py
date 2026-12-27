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
        self._cart_attribution: dict[str, dict[str, Any]] = {}
        self._product_images: dict[str, str] = {}

    @property
    def cart_attribution(self) -> dict[str, dict[str, Any]]:
        """Return a copy of the persisted cart attribution map."""
        return {
            code: {
                "added_by": entry["added_by"],
                "updated_by": list(entry.get("updated_by") or []),
            }
            for code, entry in self._cart_attribution.items()
        }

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
        cart_attribution = raw.get("cart_attribution")
        product_images = raw.get("product_images")
        if isinstance(barcodes, dict):
            self._barcodes = dict(barcodes)
        if isinstance(name_keys, dict):
            self._name_keys = dict(name_keys)
        if isinstance(cart_attribution, dict):
            loaded_attr: dict[str, dict[str, Any]] = {}
            for code, entry in cart_attribution.items():
                if not isinstance(code, str) or not isinstance(entry, dict):
                    continue
                clean_code = code.strip()
                added_by = str(entry.get("added_by") or "").strip()
                if not clean_code or not added_by:
                    continue
                raw_updated = entry.get("updated_by")
                updated_by = (
                    list(
                        dict.fromkeys(
                            str(actor).strip()
                            for actor in raw_updated
                            if isinstance(actor, str)
                            and str(actor).strip()
                            and str(actor).strip() != added_by
                        )
                    )
                    if isinstance(raw_updated, list)
                    else []
                )
                loaded_attr[clean_code] = {
                    "added_by": added_by,
                    "updated_by": updated_by,
                }
            self._cart_attribution = loaded_attr
        if isinstance(product_images, dict):
            self._product_images = {
                str(k).strip(): str(v).strip()
                for k, v in product_images.items()
                if isinstance(k, str)
                and isinstance(v, str)
                and k.strip()
                and v.strip()
            }

    async def async_save(self) -> None:
        """Persist catalog to disk."""
        await self._store.async_save(
            {
                "barcodes": self._barcodes,
                "name_keys": self._name_keys,
                "cart_attribution": self._cart_attribution,
                "product_images": self._product_images,
            }
        )

    def get_cart_attribution(self, product_code: str) -> dict[str, Any] | None:
        """Return attribution dict (`added_by`, `updated_by`) for a cart product code."""
        code = (product_code or "").strip()
        if not code:
            return None
        entry = self._cart_attribution.get(code)
        if not entry:
            return None
        return {
            "added_by": entry.get("added_by"),
            "updated_by": list(entry.get("updated_by") or []),
        }

    def record_cart_actor(
        self, product_code: str, actor_name: str | None, is_new_line: bool = False
    ) -> bool:
        """Record which HA user added or updated a cart line item.

        Never overwrites an existing `added_by` while the item remains in the cart.
        Returns True if the attribution map changed.
        """
        code = (product_code or "").strip()
        actor = (actor_name or "").strip() if isinstance(actor_name, str) else ""
        if not code or not actor:
            return False

        existing = self._cart_attribution.get(code)
        if existing is None or (is_new_line and not existing.get("added_by")) or not existing.get("added_by"):
            self._cart_attribution[code] = {
                "added_by": actor,
                "updated_by": [],
            }
            return True

        added_by = str(existing["added_by"])
        updated_by = list(existing.get("updated_by") or [])
        if actor != added_by and actor not in updated_by:
            updated_by.append(actor)
            self._cart_attribution[code] = {
                "added_by": added_by,
                "updated_by": updated_by,
            }
            return True
        return False

    def prune_cart_attribution(self, active_codes: set[str]) -> bool:
        """Remove attribution entries for products no longer present in the live cart."""
        stale = [code for code in self._cart_attribution if code not in active_codes]
        if not stale:
            return False
        for code in stale:
            self._cart_attribution.pop(code, None)
        return True

    def cache_product_image(self, product_code: str, image_url: str | None) -> bool:
        """Cache a product's sanitized image URL without polluting learned_count/previously_ordered."""
        code = (product_code or "").strip()
        url = (image_url or "").strip() if isinstance(image_url, str) else ""
        if not code or not url:
            return False
        changed = False
        if self._product_images.get(code) != url:
            self._product_images[code] = url
            if len(self._product_images) > 500:
                oldest = next(iter(self._product_images))
                self._product_images.pop(oldest, None)
            changed = True
        for mapping in (self._barcodes, self._name_keys):
            for rec in mapping.values():
                if rec.get("product_code") == code and rec.get("image_url") != url:
                    rec["image_url"] = url
                    changed = True
        return changed

    def get_product_image(self, product_code: str) -> str | None:
        """Return cached image URL for a product code if available."""
        code = (product_code or "").strip()
        if not code:
            return None
        cached = self._product_images.get(code)
        if cached:
            return cached
        learned = self.lookup_product_code(code)
        if learned and learned.get("image_url"):
            return str(learned["image_url"])
        return None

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
                out = dict(item)
                if not out.get("image_url") and code in self._product_images:
                    out["image_url"] = self._product_images[code]
                return out
        for item in self._name_keys.values():
            if item.get("product_code") == code:
                out = dict(item)
                if not out.get("image_url") and code in self._product_images:
                    out["image_url"] = self._product_images[code]
                return out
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
        image_url: str | None = None,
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
        clean_image = (image_url or "").strip() if isinstance(image_url, str) else ""
        resolved_image = clean_image or existing.get("image_url")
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
        if resolved_image:
            record["image_url"] = resolved_image
            if record["product_code"]:
                self._product_images[str(record["product_code"])] = resolved_image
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
                if resolved_image:
                    name_rec["image_url"] = resolved_image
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
        image_url: str | None = None,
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

        clean_image = (image_url or "").strip() if isinstance(image_url, str) else ""
        derived_barcode = (
            normalize_barcode(barcode)
            if barcode
            else barcode_from_shufersal_code(code)
        )
        changed = False
        now = _utc_now_iso()

        if clean_image and self._product_images.get(code) != clean_image:
            self._product_images[code] = clean_image
            if len(self._product_images) > 500:
                oldest = next(iter(self._product_images))
                self._product_images.pop(oldest, None)
            changed = True

        if derived_barcode:
            prev = self._barcodes.get(derived_barcode)
            # Do not overwrite an explicit manual mapping with automated history
            if prev is None or prev.get("source") != "manual" or source == "manual":
                resolved_img = clean_image or (prev.get("image_url") if prev else None)
                if (
                    prev is None
                    or prev.get("product_code") != code
                    or prev.get("product_name") != name
                    or (resolved_img and prev.get("image_url") != resolved_img)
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
                if resolved_img:
                    bc_rec["image_url"] = resolved_img
                self._barcodes[derived_barcode] = bc_rec
            elif clean_image and prev.get("product_code") == code and not prev.get("image_url"):
                prev["image_url"] = clean_image
                changed = True

        name_key = normalize_match_key(name)
        if name_key:
            prev_name = self._name_keys.get(name_key)
            if prev_name is None or prev_name.get("source") != "manual" or source == "manual":
                resolved_name_img = clean_image or (
                    prev_name.get("image_url") if prev_name else None
                )
                if (
                    prev_name is None
                    or prev_name.get("product_code") != code
                    or (resolved_name_img and prev_name.get("image_url") != resolved_name_img)
                ):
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
                if resolved_name_img:
                    nm_rec["image_url"] = resolved_name_img
                self._name_keys[name_key] = nm_rec
            elif (
                clean_image
                and prev_name.get("product_code") == code
                and not prev_name.get("image_url")
            ):
                prev_name["image_url"] = clean_image
                changed = True

        if save and changed:
            await self.async_save()
        return changed
