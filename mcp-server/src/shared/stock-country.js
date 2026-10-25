// Generated from lib/stock-country.ts by scripts/mcp/sync-shared.mjs. Do not edit.
export const DEFAULT_STOCK_COUNTRY = 'THAI';
export function normalizeStockCountry(value) {
    const normalized = String(value ?? '').trim().toUpperCase();
    return normalized || DEFAULT_STOCK_COUNTRY;
}
export function stockIdentityKey(symbol, portType, country) {
    return [symbol.trim().toUpperCase(), portType.trim(), normalizeStockCountry(country)].join('|');
}
