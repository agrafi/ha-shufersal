"""Async HTTP client for Shufersal Online's internal SAP Commerce (Hybris) API."""

from __future__ import annotations

from dataclasses import dataclass
import html
import ipaddress
import json
import logging
import re
from typing import Any
from urllib.parse import quote, unquote, urlencode, urljoin, urlparse

import aiohttp
from yarl import URL

from .barcode import (
    barcode_from_shufersal_code,
    normalize_barcode,
    shufersal_sku_candidates,
)

_LOGGER = logging.getLogger(__name__)

DEFAULT_BASE_URL = "https://www.shufersal.co.il"
SITE_PREFIX = "/online/he"
OPENFOODFACTS_URL_TEMPLATE = (
    "https://world.openfoodfacts.org/api/v2/product/{barcode}.json"
    "?fields=product_name,product_name_he,brands,quantity"
)

_DEFAULT_TIMEOUT = aiohttp.ClientTimeout(total=25)
_OFF_TIMEOUT = aiohttp.ClientTimeout(total=5)
_MAX_REDIRECT_HOPS = 5

_DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7",
}

_BLOCK_URL_RE = re.compile(r"captcha|challenge", re.I)
_BLOCK_BODY_RE = re.compile(
    r"g-recaptcha|cf-challenge|px-captcha|Request Rejected", re.I
)
_LOGIN_ERROR_RE = re.compile(r"/login/?\?[^#]*error=true", re.I)
_LOGIN_PATH_RE = re.compile(r"/login(?:/|\?|$)", re.I)

_CSRF_META_RE_1 = re.compile(
    r"""<meta[^>]+name=["']_csrf["'][^>]+content=["']([^"']+)["']""", re.I
)
_CSRF_META_RE_2 = re.compile(
    r"""<meta[^>]+content=["']([^"']+)["'][^>]+name=["']_csrf["']""", re.I
)

_ARTICLE_RE = re.compile(r"<article\b([^>]*)>(.*?)</article>", re.I | re.S)
_ATTR_PRODUCT_CODE_RE = re.compile(r'data-product-code=["\']([^"\']+)["\']', re.I)
_ATTR_ENTRY_NUMBER_RE = re.compile(r'data-entry-number=["\']([^"\']+)["\']', re.I)
_ATTR_ENTRY_QTY_RE = re.compile(r'data-entry-qty=["\']([^"\']+)["\']', re.I)
_PROD_NAME_A_RE = re.compile(
    r'miglog-prod-name[^>]*>.*?<a\b[^>]*>(.*?)</a>', re.I | re.S
)
_PROD_NAME_FALLBACK_RE = re.compile(
    r'miglog-prod-name[^>]*>(.*?)</(?:div|span|p|h\d)>', re.I | re.S
)
_SELLING_METHOD_ATTR_RE = re.compile(
    r'data-miglog-sellingmethod\s*=\s*["\'](BY_[A-Z]+)["\']', re.I
)
_SELLING_METHOD_CLASS_RE = re.compile(r"miglog-sellingmethod-(by_[a-z]+)", re.I)
_LINE_TOTAL_RE = re.compile(r"miglog-prod-totalPrize[^>]*>\s*([\d.,]+)", re.I)
_IMG_TAG_RE = re.compile(r"<img\b([^>]*)>", re.I | re.S)
_IMG_DATA_SRC_RE = re.compile(r'(?:^|\s)data-src\s*=\s*["\']([^"\']+)["\']', re.I)
_IMG_SRC_RE = re.compile(r'(?:^|\s)src\s*=\s*["\']([^"\']+)["\']', re.I)
_HTML_TAG_RE = re.compile(r"<[^>]+>")

_SUMMARY_TOTAL_RE = re.compile(
    r'miglog-cart-summary-totalprice["\']?[^>]*>\s*(?:₪\s*)?([\d.,]+)', re.I
)
_SUMMARY_SAVINGS_RE = re.compile(
    r'סה[”"״]כ חסכת:\s*(?:₪\s*)?(?:שקלים חדשים\s*)?([\d.,]+)'
)
_SUMMARY_COUNT_RE = re.compile(r'id=["\']cartTotalItems["\'][^>]*>\s*(\d+)', re.I)


class ShufersalError(Exception):
    """Base error for Shufersal API client."""


class ShufersalInvalidUrlError(ShufersalError):
    """Raised when the configured base URL is invalid or unsafe."""


class ShufersalAuthError(ShufersalError):
    """Raised when authentication fails or the session expires."""


class ShufersalBlockedError(ShufersalError):
    """Raised when Shufersal WAF / CAPTCHA / rate limit blocks a request."""


class ShufersalConnectionError(ShufersalError):
    """Raised on network or transport failures."""


class ShufersalApiError(ShufersalError):
    """Raised when Shufersal returns an unexpected response or mutation fails verification."""


@dataclass(slots=True)
class ShufersalProduct:
    """Normalized Shufersal product record."""

    code: str
    sku: str
    barcode: str | None
    name: str
    brand: str
    unit_description: str
    selling_method: str
    in_stock: bool
    price: float | None
    price_text: str
    image_url: str | None = None
    previously_ordered: bool = False

    def to_dict(self) -> dict[str, Any]:
        """Return the service-contract dictionary representation."""
        return {
            "code": self.code,
            "sku": self.sku,
            "barcode": self.barcode,
            "name": self.name,
            "brand": self.brand,
            "unit_description": self.unit_description,
            "selling_method": self.selling_method,
            "in_stock": self.in_stock,
            "price": self.price,
            "price_text": self.price_text,
            "image_url": self.image_url,
            "previously_ordered": self.previously_ordered,
        }


@dataclass(slots=True)
class CartLine:
    """A single line item in the Shufersal mini-cart."""

    entry_number: int
    product_code: str
    barcode: str | None
    name: str
    quantity: int
    raw_quantity: float
    selling_method: str
    line_total: float | None
    image_url: str | None = None

    def to_dict(self) -> dict[str, Any]:
        """Return a serializable summary dictionary."""
        return {
            "entry_number": self.entry_number,
            "product_code": self.product_code,
            "barcode": self.barcode,
            "name": self.name,
            "quantity": self.quantity,
            "selling_method": self.selling_method,
            "line_total": self.line_total,
            "image_url": self.image_url,
        }


