declare const __APP_BUILD_ID__: string | undefined;
declare const __CACHE_SCHEMA_VERSION__: number | undefined;

export const APP_VERSION = '2.0.0';

export const CACHE_SCHEMA_VERSION: number =
  typeof __CACHE_SCHEMA_VERSION__ === 'number' && Number.isFinite(__CACHE_SCHEMA_VERSION__)
    ? __CACHE_SCHEMA_VERSION__
    : 2;

export const APP_BUILD_ID: string =
  typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__.trim()
    ? __APP_BUILD_ID__.trim()
    : 'dev-local';

export function formatShortBuildId(buildId: string | undefined): string {
  const clean = (buildId || '').trim();
  if (!clean) return 'local';
  return clean.length > 12 ? clean.slice(0, 12) : clean;
}
