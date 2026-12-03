/**
 * 이용약관 관리(`/terms-versions`)의 규칙 — 버전 상태, 시행일 순서, 0시 배치가 켤 버전, 동의 이력이 있는 곳.
 * 결정은 관리자 웹 목업 `docs/mockup/system/terms.html` 머리 주석 Q1 ~ Q6(2026-12-01 사용자)이다.
 */

/** 적용 중 · 시행 예정 · 지난 버전 — 저장값이 아니라 시행일과 사용 여부로 가른다 */
export type TermsVersionState = 'ACTIVE' | 'SCHEDULED' | 'PAST';

/** GET /enums 의 TermsVersionState 한글 — 화면의 상태 꼬리표 */
export const TERMS_VERSION_STATE_LABELS: Record<TermsVersionState, string> = {
  ACTIVE: '적용 중',
  SCHEDULED: '시행 예정',
  PAST: '지난 버전',
};

type VersionRow = {
  termsVersionId: number;
  effectiveDate: Date;
  isActive: boolean;
};

/** 시행일이 늦은 것, 같으면 id 가 큰 것이 앞 — 공개 약관 API(TermsVersionsService)와 같은 순서 */
const latestFirst = (a: VersionRow, b: VersionRow) =>
  b.effectiveDate.getTime() - a.effectiveDate.getTime() ||
  b.termsVersionId - a.termsVersionId;

/**
 * 한 유형의 (지우지 않은) 버전마다 상태. 적용 중은 공개 약관 API · 동의를 남기는 곳과 같은 규칙으로 고른 하나 — 사용 중이고
 * 시행일이 오늘(KST) 이하인 것 가운데 가장 늦은 것. 시행일이 오늘 뒤면 시행 예정. 시행일이 오늘인데 0시 배치가 아직 켜지 않은
 * 버전은 그 몇 분 동안 지난 버전으로 보인다.
 */
export function termsStatesOf(
  rows: VersionRow[],
  today: Date,
): Map<number, TermsVersionState> {
  const active = rows
    .filter((r) => r.isActive && r.effectiveDate <= today)
    .sort(latestFirst)[0];
  return new Map(
    rows.map((r) => [
      r.termsVersionId,
      r === active ? 'ACTIVE' : r.effectiveDate > today ? 'SCHEDULED' : 'PAST',
    ]),
  );
}

const ymd = (date: Date) => date.toISOString().slice(0, 10);

/**
 * 시행일 검사 — 내일(KST) 이후이고, 그 유형의 다른 (지우지 않은) 버전 시행일보다 뒤여야 한다. 번호가 높은 버전이 먼저 지난
 * 버전이 되는 일을 막는다(목업 ④). 어긋나면 화면에 보일 문구, 맞으면 null.
 */
export function effectiveDateError(
  effectiveDate: Date,
  others: { version: string; effectiveDate: Date }[],
  today: Date,
): string | null {
  if (effectiveDate <= today) return '시행일은 내일 이후로 선택해 주세요.';
  const latest = others
    .filter((o) => o.effectiveDate >= effectiveDate)
    .sort((a, b) => b.effectiveDate.getTime() - a.effectiveDate.getTime())[0];
  return latest
    ? `시행일은 ${latest.version} 시행일(${ymd(latest.effectiveDate)}) 뒤로 선택해 주세요.`
    : null;
}

/** v1.10 이 v1.9 보다 높다 — 글자가 아니라 숫자로 견준다 */
export function versionNumber(version: string): [number, number] {
  const m = /^v(\d+)\.(\d+)$/.exec(version);
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
}

/** 버전 번호를 견준다 — a 가 높으면 양수 */
export function compareVersions(a: string, b: string): number {
  const [am, an] = versionNumber(a);
  const [bm, bn] = versionNumber(b);
  return am - bm || an - bn;
}

/** 형식(`^v\d{1,4}\.\d{1,4}$`)의 한 자리 상한 */
const VERSION_PART_MAX = 9999;

/**
 * 등록 창에 미리 채울 다음 번호 — 그 유형의 (지운 것을 포함한) 가장 높은 번호의 뒷자리 + 1(뒷자리가 상한이면 앞자리 + 1 . 0),
 * 버전이 없으면 v1.0. 목록은 지운 버전을 주지 않으므로 화면이 스스로 셈하면 지운 번호와 겹쳐 409 · 400 이 난다 — 그래서 api 가 준다.
 */
