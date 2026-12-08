import { ConflictException, HttpStatus } from '@nestjs/common';
import type { Prisma, TermsAgreementChannel } from '@prisma/client';
import { PLATFORM_BP_CODE } from '../codes/codes.service';
import { kstToday } from '../staff-members/kst-date';

/**
 * 직원 앱 약관 셋(운영 정책 ACC-23, WHALEERP-774) — 필수 둘(서비스 이용약관 · 개인정보 수집·이용)과 선택 하나(마케팅 정보 수신).
 * 본문은 1팀 terms_versions 에 있고 공개 약관 API(`GET /public-terms-versions/:termsTypeCode`)로 화면이 읽는다.
 */
const STAFF_TERMS_TYPES = {
  termsService: 'STAFF_TERMS_SERVICE',
  privacy: 'STAFF_PRIVACY',
  marketing: 'MARKETING',
} as const;

export type StaffTermsKey = keyof typeof STAFF_TERMS_TYPES;
const STAFF_TERMS_KEYS = Object.keys(STAFF_TERMS_TYPES) as StaffTermsKey[];
/** 약관 칸 → 약관 유형 코드(STAFF_TERMS_SERVICE · STAFF_PRIVACY · MARKETING) */
export const staffTermsTypeCode = (key: StaffTermsKey): string =>
  STAFF_TERMS_TYPES[key];

type TermsVersion = { termsVersionId: number; version: string };
/** 시행 중인 약관 셋. 마케팅은 선택 약관이라 없을 수 있다(운영자가 끄거나 지움) — 그때는 그 줄만 남기지 않는다 */
export type StaffTerms = {
  termsService: TermsVersion;
  privacy: TermsVersion;
  marketing: TermsVersion | null;
};

/**
 * 지금 시행 중인 직원 앱 약관 셋. 공개 약관 API 와 같은 규칙 — 시행일이 KST 오늘까지인 사용 중 버전 가운데
 * 늦게 시행한 것. 그래야 화면의 「보기」와 같은 버전에 동의가 남는다. 필수 둘 가운데 하나라도 없으면(운영자가 끄거나 지움) null 이다.
 * 선택 약관(마케팅)이 없는 것은 막지 않는다 — 1팀 공통 약관 하나를 꺼서 직원 가입이 멈추지 않게(api 리뷰).
 * 약관 유형은 플랫폼 공통코드 `TERMS_TYPE` 에서 쓰는 것만 본다 — 공개 약관 API(TermsVersionsService)와 같은 기준이다. 안 그러면
 * 코드를 끈 약관은 화면이 404 로 받아 보이지 않는데 서버는 시행 중으로 봐, 보인 버전 비교가 늘 409 가 된다(api #326 code-review).
 */
export async function currentStaffTerms(db: {
  termsVersion: Pick<Prisma.TransactionClient['termsVersion'], 'findMany'>;
  codeItem: Pick<Prisma.TransactionClient['codeItem'], 'findMany'>;
}): Promise<StaffTerms | null> {
  // CodesService.forPlatform(['TERMS_TYPE']) 와 같은 조건 — 트랜잭션 안에서 부를 수 있게 직접 읽는다
  const activeTypes = new Set(
    (
      await db.codeItem.findMany({
        where: {
          groupCode: 'TERMS_TYPE',
          bpCode: PLATFORM_BP_CODE,
          isDeleted: false,
          status: 'ACTIVE',
          codeGroup: { isDeleted: false, status: 'ACTIVE' },
        },
        select: { itemCode: true },
      })
    ).map((item) => item.itemCode),
  );
  const rows = await db.termsVersion.findMany({
    where: {
      termsTypeCode: {
        in: Object.values(STAFF_TERMS_TYPES).filter((code) =>
          activeTypes.has(code),
        ),
      },
      isActive: true,
      isDeleted: false,
      effectiveDate: { lte: kstToday() },
    },
    orderBy: [{ effectiveDate: 'desc' }, { termsVersionId: 'desc' }],
    select: { termsTypeCode: true, termsVersionId: true, version: true },
  });
  const pick = (code: string) => {
    if (!activeTypes.has(code)) return undefined;
    const row = rows.find((r) => r.termsTypeCode === code);
    return row && { termsVersionId: row.termsVersionId, version: row.version };
  };
  const termsService = pick(STAFF_TERMS_TYPES.termsService);
  const privacy = pick(STAFF_TERMS_TYPES.privacy);
  const marketing = pick(STAFF_TERMS_TYPES.marketing);
  if (!termsService || !privacy) return null;
  return { termsService, privacy, marketing: marketing ?? null };
}

/** 계정의 약관 동의 이력 한 줄 — 유형마다 마지막 것을 고르려고 최근 것부터 읽는다 */
export type StaffTermsLog = {
  termsVersionId: number;
  isAgreed: boolean;
  termsVersion: { termsTypeCode: string };
};

/**
 * 계정의 약관 동의 이력, 늦게 남긴 것부터 — id 순이다. 동의 일시로 가르지 않는다: 앱이 남기는 줄(가입 · 첫 동의 · 다시 동의)은 앱 서버
 * 시계(new Date())이고 전환 배치의 간주 동의 줄은 DB now()(트랜잭션 시작 시각)라, 둘이 겹친 순간에는 뒤에 남긴 간주 동의 줄의
 * 일시가 더 이를 수 있다. 그러면 간주 동의된 버전을 한 번 더 묻게 된다(#350 리뷰). id 는 남긴 순서 그대로다.
 */