ShufersalCartLine = CartLine


@dataclass(slots=True)
class CartSummary:
    """Totals parsed from the Shufersal cart summary fragment."""

    to_pay: float | None = None
    savings: float | None = None
    item_count: int = 0


@dataclass(slots=True)
class OrderSummary:
    """High-level summary of a Shufersal order (PII/address-free)."""

    code: str
    status: str
    status_text: str
    delivery_date: str | None = None
    total_price: float | None = None
    is_active: bool = False


@dataclass(slots=True)
class OrderEntry:
    """A purchased item extracted from a Shufersal order detail response."""

    product_code: str
    barcode: str | None
    name: str
    quantity: float
    selling_method: str
    in_stock: bool
    image_url: str | None = None


@dataclass(slots=True)
class DeliverySlot:
    """A Shufersal home delivery timeslot."""

    date: str | None = None
    from_hour: str | None = None
    to_hour: str | None = None
    display: str | None = None
    available: bool = True


@dataclass(slots=True)
class WishlistInfo:
    """Saved shopping list metadata."""

    list_id: str
    name: str
    item_count: int = 0


def normalize_base_url(raw_url: str, *, allow_private: bool = False) -> str:
    """Validate and normalize a Shufersal origin URL.

    Enforces public HTTPS origin without credentials, paths, query strings,
    fragments, localhost, or private IP literals (unless `allow_private=True`
    is explicitly passed by local unit tests).
    """
    if not raw_url or not isinstance(raw_url, str):
        raise ShufersalInvalidUrlError("Base URL must be a non-empty string")
    cleaned = raw_url.strip()
    if any(ch in cleaned for ch in ("\r", "\n", "\x00", " ")):
        raise ShufersalInvalidUrlError("Base URL contains invalid characters")

    parsed = urlparse(cleaned)
    scheme = (parsed.scheme or "").lower()
    if not allow_private:
        if scheme != "https":
            raise ShufersalInvalidUrlError("Base URL must use https://")
    elif scheme not in ("http", "https"):
        raise ShufersalInvalidUrlError("Base URL must use http:// or https://")

    if parsed.username is not None or parsed.password is not None:
        raise ShufersalInvalidUrlError("Base URL must not contain credentials")
    if parsed.path not in ("", "/"):
        raise ShufersalInvalidUrlError("Base URL must not contain a path")
    if parsed.query or parsed.fragment or parsed.params:
        raise ShufersalInvalidUrlError("Base URL must not contain query or fragment")

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise ShufersalInvalidUrlError("Base URL must include a hostname")

    if not allow_private:
        if hostname in ("localhost",) or hostname.endswith(
            (".localhost", ".local", ".internal")
        ):
            raise ShufersalInvalidUrlError("Private or local hostnames are not allowed")
        try:
            ip = ipaddress.ip_address(hostname)
        except ValueError:
            ip = None
        if ip is not None and not ip.is_global:
            raise ShufersalInvalidUrlError("Private or non-global IP addresses are not allowed")

    try:
        port = parsed.port
    except ValueError as err:
        raise ShufersalInvalidUrlError("Invalid port in base URL") from err

    host_part = f"[{hostname}]" if ":" in hostname else hostname
    if port is not None and not (
        (scheme == "https" and port == 443) or (scheme == "http" and port == 80)
    ):
        return f"{scheme}://{host_part}:{port}"
    return f"{scheme}://{host_part}"


def _parse_number(raw: str | None) -> float | None:
    if raw is None:
        return None
    cleaned = raw.strip().replace(",", "")
    if not cleaned:
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def _has_control_chars(value: str) -> bool:
    """Return True if value contains CR, LF, or NUL control characters."""
    return any(ch in value for ch in ("\r", "\n", "\x00"))


def _origin_tuple(parsed: Any) -> tuple[str, str, int | None] | None:
    """Return normalized (scheme, hostname, effective_port) if no credentials are present."""
    if parsed.username is not None or parsed.password is not None:
        return None
    scheme = (parsed.scheme or "").lower()
    hostname = (parsed.hostname or "").strip().lower()
    if not scheme or not hostname:
        return None
    try:
        port = parsed.port
    except ValueError:
        return None
    if port is None:
        if scheme == "https":
            port = 443
        elif scheme == "http":
            port = 80
    return (scheme, hostname, port)


def _looks_like_cart_html(html_text: str) -> bool:
    """Return True if an HTML response contains expected Shufersal cart/mini-cart markup."""
    if not html_text:
        return False
    lowered = html_text.lower()
    return any(
        marker in lowered
        for marker in ("miglog", "minicart", "cart-summary", "carttotalitems")
    )


def parse_csrf_meta(html_text: str) -> str | None:
    """Extract `<meta name="_csrf" content="...">` from login/page HTML."""
    if not html_text:
        return None
    match = _CSRF_META_RE_1.search(html_text) or _CSRF_META_RE_2.search(html_text)
    if not match:
        return None
    token = html.unescape(match.group(1)).strip()
    if not token or _has_control_chars(token):
        return None
    return token


def parse_cart_lines(html_text: str) -> list[CartLine]:
    """Parse Shufersal mini-cart HTML into structured CartLine objects."""
    if not html_text:
        return []
    lines: list[CartLine] = []
    for match in _ARTICLE_RE.finditer(html_text):
        attrs, inner = match.group(1), match.group(2)
        code_m = _ATTR_PRODUCT_CODE_RE.search(attrs)
        entry_m = _ATTR_ENTRY_NUMBER_RE.search(attrs)
        qty_m = _ATTR_ENTRY_QTY_RE.search(attrs)
        if not (code_m and entry_m and qty_m):
            continue

        product_code = html.unescape(code_m.group(1)).strip()
        try:
            entry_number = int(entry_m.group(1).strip())
        except ValueError:
            continue
        raw_qty = _parse_number(qty_m.group(1))
        if raw_qty is None:
            continue

        name_m = _PROD_NAME_A_RE.search(inner) or _PROD_NAME_FALLBACK_RE.search(inner)
        if name_m:
            raw_name = _HTML_TAG_RE.sub("", name_m.group(1))
            name = " ".join(html.unescape(raw_name).split())
        else:
            name = product_code

        combined = f"{attrs} {inner}"
        method_m = _SELLING_METHOD_ATTR_RE.search(
            combined
        ) or _SELLING_METHOD_CLASS_RE.search(combined)
        selling_method = method_m.group(1).upper() if method_m else "BY_UNIT"

        total_m = _LINE_TOTAL_RE.search(inner)
        line_total = _parse_number(total_m.group(1)) if total_m else None

        image_url: str | None = None
        for img_m in _IMG_TAG_RE.finditer(inner):
            img_attrs = img_m.group(1)
            for attr_re in (_IMG_DATA_SRC_RE, _IMG_SRC_RE):
                src_m = attr_re.search(img_attrs)
                if src_m:
                    candidate = _sanitize_image_url(src_m.group(1))
                    if candidate:
                        image_url = candidate
                        break
            if image_url:
                break

        lines.append(
            CartLine(
                entry_number=entry_number,
                product_code=product_code,
                barcode=barcode_from_shufersal_code(product_code),
                name=name,
                quantity=max(0, int(round(raw_qty))),
                raw_quantity=raw_qty,
                selling_method=selling_method,
                line_total=line_total,
                image_url=image_url,
            )
        )
    return lines


