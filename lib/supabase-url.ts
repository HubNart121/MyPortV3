export function resolveBrowserSupabaseUrl(
  configuredUrl: string,
  browserOrigin: string,
  offlineMode: boolean,
): string {
  return offlineMode ? browserOrigin : configuredUrl;
}