export function staffTermsLogs(
  db: {
    accountTermsAgreementLog: Pick<
      Prisma.TransactionClient['accountTermsAgreementLog'],
      'findMany'
    >;
  },
  accountId: number,
): Promise<StaffTermsLog[]> {
  return db.accountTermsAgreementLog.findMany({
    where: { accountId },
    orderBy: { accountTermsAgreementLogId: 'desc' },
    select: {
      termsVersionId: true,
      isAgreed: true,
      termsVersion: { select: { termsTypeCode: true } },
    },
  });
}

/**
 * 다시 동의할 약관(WHALEERP-818, 운영 정책 ACC-23) — 동의한 적이 있는 계정에서, 유형마다 마지막 동의 이력의 버전이 시행 중인 것과
 * 다른 약관(약관 순서대로). 재동의를 켠 버전이 시행되면 전환 배치가 버전만 켜고 이력을 남기지 않아 여기에 걸린다. 재동의가 아닌
 * 버전은 배치가 새 버전에 「약관변경」 한 줄을 남겨(간주 동의) 걸리지 않는다.
 * - 필수 둘: 마지막 이력의 버전이 다르거나 이력이 없으면 다시 받는다.
 * - 마케팅(선택): 이전 버전에 동의했던 직원에게만 다시 묻는다 — 마지막 이력이 동의 안 함이거나 이력이 없으면 묻지 않는다(2026-12-08 재영).
 * `logs` 는 최근 것부터(staffTermsLogs).
 */
export function outdatedStaffTerms(
  terms: StaffTerms,
  logs: StaffTermsLog[],
): StaffTermsKey[] {
  return STAFF_TERMS_KEYS.filter((key) => {
    const now = terms[key];
    if (!now) return false;
    const last = logs.find(
      (log) => log.termsVersion.termsTypeCode === STAFF_TERMS_TYPES[key],
    );
    if (key === 'marketing')
      return !!last?.isAgreed && last.termsVersionId !== now.termsVersionId;
    return last?.termsVersionId !== now.termsVersionId;
  });
}

/** 동의 화면(가입 · 홈 약관 동의 팝업)이 보인 직원 앱 약관 버전 셋 */
export type ShownStaffTermsVersions = {
  termsServiceVersion: string;
  privacyVersion: string;
  /** 보인 마케팅 약관이 없었으면(시행 중인 것이 없음) null */
  marketingVersion: string | null;
};

/** 화면이 보인 직원 앱 약관 버전이 시행 중인 것과 다름(ACC-23) — 직원 앱이 이 사유를 그대로 보인다 */
export const TERMS_CHANGED =
  '그사이 약관이 바뀌었습니다. 바뀐 약관을 확인하고 다시 동의해 주세요.';

/**
 * 화면이 보인 약관 버전 셋이 시행 중인 것과 같아야 한다 — 다르면 409(code TERMS_CHANGED)로 거절해, 보인 약관과 남는 동의 버전이
 * 어긋나지 않게 한다(위치정보 · 본사 제공 동의와 같은 방식). 가입과 홈 약관 동의가 같이 쓴다.
 */
export function assertShownStaffTerms(
  terms: StaffTerms,
  shown: ShownStaffTermsVersions,
): void {
  if (
    shown.termsServiceVersion !== terms.termsService.version ||
    shown.privacyVersion !== terms.privacy.version ||
    shown.marketingVersion !== (terms.marketing?.version ?? null)
  )
    throw termsChanged();
}

const termsChanged = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code: 'TERMS_CHANGED',
    message: TERMS_CHANGED,
  });

/** 직원 앱 약관 유형 코드 — 다시 동의 본문의 `reagreementTermsTypeCodes` 가 받는 값 */
export const STAFF_TERMS_TYPE_CODES: string[] =
  Object.values(STAFF_TERMS_TYPES);

/**
 * 다시 동의 팝업이 보인 약관 유형이 저장하는 순간의 다시 동의할 약관과 같아야 한다 — 다르면 409(code TERMS_CHANGED). 앱은 내 정보(대상)와
 * 약관(버전)을 따로 받아, 그 사이 재동의를 켠 다른 약관이 시행되면 버전 비교는 통과하는데 대상이 늘어난다. 그대로 남기면 보지 않은 약관에
 * 동의 줄(마케팅이면 묻지 않은 「동의 안 함」)이 남는다(#350 리뷰).
 */
export function assertShownReagreementTerms(
  due: StaffTermsKey[],
  shownTypeCodes: string[],
): void {
  const wanted = due.map(staffTermsTypeCode).sort().join(',');
  if ([...new Set(shownTypeCodes)].sort().join(',') !== wanted)
    throw termsChanged();
}

/** 약관 동의 이력(account_terms_agreement_logs) — 필수 둘은 동의, 마케팅은 고른 대로(시행 중인 마케팅 약관이 없으면 두 줄) */
export function staffTermsAgreementRows(input: {
  accountId: number;
  terms: StaffTerms;
  /** 다시 동의(REAGREEMENT)는 다시 동의할 약관만 남긴다 — 빼면 셋 다 */
  only?: StaffTermsKey[];
  marketingAgreed: boolean;
  channel: TermsAgreementChannel;
  agreedAt: Date;
  clientAddress?: string;
}): Prisma.AccountTermsAgreementLogCreateManyInput[] {
  const row = (termsVersionId: number, isAgreed: boolean) => ({
    accountId: input.accountId,
    termsVersionId,
    isAgreed,
    agreedAt: input.agreedAt,
    channel: input.channel,
    clientAddress: input.clientAddress ?? null,
  });
  return STAFF_TERMS_KEYS.flatMap((key) => {
    const version = input.terms[key];
    if (!version || (input.only && !input.only.includes(key))) return [];
    return [
      row(
        version.termsVersionId,
        key === 'marketing' ? input.marketingAgreed : true,
      ),
    ];
  });
}