def parse_cart_summary(html_text: str) -> CartSummary:
    """Parse Shufersal `/cart/cartsummary` HTML fragment."""
    if not html_text:
        return CartSummary()
    total_m = _SUMMARY_TOTAL_RE.search(html_text)
    savings_m = _SUMMARY_SAVINGS_RE.search(html_text)
    count_m = _SUMMARY_COUNT_RE.search(html_text)
    return CartSummary(
        to_pay=_parse_number(total_m.group(1)) if total_m else None,
        savings=_parse_number(savings_m.group(1)) if savings_m else None,
        item_count=int(count_m.group(1)) if count_m else 0,
    )


_IMAGE_FORMAT_PRIORITY = ("product", "thumbnail", "small", "medium", "zoom")


def _sanitize_image_url(raw: Any) -> str | None:
    """Validate and normalize a product image URL to a safe https:// URL."""
    if not isinstance(raw, str):
        return None
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in raw):
        return None
    cleaned = html.unescape(raw).strip()
    if not cleaned or any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in cleaned):
        return None
    if cleaned.startswith("/"):
        if cleaned.startswith(("//", "/\\")) or cleaned == "/":
            return None
        cleaned = urljoin(DEFAULT_BASE_URL, cleaned)
    parsed = urlparse(cleaned)
    if (parsed.scheme or "").lower() != "https":
        return None
    if parsed.username is not None or parsed.password is not None:
        return None
    if not parsed.hostname:
        return None
    if cleaned[:8].lower() == "https://":
        cleaned = "https://" + cleaned[8:]
    return cleaned


def _extract_image_url(item: dict[str, Any]) -> str | None:
    """Extract a sanitized https:// image URL from a Shufersal Hybris product dict."""
    raw_images = item.get("images")
    if isinstance(raw_images, list):
        best_by_format: dict[str, tuple[int, str]] = {}
        first_valid: str | None = None
        for entry in raw_images:
            if not isinstance(entry, dict):
                continue
            url = _sanitize_image_url(entry.get("url"))
            if not url:
                continue
            if first_valid is None:
                first_valid = url
            fmt = str(entry.get("format") or "").strip().lower()
            if fmt:
                img_type = str(entry.get("imageType") or "").strip().upper()
                type_rank = 0 if img_type == "PRIMARY" else 1
                prev = best_by_format.get(fmt)
                if prev is None or type_rank < prev[0]:
                    best_by_format[fmt] = (type_rank, url)
        for preferred in _IMAGE_FORMAT_PRIORITY:
            if preferred in best_by_format:
                return best_by_format[preferred][1]
        if first_valid is not None:
            return first_valid

    for key in ("imageUrl", "thumbnailUrl", "image"):
        val = item.get(key)
        if isinstance(val, dict):
            url = _sanitize_image_url(val.get("url"))
        else:
            url = _sanitize_image_url(val)
        if url:
            return url
    return None


def parse_search_results(payload: Any) -> list[ShufersalProduct]:
    """Parse `/online/he/search/results` JSON payload into ShufersalProduct records."""
    if not isinstance(payload, dict):
        return []
    raw_results = payload.get("results")
    if not isinstance(raw_results, list):
        return []

    products: list[ShufersalProduct] = []
    for item in raw_results:
        if not isinstance(item, dict):
            continue
        code = str(item.get("code") or "").strip()
        if not code:
            continue
        sku = str(item.get("sku") or "").strip()
        if not sku:
            sku = code[2:] if code.upper().startswith("P_") else code

        barcode = barcode_from_shufersal_code(code) or normalize_barcode(sku)
        name = " ".join(html.unescape(str(item.get("name") or "")).split())
        brand = " ".join(html.unescape(str(item.get("brandName") or "")).split())
        unit_desc = " ".join(
            html.unescape(str(item.get("unitDescription") or "")).split()
        )

        sm_obj = item.get("sellingMethod")
        if isinstance(sm_obj, dict):
            selling_method = str(sm_obj.get("code") or "BY_UNIT").upper()
        elif isinstance(sm_obj, str) and sm_obj:
            selling_method = sm_obj.upper()
        else:
            selling_method = "BY_UNIT"

        stock_obj = item.get("stock")
        in_stock = True
        if isinstance(stock_obj, dict):
            status_obj = stock_obj.get("stockLevelStatus")
            if isinstance(status_obj, dict):
                status_code = str(status_obj.get("code") or "")
                in_stock = status_code.lower() == "instock"
            elif isinstance(status_obj, str):
                in_stock = status_obj.lower() == "instock"

        price_obj = item.get("price")
        price_val: float | None = None
        price_text = ""
        if isinstance(price_obj, dict):
            raw_val = price_obj.get("value")
            if raw_val is not None:
                try:
                    price_val = float(raw_val)
                except (TypeError, ValueError):
                    price_val = None
            price_text = str(price_obj.get("formattedValue") or "").strip()
            if not price_text and price_val is not None:
                price_text = f"₪{price_val:.2f}"

        products.append(
            ShufersalProduct(
                code=code,
                sku=sku,
                barcode=barcode,
                name=name or code,
                brand=brand,
                unit_description=unit_desc,
                selling_method=selling_method,
                in_stock=in_stock,
                price=price_val,
                price_text=price_text,
                image_url=_extract_image_url(item),
            )
        )
    return products


