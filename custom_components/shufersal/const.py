"""Constants for the Shufersal Online integration."""

from __future__ import annotations

from homeassistant.const import Platform

DOMAIN = "shufersal"
VERSION = "1.2.1"

FRONTEND_URL_BASE = "/shufersal"
FRONTEND_MODULE = "shufersal-dashboard.js"

PLATFORMS: list[Platform] = [
    Platform.TODO,
    Platform.SENSOR,
    Platform.BINARY_SENSOR,
    Platform.BUTTON,
]

DEFAULT_BASE_URL = "https://www.shufersal.co.il"
SITE_PREFIX = "/online/he"
OPENFOODFACTS_URL_TEMPLATE = (
    "https://world.openfoodfacts.org/api/v2/product/{barcode}.json"
    "?fields=product_name,product_name_he,brands,quantity"
)

# Config entry data keys
CONF_AUTH_METHOD = "auth_method"
AUTH_METHOD_CREDENTIALS = "credentials"
AUTH_METHOD_COOKIES = "cookies"
CONF_COOKIE_HEADER = "cookie_header"
CONF_ACCOUNT_LABEL = "account_label"
CONF_BASE_URL = "base_url"

# Options keys & defaults
CONF_SCAN_MODE = "scan_mode"
SCAN_MODE_DIRECT_TO_CART = "direct_to_cart"
SCAN_MODE_SHOPPING_LIST = "shopping_list"
SCAN_MODE_BOTH = "both"
VALID_SCAN_MODES = (
    SCAN_MODE_DIRECT_TO_CART,
    SCAN_MODE_SHOPPING_LIST,
    SCAN_MODE_BOTH,
)
DEFAULT_SCAN_MODE = SCAN_MODE_DIRECT_TO_CART

CONF_SHOPPING_LIST_ENTITY = "shopping_list_entity"
DEFAULT_SHOPPING_LIST_ENTITY = "todo.shopping_list"

CONF_SCAN_INTERVAL = "scan_interval"
DEFAULT_SCAN_INTERVAL = 300
MIN_SCAN_INTERVAL = 60
MAX_SCAN_INTERVAL = 3600

CONF_OPENFOODFACTS_FALLBACK = "openfoodfacts_fallback"
DEFAULT_OPENFOODFACTS_FALLBACK = True

# Services
SERVICE_SCAN_BARCODE = "scan_barcode"
SERVICE_SEARCH_PRODUCTS = "search_products"
SERVICE_ADD_TO_CART = "add_to_cart"
SERVICE_REMOVE_FROM_CART = "remove_from_cart"
SERVICE_SYNC_SHOPPING_LIST = "sync_shopping_list"
SERVICE_LEARN_BARCODE = "learn_barcode"
SERVICE_IMPORT_ORDER_HISTORY = "import_order_history"

# Service field keys
ATTR_BARCODE = "barcode"
ATTR_QUANTITY = "quantity"
ATTR_ENTRY_ID = "entry_id"
ATTR_TARGET = "target"
ATTR_QUERY = "query"
ATTR_LIMIT = "limit"
ATTR_PRODUCT_CODE = "product_code"
ATTR_PRODUCT_CODES = "product_codes"
ATTR_PRODUCT_NAME = "product_name"
ATTR_INCREMENT = "increment"
ATTR_TODO_ENTITY_ID = "todo_entity_id"
ATTR_MARK_COMPLETED = "mark_completed"
ATTR_MAX_ORDERS = "max_orders"

# Events
EVENT_BARCODE_SCANNED = "shufersal_barcode_scanned"

# Storage
STORE_VERSION = 1
STORE_KEY_PREFIX = f"{DOMAIN}_catalog"

# Bounds
MIN_QUANTITY = 1
MAX_QUANTITY = 99
MIN_REMOVE_CODES = 1
MAX_REMOVE_CODES = 50
MIN_SEARCH_LIMIT = 1
MAX_SEARCH_LIMIT = 30
DEFAULT_SEARCH_LIMIT = 20
MIN_IMPORT_ORDERS = 1
MAX_IMPORT_ORDERS = 20
DEFAULT_IMPORT_ORDERS = 10

# Product constants
SELLING_METHOD_BY_UNIT = "BY_UNIT"
STOCK_STATUS_IN_STOCK = "inStock"
