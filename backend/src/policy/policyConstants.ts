/**
 * Numeric policy rules transcribed from the knowledge base. Keeping them in one place makes
 * every deterministic decision traceable to its source document.
 */

/** KB-REFUND-001: physical products may be returned within 7 calendar days of delivery. */
export const RETURN_WINDOW_DAYS = 7;

/** KB-REFUND-001: software licenses, downloadable products and gift cards are non-returnable. */
export const NON_RETURNABLE_CATEGORIES: ReadonlySet<string> = new Set([
  'software',
  'downloadable',
  'digital',
  'gift_card',
]);

/** KB-WARRANTY-001: electronics carry a 12-month limited warranty from the delivery date. */
export const STANDARD_WARRANTY_MONTHS = 12;

/** KB-WARRANTY-001: gold-tier customers receive a 6-month extension on eligible hardware. */
export const GOLD_EXTENSION_MONTHS = 6;

/** KB-WARRANTY-001: the gold extension does not apply to accessories under INR 3000. */
export const GOLD_EXTENSION_MIN_ACCESSORY_VALUE_INR = 3000;

/** Product categories treated as electronics hardware for warranty purposes. */
export const ELECTRONICS_CATEGORIES: ReadonlySet<string> = new Set([
  'audio',
  'camera',
  'tablet',
  'wearable',
  'phone',
  'laptop',
  'computer',
  'tv',
]);

export const ACCESSORY_CATEGORY = 'accessory';

/** KB-SHIPPING-001: no tracking movement for 5+ business days allows a carrier investigation. */
export const STALE_TRACKING_BUSINESS_DAYS = 5;

/** KB-SHIPPING-001: replacement/refund review only after carrier confirmation or 10 business days. */
export const LOST_PACKAGE_BUSINESS_DAYS = 10;