def parse_cookie_header(cookie_header: str) -> dict[str, str]:
    """Parse a raw `Cookie:` header string into a `{name: value}` dictionary."""
    cookies: dict[str, str] = {}
    if not cookie_header:
        return cookies
    cleaned = cookie_header.strip()
    if cleaned.lower().startswith("cookie:"):
        cleaned = cleaned[7:].strip()
    for part in cleaned.split(";"):
        chunk = part.strip()
        if not chunk or "=" not in chunk:
            continue
        name, value = chunk.split("=", 1)
        name = name.strip()
        value = value.strip()
        if (
            name
            and not any(c in name for c in ("\r", "\n", "\x00", " "))
            and not _has_control_chars(value)
        ):
            cookies[name] = value
    return cookies


def _check_blocked(status: int, url: str, body_text: str) -> None:
    """Fail-closed WAF / CAPTCHA / rate-limit detector. Never retries."""
    if status in (403, 429):
        raise ShufersalBlockedError(f"Shufersal blocked request (HTTP {status})")
    if _BLOCK_URL_RE.search(url or ""):
        raise ShufersalBlockedError("Shufersal redirected to CAPTCHA or challenge page")
    if body_text and _BLOCK_BODY_RE.search(body_text[:4096]):
        raise ShufersalBlockedError("Shufersal returned a WAF or CAPTCHA challenge")


