'use strict';

/** 已完成宿主接口验收的版本；manifest/Doctor/验收脚本共用同一边界。 */
export const SUPPORTED_DSH_VERSIONS = Object.freeze([
  '0.1.2-rc.1',
  '0.1.5-rc.1', '0.1.5-rc.2', '0.1.5-rc.3',
  '0.1.7-rc.1', '0.1.7-rc.2',
  '0.2.0-rc.1', '0.2.0-rc.2',
  '0.2.1-alpha.1', '0.2.1-alpha.2', '0.2.1-alpha.3', '0.2.1-alpha.4', '0.2.1-alpha.5',
  '0.2.1-rc.1', '0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.1-rc.5',
  '0.2.2-alpha.2', '0.2.2-alpha.3',
  '0.2.2-rc.1', '0.2.2-rc.2', '0.2.2-rc.3', '0.2.2-rc.4', '0.2.2-rc.5',
  '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5',
  '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1', '0.4.0-rc.2',
  '0.4.1-alpha.1'
]);
export const DSH_SUPPORT_RANGE = SUPPORTED_DSH_VERSIONS.join(' || ');

export function isSupportedDshVersion(value) {
  const version = String(value || '').trim().split('+')[0];
  return SUPPORTED_DSH_VERSIONS.includes(version);
}
