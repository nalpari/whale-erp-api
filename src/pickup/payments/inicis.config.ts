import type { InicisConfig } from './inicis.client';

const KEYS = {
  mid: 'INICIS_MID',
  hashKey: 'INICIS_HASH_KEY',
  apiKey: 'INICIS_API_KEY',
  clientIp: 'INICIS_CLIENT_IP',
} as const;

/**
 * 이니시스 설정을 읽는다. 모두 비면 null 이고 api 는 뜬다(결제만 503). 일부만 비면 기동을 멈춘다 — 결제는 되는데 취소가 안 되는
 * 서버가 뜨면 안 된다.
 */
export function readInicisConfig(
  get: (key: string) => string | undefined,
): InicisConfig | null {
  const values = Object.fromEntries(
    Object.entries(KEYS).map(([name, key]) => [name, get(key)?.trim() ?? '']),
  ) as Record<keyof typeof KEYS, string>;
  const missing = Object.entries(KEYS)
    .filter(([name]) => !values[name as keyof typeof KEYS])
    .map(([, key]) => key);
  if (missing.length === Object.keys(KEYS).length) return null;
  if (missing.length)
    throw new Error(
      `${missing.join(' · ')} 가 비어 있습니다. .env.<APP_ENV> 를 확인하세요.`,
    );
  return {
    ...values,
    staging: readFlag(get, 'INICIS_STAGING'),
    canInquireByOid: readFlag(get, 'INICIS_ORDER_ID_INQUIRY'),
  };
}

/** 오타를 꺼짐으로 보면 시험 결제가 운영으로 간다 — true · false · 빈 값만 받는다. */
function readFlag(get: (key: string) => string | undefined, key: string) {
  const value = get(key)?.trim() ?? '';
  if (!['', 'true', 'false'].includes(value))
    throw new Error(`${key} 는 true 나 false 여야 합니다: ${value}`);
  return value === 'true';
}
