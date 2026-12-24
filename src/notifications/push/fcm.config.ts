import { createPrivateKey, type KeyObject } from 'node:crypto';

export type FcmConfig = {
  projectId: string;
  clientEmail: string;
  privateKey: KeyObject;
};

const KEY = 'FIREBASE_SERVICE_ACCOUNT';

/**
 * Firebase 서버 키(서비스 계정 JSON 파일)를 base64 한 줄로 읽는다. 비면 null 이고 api 는 뜬다(앱 푸시만 보내지 않는다).
 * 값이 있는데 읽을 수 없으면 기동을 멈춘다 — 켠 줄 알고 아무것도 보내지 않는 서버가 뜨면 안 된다. 오류에 값을 싣지 않는다.
 */
export function readFcmConfig(
  get: (key: string) => string | undefined,
): FcmConfig | null {
  const value = get(KEY)?.trim() ?? '';
  if (!value) return null;
  try {
    const json = JSON.parse(
      Buffer.from(value, 'base64').toString('utf8'),
    ) as Record<string, unknown>;
    const { project_id, client_email, private_key } = json;
    if (
      json.type !== 'service_account' ||
      typeof project_id !== 'string' ||
      typeof client_email !== 'string' ||
      typeof private_key !== 'string'
    )
      throw new Error();
    return {
      projectId: project_id,
      clientEmail: client_email,
      privateKey: createPrivateKey(private_key),
    };
  } catch {
    // 원래 오류의 메시지에는 키 내용이 섞일 수 있어 잇지 않는다
    throw new Error(
      `${KEY} 를 읽을 수 없습니다. Firebase 서비스 계정 JSON 파일을 base64 한 줄로 넣었는지 확인하세요.`,
    );
  }
}
