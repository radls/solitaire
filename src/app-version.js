
export const APP_VERSION = __APP_VERSION__;
export const APP_SHA = __APP_SHA__;

export function appVersionLabel(version = APP_VERSION, sha = APP_SHA) {
  return `v${version} · ${sha}`;
}
