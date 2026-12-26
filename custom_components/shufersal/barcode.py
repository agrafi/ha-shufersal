"""Barcode validation, Shufersal SKU conversion, and list-item matching helpers."""

from __future__ import annotations

import re

_NON_DIGITS_RE = re.compile(r"\D+")
_PERCENT_HE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:%|אחוז(?:ים)?)")
_TOKEN_RE = re.compile(r"[0-9a-z\u0590-\u05ff]+(?:[.%][0-9a-z\u0590-\u05ff]*)?%?", re.I)

# List-item fallback tags, barcode prefix, and quantity parsing patterns
_FALLBACK_TAG_RE = re.compile(r"(?:\s*\((?:אופליין|אזל מהמלאי|במשקל)\))+\s*$")
_BARCODE_PREFIX_RE = re.compile(r"^ברקוד\s+(\d[\d-]*)$")
_LEAD_QTY_RE = re.compile(r"^\s*(?:(\d+)\s*[xX×\*]|[xX×\*]\s*(\d+))\s+(.+?)\s*$")
_TRAIL_X_QTY_RE = re.compile(r"^(.+?)\s+[xX×\*]\s*(\d+)\s*$")
_TRAIL_QTY_X_RE = re.compile(r"^(.+?)\s+(\d+)\s*[xX×]\s*$")


def has_valid_check_digit(digits: str) -> bool:
    """Validate the GS1 check digit for an EAN-13 or EAN-8 barcode."""
    if not digits or not digits.isascii() or not digits.isdigit():
        return False
    length = len(digits)
    if length not in (8, 13):
        return False

    body = digits[:-1]
    expected = int(digits[-1])
    total = 0
    # GS1 standard: moving right-to-left from the last body digit,
    # odd positions (1st, 3rd, ...) get weight 3 and even positions get weight 1.
    for idx, ch in enumerate(reversed(body), start=1):
        weight = 3 if idx % 2 == 1 else 1
        total += int(ch) * weight
    check = (10 - (total % 10)) % 10
    return check == expected


def normalize_barcode(raw: str | None) -> str | None:
    """Strip non-digits, pad 12-digit UPC-A to EAN-13, and validate EAN-8/EAN-13 check digits."""
    if not raw:
        return None
    digits = _NON_DIGITS_RE.sub("", str(raw))
    if not digits:
        return None
    if len(digits) == 12:
        digits = f"0{digits}"
    if len(digits) in (8, 13):
        return digits if has_valid_check_digit(digits) else None
    if 4 <= len(digits) <= 14:
        return digits
    return None


def barcode_from_shufersal_code(code: str | None) -> str | None:
    """Convert a Shufersal product code (e.g. 'P_66318') into a validated EAN barcode."""
    if not code:
        return None
    text = str(code).strip()
    if text.upper().startswith("P_"):
        text = text[2:]
    digits = _NON_DIGITS_RE.sub("", text)
    if not digits:
        return None

    if len(digits) == 8 and has_valid_check_digit(digits):
        return digits

    if len(digits) <= 10:
        candidate = f"729{digits.zfill(10)}"
        if has_valid_check_digit(candidate):
            return candidate
        return None

    return normalize_barcode(digits)


def shufersal_sku_candidates(barcode: str) -> list[str]:
    """Return ordered SKU search candidates for a barcode ([full, stripped])."""
    if not barcode:
        return []
    clean = normalize_barcode(barcode) or _NON_DIGITS_RE.sub("", str(barcode))
    if not clean:
        return []

    candidates = [clean]
    if clean.startswith("729") and len(clean) > 3:
        stripped = clean[3:].lstrip("0")
    else:
        stripped = clean.lstrip("0")

    if stripped and stripped not in candidates:
        candidates.append(stripped)
    return candidates


def parse_list_item(text: str) -> tuple[str, int]:
    """Extract (clean_name, quantity) from shopping-list item text.

    Strips trailing integration fallback tags ('(אופליין)', '(אזל מהמלאי)', '(במשקל)')
    before parsing explicit quantities, and strips a leading 'ברקוד ' prefix from
    fallback barcode items. Does not treat parenthesized pack counts like '(72)' as qty.

    Supports formats such as:
    - 'חלב 3% x2', 'חלב 3% × 2', 'חלב 3% * 2'
    - 'חלב 3% 2x', '2x ביצים', 'x3 מים מינרליים'
    - 'חלב 3% ×2 (אופליין)', 'ברקוד 7290000066318 (אופליין)'
    """
    cleaned = " ".join((text or "").split())
    if not cleaned:
        return ("", 1)

    cleaned = _FALLBACK_TAG_RE.sub("", cleaned).strip()
    if not cleaned:
        return ("", 1)

    qty = 1
    name = cleaned

    match = _LEAD_QTY_RE.match(cleaned)
    if match:
        qty = int(match.group(1) or match.group(2))
        name = match.group(3).strip()
    else:
        for pattern in (_TRAIL_X_QTY_RE, _TRAIL_QTY_X_RE):
            m = pattern.match(cleaned)
            if m:
                candidate_name = m.group(1).strip()
                if candidate_name:
                    name = candidate_name
                    qty = int(m.group(2))
                    break

    bc_match = _BARCODE_PREFIX_RE.match(name)
    if bc_match:
        name = bc_match.group(1).strip()

    qty = max(1, min(99, qty))
    return (name, qty)


def normalize_match_key(text: str) -> str:
    """Return a canonical, word-order-independent match key for product names."""
    if not text:
        return ""
    norm = text.casefold()
    # Normalize Hebrew percentage phrasing: '3 אחוז' / '3 אחוזים' / '3 %' -> '3%'
    norm = _PERCENT_HE_RE.sub(r"\1%", norm)
    # Remove Hebrew gershayim/geresh and quotation marks so tokens stay clean
    for ch in ('"', "'", "״", "׳", "”", "“", "’", "`"):
        norm = norm.replace(ch, "")
    tokens = [tok.strip(".") for tok in _TOKEN_RE.findall(norm)]
    tokens = [tok for tok in tokens if tok]
    tokens.sort()
    return " ".join(tokens)