export function nextVersionOf(existing: string[]): string {
  const highest = [...existing].sort(compareVersions).at(-1);
  if (!highest) return 'v1.0';
  const [major, minor] = versionNumber(highest);
  return minor < VERSION_PART_MAX
    ? `v${major}.${minor + 1}`
    : `v${major + 1}.0`;
}

/**
 * 새 버전 번호는 그 유형의 (지운 것을 포함한) 가장 높은 번호보다 높아야 한다 — 시행일 순서와 함께 「번호가 높은 버전이 먼저 지난
 * 버전이 되지 않는다」(목업 ④)를 지키고, 목록(번호순)과 다음 번호 미리 채움이 시행 순서와 어긋나지 않게 한다.
 */
export function versionOrderError(
  version: string,
  existing: string[],
): string | null {
  const highest = [...existing].sort(compareVersions).at(-1);
  return highest && compareVersions(version, highest) <= 0
    ? `버전은 ${highest} 보다 높게 입력해 주세요.`
    : null;
}

/**
 * 위치정보 약관은 동의를 버전 글자(location_consents.consent_version)로 들고 있고, 글자가 바뀌면 직원 앱이 다시 묻는다
 * (needsLocationReconsent) — 그동안 GPS 출퇴근이 막힌다. 재동의를 끈 채 받으면 화면은 「간주 동의」로 보이는데 실제로는 모두 다시
 * 동의해야 하므로 받지 않는다.
 */
export function reagreementError(
  termsTypeCode: string,
  isReagreementRequired: boolean,
): string | null {
  return agreementSourceOf(termsTypeCode) === 'LOCATION' &&
    !isReagreementRequired
    ? '위치정보 약관은 새 버전이 시행되면 모든 직원에게 다시 동의받습니다 — 재동의를 켜 주세요.'
    : null;
}

/**
 * 0시 배치가 켤 버전(목업 Q2). 시행일이 온 꺼진 버전 가운데 지금 적용 중보다 시행일이 늦은 가장 늦은 것 — 배치가 며칠 못 돌았어도
 * 마지막 것 하나만 켠다. 적용 중보다 앞선 꺼진 버전(손으로 끈 옛 버전)은 되살리지 않는다. 켤 것이 없으면 null(다시 돌아도 같다).
 */
export function dueVersion(
  rows: VersionRow[],
  today: Date,
): { next: number; previous: number | null } | null {
  const current = rows
    .filter((r) => r.isActive && r.effectiveDate <= today)
    .sort(latestFirst)[0];
  const next = rows
    .filter(
      (r) =>
        !r.isActive &&
        r.effectiveDate <= today &&
        (!current || latestFirst(r, current) < 0),
    )
    .sort(latestFirst)[0];
  return next
    ? {
        next: next.termsVersionId,
        previous: current?.termsVersionId ?? null,
      }
    : null;
}

/**
 * 동의 이력이 있는 곳. BP 회원가입 약관 둘은 관리자 동의 이력(terms_agreement_logs)과 관리자 계정의 동의 버전 칸, 직원 앱 약관
 * 셋은 직원 동의 이력(account_terms_agreement_logs, 3팀 WHALEERP-774), 위치정보는 위치정보 동의(location_consents, 버전 글자).
 */
export type AgreementSource = 'ADMIN' | 'STAFF' | 'LOCATION';

const SOURCES: Record<string, AgreementSource> = {
  TERMS_SERVICE: 'ADMIN',
  PRIVACY_COLLECT: 'ADMIN',
  STAFF_TERMS_SERVICE: 'STAFF',
  STAFF_PRIVACY: 'STAFF',
  MARKETING: 'STAFF',
  LOCATION: 'LOCATION',
};

export function agreementSourceOf(
  termsTypeCode: string,
): AgreementSource | null {
  return SOURCES[termsTypeCode] ?? null;
}

/** 관리자 계정이 동의한 버전을 담는 칸 — 간주 동의 때 새 버전으로 바꾼다 */
export const ADMIN_TERMS_COLUMN = {
  TERMS_SERVICE: 'termsOfUseVersionId',
  PRIVACY_COLLECT: 'privacyVersionId',
} as const;