class ShufersalApiClient:
    """Async client for Shufersal Online's internal SAP Commerce endpoints."""

    def __init__(
        self,
        session: aiohttp.ClientSession,
        *,
        username: str | None = None,
        password: str | None = None,
        cookie_header: str | None = None,
        base_url: str = DEFAULT_BASE_URL,
        owns_session: bool = False,
        allow_private_url: bool = False,
        openfoodfacts_url_template: str = OPENFOODFACTS_URL_TEMPLATE,
    ) -> None:
        self._session = session
        self._username = (username or "").strip() or None
        self._password = password or None
        self._cookie_header = (cookie_header or "").strip() or None
        self._base_url = normalize_base_url(base_url, allow_private=allow_private_url)
        self._owns_session = owns_session
        self._allow_private_url = allow_private_url
        self._off_url_template = openfoodfacts_url_template
        self._csrf_token: str | None = None
        self._cookies_loaded = False

        if self._cookie_header:
            self._load_cookie_header(self._cookie_header)

    @property
    def base_url(self) -> str:
        """Return the normalized base URL."""
        return self._base_url

    @property
    def auth_method(self) -> str:
        """Return the active auth method ('cookies' or 'credentials')."""
        return "cookies" if self._cookie_header and not self._password else "credentials"

    def _load_cookie_header(self, header: str) -> None:
        cookies = parse_cookie_header(header)
        if cookies:
            self._session.cookie_jar.update_cookies(
                cookies, response_url=URL(self._base_url)
            )
            if "XSRF-TOKEN" in cookies:
                token = unquote(cookies["XSRF-TOKEN"]).strip()
                if token and not _has_control_chars(token):
                    self._csrf_token = token
        self._cookies_loaded = True

    def _endpoint(self, path: str) -> str:
        if not path.startswith("/"):
            path = f"/{path}"
        return f"{self._base_url}{SITE_PREFIX}{path}"

    def _get_csrf_token(self) -> str | None:
        """Read `XSRF-TOKEN` from the cookie jar, falling back to cached `<meta name="_csrf">`."""
        jar_cookies = self._session.cookie_jar.filter_cookies(URL(self._endpoint("/")))
        xsrf = jar_cookies.get("XSRF-TOKEN")
        if xsrf and xsrf.value:
            token = unquote(xsrf.value).strip()
            if token and not _has_control_chars(token):
                self._csrf_token = token
                return token
        if self._csrf_token and _has_control_chars(self._csrf_token):
            return None
        return self._csrf_token

    async def _request(
        self,
        method: str,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        data: Any = None,
        json_body: Any = None,
        login_flow: bool = False,
        timeout: aiohttp.ClientTimeout = _DEFAULT_TIMEOUT,
    ) -> tuple[int, str, str]:
        """Execute an HTTP request with manual redirect handling and fail-closed WAF detection."""
        req_headers = dict(_DEFAULT_HEADERS)
        if headers:
            req_headers.update(headers)

        current_method = method.upper()
        current_url = url
        current_data = data
        current_json = json_body
        base_origin = _origin_tuple(urlparse(self._base_url))

        for _hop in range(_MAX_REDIRECT_HOPS + 1):
            try:
                async with self._session.request(
                    current_method,
                    current_url,
                    headers=req_headers,
                    data=current_data,
                    json=current_json,
                    allow_redirects=False,
                    timeout=timeout,
                ) as resp:
                    status = resp.status
                    resp_url = str(resp.url)
                    location = resp.headers.get("Location")
                    body_text = await resp.text(errors="replace")
            except (aiohttp.ClientError, TimeoutError) as err:
                raise ShufersalConnectionError(
                    f"Network error contacting Shufersal: {err}"
                ) from err

            _check_blocked(status, resp_url, body_text)

            if status == 401:
                raise ShufersalAuthError(
                    "Shufersal authentication expired or unauthorized (HTTP 401)"
                )

            if status in (301, 302, 303, 307, 308) and location:
                next_url = urljoin(resp_url, location)
                _check_blocked(status, next_url, "")

                if _LOGIN_ERROR_RE.search(next_url):
                    raise ShufersalAuthError("Shufersal rejected login credentials")
                if not login_flow and _LOGIN_PATH_RE.search(urlparse(next_url).path):
                    raise ShufersalAuthError(
                        "Shufersal session expired (redirected to login)"
                    )

                next_origin = _origin_tuple(urlparse(next_url))
                if next_origin is None or next_origin != base_origin:
                    raise ShufersalApiError(
                        "Blocked unexpected cross-origin redirect from Shufersal"
                    )

                current_url = next_url
                if status in (301, 302, 303) and current_method != "GET":
                    current_method = "GET"
                    current_data = None
                    current_json = None
                    req_headers.pop("Content-Type", None)
                continue

            if not login_flow and _LOGIN_PATH_RE.search(urlparse(resp_url).path):
                raise ShufersalAuthError("Shufersal session is signed out")

            # Refresh cached CSRF token if a page contains meta _csrf
            if "<meta" in body_text and "_csrf" in body_text:
                meta_token = parse_csrf_meta(body_text)
                if meta_token:
                    self._csrf_token = meta_token

            return status, resp_url, body_text

        raise ShufersalApiError("Too many redirects from Shufersal")

    async def _post_with_csrf_retry(
        self,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        json_body: Any = None,
        form_builder: Any = None,
    ) -> tuple[int, str, str]:
        """POST with CSRF token, retrying ONCE on HTTP 405 after refreshing XSRF-TOKEN."""
        token = self._get_csrf_token()
        if not token:
            await self._refresh_csrf_token()
            token = self._get_csrf_token() or ""

        for attempt in range(2):
            req_headers = {
                "X-Requested-With": "XMLHttpRequest",
                "Origin": self._base_url,
                "Referer": self._endpoint("/A"),
            }
            if headers:
                req_headers.update(headers)
            if token and form_builder is None:
                req_headers["csrftoken"] = token

            form_data = form_builder(token) if form_builder is not None else None
            status, final_url, body = await self._request(
                "POST",
                url,
                headers=req_headers,
                data=form_data,
                json_body=json_body,
            )
            if status == 405 and attempt == 0:
                _LOGGER.debug(
                    "Shufersal returned 405 on POST; refreshing XSRF-TOKEN and retrying once"
                )
                await self._refresh_csrf_token()
                token = self._get_csrf_token() or ""
                continue
            return status, final_url, body

        raise ShufersalApiError("POST failed after CSRF refresh")

    async def _refresh_csrf_token(self) -> None:
        """Refresh CSRF token from `XSRF-TOKEN` cookie and `<meta name="_csrf">` on `/A`."""
        await self._request(
            "GET",
            self._endpoint("/timeSlot/preselection/getSelectedTimeslot"),
            headers={"Accept": "application/json, text/plain, */*"},
        )
        if not self._get_csrf_token():
            await self._request(
                "GET",
                self._endpoint("/A"),
                headers={"Accept": "text/html, */*"},
            )

    async def async_check_signed_in(self) -> bool:
        """Probe `/checkout/address/list` to verify an active session.

        NEVER stores or logs addresses returned by the probe.
        """
        try:
            status, _url, body = await self._request(
                "GET",
                self._endpoint("/checkout/address/list"),
                headers={"Accept": "application/json"},
            )
        except ShufersalAuthError:
            return False

        if status != 200:
            return False
        try:
            payload = json.loads(body)
        except ValueError:
            return False
        # Verify non-empty list and immediately discard contents
        return isinstance(payload, list) and len(payload) > 0

    async def async_login(self, *, force: bool = False) -> bool:
        """Authenticate using either browser cookies or email/password credentials."""
        if self._cookie_header and not self._password:
            if not self._cookies_loaded:
                self._load_cookie_header(self._cookie_header)
            if await self.async_check_signed_in():
                return True
            raise ShufersalAuthError(
                "Shufersal browser cookie session is invalid or expired"
            )

        if not force and await self.async_check_signed_in():
            return True

        if not self._username or not self._password:
            raise ShufersalAuthError("Shufersal credentials are missing")

        # Step 1: Fetch login page to extract CSRF meta token and initial session cookie
        status, _url, login_html = await self._request(
            "GET",
            self._endpoint("/login"),
            headers={"Accept": "text/html,application/xhtml+xml"},
            login_flow=True,
        )
        if status != 200:
            raise ShufersalAuthError(
                f"Failed to load Shufersal login page (HTTP {status})"
            )

        csrf = parse_csrf_meta(login_html) or self._get_csrf_token()
        if not csrf:
            raise ShufersalAuthError(
                "Could not extract CSRF token from Shufersal login page"
            )
        self._csrf_token = csrf

        # Step 2: Submit Spring Security form login (manual redirect loop preserves cookies)
        form_body = urlencode(
            [
                ("fail_url", "/login/?error=true"),
                ("j_username", self._username),
                ("j_password", self._password),
                ("remember-me", "True"),
                ("CSRFToken", csrf),
            ]
        )
        status, final_url, _body = await self._request(
            "POST",
            self._endpoint("/j_spring_security_check"),
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Origin": self._base_url,
                "Referer": self._endpoint("/login"),
            },
            data=form_body,
            login_flow=True,
        )
        if _LOGIN_ERROR_RE.search(final_url) or _LOGIN_PATH_RE.search(
            urlparse(final_url).path
        ):
            raise ShufersalAuthError("Invalid Shufersal email or password")

        # Step 3: Confirm signed-in state via address list probe (without storing PII)
        if not await self.async_check_signed_in():
            raise ShufersalAuthError(
                "Shufersal login did not establish an authenticated session"
            )
        return True

    async def async_search_products(
        self, query: str, limit: int = 20
    ) -> list[ShufersalProduct]:
        """Search the Shufersal catalog. Strips `:` from user queries first."""
        clean_query = " ".join((query or "").replace(":", " ").split())
        if not clean_query:
            return []
        clamped_limit = max(1, min(40, int(limit)))
        encoded_q = quote(f"{clean_query}:relevance", safe="")
        url = self._endpoint(f"/search/results?q={encoded_q}&limit={clamped_limit}")
        status, _final_url, body = await self._request(
            "GET",
            url,
            headers={"Accept": "application/json"},
        )
        if status != 200:
            raise ShufersalApiError(f"Shufersal search failed (HTTP {status})")
        try:
            payload = json.loads(body)
        except ValueError as err:
            raise ShufersalApiError("Invalid JSON from Shufersal search") from err
        return parse_search_results(payload)

    async def async_find_by_sku(self, barcode: str) -> ShufersalProduct | None:
        """Resolve a barcode via Shufersal SKU search candidates."""
        normalized = normalize_barcode(barcode)
        candidates = shufersal_sku_candidates(barcode)
        if not candidates:
            return None

        for cand in candidates:
            results = await self.async_search_products(cand, limit=5)
            if not results:
                continue
            expected_codes = {f"P_{cand}", cand}
            for product in results:
                if (
                    (normalized and product.barcode == normalized)
                    or product.code in expected_codes
                    or product.sku == cand
                    or (
                        normalized
                        and barcode_from_shufersal_code(product.code) == normalized
                    )
                ):
                    return product
        return None

    async def async_get_cart_lines(self) -> list[CartLine]:
        """Fetch and parse the current mini-cart HTML."""
        status, _url, body = await self._request(
            "GET",
            self._endpoint("/cart/load?restoreCart=true"),
            headers={"Accept": "text/html, */*"},
        )
        if status != 200:
            raise ShufersalApiError(f"Failed to load Shufersal cart (HTTP {status})")
        return parse_cart_lines(body)

    async def async_get_cart_summary(self) -> CartSummary:
        """Fetch and parse the Shufersal cart summary fragment."""
        status, _url, body = await self._request(
            "GET",
            self._endpoint("/cart/cartsummary"),
            headers={"Accept": "text/html, */*"},
        )
        if status != 200:
            raise ShufersalApiError(
                f"Failed to load Shufersal cart summary (HTTP {status})"
            )
        return parse_cart_summary(body)

    async def async_add_bulk(self, items: list[tuple[str, int]]) -> list[CartLine]:
        """Add one or more BY_UNIT products to the cart and verify the returned HTML."""
        if not items:
            return await self.async_get_cart_lines()

        payload = [
            {
                "productCode": code,
                "quantity": int(qty),
                "frontQuantity": int(qty),
                "sellingMethod": "BY_UNIT",
                "comment": "",
                "longTail": False,
            }
            for code, qty in items
        ]
        url = self._endpoint(
            "/cart/addGrid?cartContext%5BopenFrom%5D=LIST"
            "&cartContext%5BrecommendationType%5D=REGULAR"
        )
        status, _final_url, body = await self._post_with_csrf_retry(
            url,
            headers={
                "Content-Type": "application/json",
                "Accept": "text/html, */*",
            },
            json_body=payload,
        )
        if status != 200:
            raise ShufersalApiError(
                f"Failed to add items to Shufersal cart (HTTP {status})"
            )

        lines = parse_cart_lines(body)
        if not lines:
            lines = await self.async_get_cart_lines()

        by_code = {line.product_code: line for line in lines}
        missing = [
            code
            for code, qty in items
            if (by_code.get(code) is None or by_code[code].quantity < int(qty))
        ]
        if missing:
            # Refresh `<meta name="_csrf">` from `/A` and retry once (Hybris POSTs can
            # silently return HTTP 200 without mutating when CSRFToken is stale after idle).
            await self._request(
                "GET",
                self._endpoint("/A"),
                headers={"Accept": "text/html, */*"},
            )
            fresh_token = self._csrf_token or self._get_csrf_token() or ""
            retry_headers = {
                "X-Requested-With": "XMLHttpRequest",
                "Origin": self._base_url,
                "Referer": self._endpoint("/A"),
                "Content-Type": "application/json",
                "Accept": "text/html, */*",
            }
            if fresh_token:
                retry_headers["csrftoken"] = fresh_token
            retry_status, _retry_url, retry_body = await self._request(
                "POST",
                url,
                headers=retry_headers,
                json_body=payload,
            )
            if retry_status == 200:
                lines = parse_cart_lines(retry_body)
                if not lines:
                    lines = await self.async_get_cart_lines()
                by_code = {line.product_code: line for line in lines}

        for code, qty in items:
            line = by_code.get(code)
            if line is None or line.quantity < int(qty):
                raise ShufersalApiError(
                    f"Shufersal cart verification failed after adding {code}"
                )
        return lines

    async def async_set_quantity(
        self, product_code: str, quantity: int
    ) -> list[CartLine]:
        """Update or remove a cart item, always reading fresh entry numbers first."""
        target_qty = max(0, int(quantity))
        current_lines = await self.async_get_cart_lines()
        match = next(
            (line for line in current_lines if line.product_code == product_code), None
        )

        if match is None:
            if target_qty <= 0:
                return current_lines
            return await self.async_add_bulk([(product_code, target_qty)])

        if target_qty > 0:
            ordered_params = [
                ("entryNumber", str(match.entry_number)),
                ("qty", str(target_qty)),
                ("sellingMethod", "BY_UNIT"),
                ("comment", ""),
                ("cartContext[openFrom]", "CART"),
                ("cartContext[recommendationType]", "REGULAR"),
            ]
        else:
            ordered_params = [
                ("entryNumber", str(match.entry_number)),
                ("qty", "0"),
                ("sellingMethod", ""),
                ("cartContext[openFrom]", "CART"),
                ("cartContext[recommendationType]", "REGULAR"),
                ("cartContext[action]", "remove"),
            ]

        query = urlencode(ordered_params)
        url = self._endpoint(f"/cart/update?{query}")

        def _build_form(csrf_token: str) -> str:
            return urlencode(
                [("quantity", str(target_qty)), ("CSRFToken", csrf_token)]
            )

        status, _final_url, body = await self._post_with_csrf_retry(
            url,
            headers={
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "Accept": "*/*",
            },
            form_builder=_build_form,
        )
        if status != 200:
            raise ShufersalApiError(
                f"Failed to update Shufersal cart item {product_code} (HTTP {status})"
            )

        updated_lines = parse_cart_lines(body)
        if not updated_lines:
            if target_qty > 0:
                updated_lines = await self.async_get_cart_lines()
            elif len(current_lines) > 1 or not _looks_like_cart_html(body):
                updated_lines = await self.async_get_cart_lines()

        updated_match = next(
            (line for line in updated_lines if line.product_code == product_code), None
        )
        verified = (
            updated_match is None
            if target_qty <= 0
            else (updated_match is not None and updated_match.quantity == target_qty)
        )
        if not verified:
            # Refresh `<meta name="_csrf">` from `/A` and retry once (form POSTs on Hybris
            # can silently return 200 without mutating if CSRFToken was stale).
            await self._request(
                "GET",
                self._endpoint("/A"),
                headers={"Accept": "text/html, */*"},
            )
            fresh_token = self._csrf_token or self._get_csrf_token() or ""
            retry_status, _retry_url, retry_body = await self._request(
                "POST",
                url,
                headers={
                    "X-Requested-With": "XMLHttpRequest",
                    "Origin": self._base_url,
                    "Referer": self._endpoint("/A"),
                    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                    "Accept": "*/*",
                },
                data=_build_form(fresh_token),
            )
            if retry_status == 200:
                updated_lines = parse_cart_lines(retry_body)
                if not updated_lines and (
                    target_qty > 0
                    or len(current_lines) > 1
                    or not _looks_like_cart_html(retry_body)
                ):
                    updated_lines = await self.async_get_cart_lines()
                updated_match = next(
                    (line for line in updated_lines if line.product_code == product_code),
                    None,
                )
        if target_qty <= 0:
            if updated_match is not None:
                raise ShufersalApiError(
                    f"Shufersal cart verification failed: {product_code} was not removed"
                )
        else:
            if updated_match is None or updated_match.quantity != target_qty:
                raise ShufersalApiError(
                    f"Shufersal cart verification failed for {product_code} "
                    f"(expected qty={target_qty})"
                )
        return updated_lines

    async def async_get_orders(
        self,
    ) -> tuple[list[OrderSummary], list[OrderSummary]]:
        """Fetch active and closed order summaries (address/PII fields ignored)."""
        status, _url, body = await self._request(
            "GET",
            self._endpoint("/my-account/orders"),
            headers={"Accept": "application/json"},
        )
        if status != 200:
            raise ShufersalApiError(f"Failed to load orders (HTTP {status})")
        try:
            payload = json.loads(body)
        except ValueError as err:
            raise ShufersalApiError("Invalid JSON from orders endpoint") from err
        if not isinstance(payload, dict):
            raise ShufersalApiError("Unexpected JSON payload from orders endpoint")

        def _parse_order_list(raw: Any, *, is_active: bool) -> list[OrderSummary]:
            if not isinstance(raw, list):
                return []
            out: list[OrderSummary] = []
            for item in raw:
                if not isinstance(item, dict):
                    continue
                code = str(item.get("code") or "").strip()
                if not code:
                    continue
                status_raw = item.get("status")
                if isinstance(status_raw, dict):
                    st_code = str(status_raw.get("code") or "")
                    st_text = str(
                        status_raw.get("name")
                        or item.get("statusDisplay")
                        or st_code
                    )
                else:
                    st_code = str(status_raw or "")
                    st_text = str(item.get("statusDisplay") or st_code or "active")

                total_obj = item.get("total") or item.get("totalPrice")
                total_val: float | None = None
                if isinstance(total_obj, dict) and total_obj.get("value") is not None:
                    total_val = _parse_number(str(total_obj.get("value")))
                elif isinstance(total_obj, (int, float)):
                    total_val = float(total_obj)

                delivery_date = (
                    item.get("deliveryDate")
                    or item.get("formattedDeliveryDate")
                    or item.get("placed")
                )
                out.append(
                    OrderSummary(
                        code=code,
                        status=st_code,
                        status_text=st_text,
                        delivery_date=str(delivery_date) if delivery_date else None,
                        total_price=total_val,
                        is_active=is_active,
                    )
                )
            return out

        active = _parse_order_list(payload.get("activeOrders"), is_active=True)
        closed = _parse_order_list(payload.get("closedOrders"), is_active=False)
        return active, closed

    async def async_get_order_detail(self, order_code: str) -> list[OrderEntry]:
        """Fetch product entries for an order, skipping delivery fee items."""
        safe_code = quote(str(order_code).strip(), safe="")
        status, _url, body = await self._request(
            "GET",
            self._endpoint(f"/my-account/orders/{safe_code}"),
            headers={"Accept": "application/json"},
        )
        if status != 200:
            raise ShufersalApiError(
                f"Failed to load order {order_code} (HTTP {status})"
            )
        try:
            payload = json.loads(body)
        except ValueError as err:
            raise ShufersalApiError("Invalid JSON from order detail endpoint") from err

        raw_entries = payload.get("entries") if isinstance(payload, dict) else None
        if not isinstance(raw_entries, list):
            return []

        entries: list[OrderEntry] = []
        for entry in raw_entries:
            if not isinstance(entry, dict):
                continue
            prod = entry.get("product")
            if not isinstance(prod, dict):
                continue
            if prod.get("deliveryItem") is True:
                continue
            code = str(prod.get("code") or "").strip()
            if not code:
                continue
            name = " ".join(html.unescape(str(prod.get("name") or code)).split())
            sm = prod.get("sellingMethod")
            selling_method = (
                str(sm.get("code") or "BY_UNIT").upper()
                if isinstance(sm, dict)
                else str(sm or "BY_UNIT").upper()
            )
            stock = prod.get("stock")
            in_stock = True
            if isinstance(stock, dict):
                st = stock.get("stockLevelStatus")
                if isinstance(st, dict) and st.get("code"):
                    in_stock = str(st["code"]).lower() == "instock"

            qty_raw = entry.get("quantity", 1)
            try:
                qty = float(qty_raw)
            except (TypeError, ValueError):
                qty = 1.0

            entries.append(
                OrderEntry(
                    product_code=code,
                    barcode=barcode_from_shufersal_code(code),
                    name=name,
                    quantity=qty,
                    selling_method=selling_method,
                    in_stock=in_stock,
                    image_url=_extract_image_url(prod),
                )
            )
        return entries

    async def async_get_wishlists(self) -> list[WishlistInfo]:
        """Fetch user saved shopping lists."""
        status, _url, body = await self._request(
            "GET",
            self._endpoint("/wishlist/getUserWishlists"),
            headers={"Accept": "application/json"},
        )
        if status != 200:
            raise ShufersalApiError(f"Failed to load wishlists (HTTP {status})")
        try:
            payload = json.loads(body)
        except ValueError as err:
            raise ShufersalApiError("Invalid JSON from wishlists endpoint") from err

        if isinstance(payload, list):
            raw_lists = payload
        elif isinstance(payload, dict):
            raw_lists = payload.get("wishlists", [])
        else:
            raise ShufersalApiError("Unexpected JSON payload from wishlists endpoint")
        if not isinstance(raw_lists, list):
            raise ShufersalApiError("Unexpected wishlists payload structure")
        result: list[WishlistInfo] = []
        for item in raw_lists:
            if not isinstance(item, dict):
                continue
            list_id = str(item.get("id") or item.get("listId") or "").strip()
            if not list_id:
                continue
            name = str(item.get("name") or list_id).strip()
            raw_count = item.get("itemCount")
            if raw_count is None:
                raw_count = item.get("entriesCount")
            if raw_count is None or raw_count == "":
                count = 0
            elif isinstance(raw_count, bool):
                raise ShufersalApiError(
                    f"Invalid itemCount in wishlist '{list_id}'"
                )
            else:
                try:
                    count = int(raw_count)
                except (TypeError, ValueError) as err:
                    raise ShufersalApiError(
                        f"Invalid itemCount in wishlist '{list_id}'"
                    ) from err
            result.append(WishlistInfo(list_id=list_id, name=name, item_count=count))
        return result

    async def async_get_wishlist_items(self, list_id: str) -> list[ShufersalProduct]:
        """Fetch products inside a saved Shufersal shopping list."""
        safe_id = quote(str(list_id).strip(), safe="")
        status, _url, body = await self._request(
            "GET",
            self._endpoint(f"/wishlist/getWishlist?listId={safe_id}"),
            headers={"Accept": "application/json"},
        )
        if status != 200:
            raise ShufersalApiError(f"Failed to load wishlist {list_id} (HTTP {status})")
        try:
            payload = json.loads(body)
        except ValueError as err:
            raise ShufersalApiError("Invalid JSON from wishlist endpoint") from err
        if isinstance(payload, dict) and "results" in payload:
            return parse_search_results(payload)
        entries = payload.get("entries", []) if isinstance(payload, dict) else []
        products_raw = [
            e.get("product")
            for e in entries
            if isinstance(e, dict) and isinstance(e.get("product"), dict)
        ]
        return parse_search_results({"results": products_raw})

    async def async_get_delivery_slots(self) -> list[DeliverySlot]:
        """Fetch available home delivery slots."""
        status, _url, body = await self._request(
            "GET",
            self._endpoint(
                "/timeSlot/preselection/getHomeDeliverySlots?amount=1.0&prescription=false"
            ),
            headers={"Accept": "application/json"},
        )
        if status != 200:
            raise ShufersalApiError(f"Failed to load delivery slots (HTTP {status})")
        try:
            payload = json.loads(body)
        except ValueError as err:
            raise ShufersalApiError("Invalid JSON from delivery slots") from err

        slots: list[DeliverySlot] = []
        if isinstance(payload, list):
            raw_days = payload
        elif isinstance(payload, dict):
            raw_days = payload.get("days")
            if raw_days is None:
                raw_days = payload.get("timeSlots")
            if raw_days is None:
                raw_days = []
        else:
            raise ShufersalApiError("Unexpected JSON payload from delivery slots")
        if not isinstance(raw_days, list):
            raise ShufersalApiError("Unexpected delivery slots structure")
        for entry in raw_days:
            if not isinstance(entry, dict):
                continue
            if isinstance(entry.get("timeSlots"), list):
                day_date = entry.get("date") or entry.get("formattedDate")
                for slot in entry["timeSlots"]:
                    if isinstance(slot, dict):
                        slots.append(self._parse_slot(slot, fallback_date=day_date))
            else:
                slots.append(self._parse_slot(entry))
        return slots

    async def async_get_selected_timeslot(self) -> DeliverySlot | None:
        """Fetch the currently selected home delivery timeslot, if any."""
        status, _url, body = await self._request(
            "GET",
            self._endpoint("/timeSlot/preselection/getSelectedTimeslot"),
            headers={"Accept": "application/json"},
        )
        if status != 200 or not body.strip():
            return None
        try:
            payload = json.loads(body)
        except ValueError:
            return None
        if not isinstance(payload, dict) or not payload:
            return None
        slot_obj = payload.get("selectedTimeSlot") or payload.get("timeSlot") or payload
        if not isinstance(slot_obj, dict) or not slot_obj:
            return None
        slot = self._parse_slot(slot_obj)
        return slot if slot.display else None

    @staticmethod
    def _parse_slot(
        raw: dict[str, Any], fallback_date: Any = None
    ) -> DeliverySlot:
        date_val = raw.get("date") or raw.get("formattedDate") or fallback_date
        from_h = raw.get("fromHour") or raw.get("startTime") or raw.get("from")
        to_h = raw.get("toHour") or raw.get("endTime") or raw.get("to")
        date_str = str(date_val).strip() if date_val else None
        from_str = str(from_h).strip() if from_h else None
        to_str = str(to_h).strip() if to_h else None

        display = raw.get("displayName") or raw.get("formattedTimeSlot")
        if display:
            display_str = str(display).strip()
        elif date_str and from_str and to_str:
            display_str = f"{date_str} {from_str}-{to_str}"
        elif date_str:
            display_str = date_str
        elif from_str and to_str:
            display_str = f"{from_str}-{to_str}"
        else:
            display_str = None

        available = bool(raw.get("available", raw.get("isAvailable", True)))
        return DeliverySlot(
            date=date_str,
            from_hour=from_str,
            to_hour=to_str,
            display=display_str,
            available=available,
        )

    async def async_lookup_openfoodfacts(self, barcode: str) -> dict[str, str] | None:
        """Best-effort Open Food Facts lookup (5s timeout, never raises)."""
        clean = normalize_barcode(barcode) or re.sub(r"\D+", "", str(barcode or ""))
        if not clean:
            return None
        url = self._off_url_template.format(barcode=quote(clean, safe=""))
        try:
            async with self._session.get(
                url,
                headers={"User-Agent": "ha-shufersal/1.2.0 (+https://github.com/agrafi/ha-shufersal)"},
                allow_redirects=False,
                timeout=_OFF_TIMEOUT,
            ) as resp:
                if resp.status != 200:
                    return None
                payload = await resp.json(content_type=None)
        except Exception:  # noqa: BLE001
            return None

        if not isinstance(payload, dict) or payload.get("status") == 0:
            return None
        prod = payload.get("product")
        if not isinstance(prod, dict):
            return None
        name = (
            str(prod.get("product_name_he") or "").strip()
            or str(prod.get("product_name") or "").strip()
        )
        if not name:
            return None
        return {
            "product_name": name,
            "brand": str(prod.get("brands") or "").strip(),
            "quantity": str(prod.get("quantity") or "").strip(),
        }

    async def async_close(self) -> None:
        """Clear auth cookies and close the session if owned by this client."""
        try:
            self._session.cookie_jar.clear()
        except Exception:  # noqa: BLE001
            pass
        self._csrf_token = None
        if self._owns_session and not self._session.closed:
            await self._session.close()
