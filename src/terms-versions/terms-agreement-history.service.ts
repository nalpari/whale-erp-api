import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { HQ_TRADE_NAME_SELECT, tradeNameOf } from '../bp-codes/hq-profile';
import { CodesService } from '../codes/codes.service';
import { containsText } from '../common/contains-text';
import { PrismaService } from '../prisma/prisma.service';
import type { ListTermsAgreementsQueryDto } from './dto/list-terms-versions-query.dto';
import type { TermsAgreementListResponseDto } from './dto/terms-version-management.response.dto';
import { TERMS_VERSION_NOT_FOUND } from './terms-version-management.service';
import { agreementSourceOf } from './terms-version-rules';

const EMPTY: TermsAgreementListResponseDto = { items: [], total: 0 };

const BP_NAME = {
  bpCode: { select: { bpCodeId: true, ...HQ_TRADE_NAME_SELECT } },
} as const;

const STAFF_ACCOUNT = {
  select: {
    email: true,
    realName: true,
    staffMembers: { select: { storeId: true } },
  },
} as const;

type StaffAccount = {
  email: string | null;
  realName: string | null;
  staffMembers: { storeId: number }[];
};

/**
 * 이용약관 관리의 「동의 이력」 팝업(목업 ⑤) — 한 버전에 동의한 줄. 유형마다 이력이 있는 곳이 다르다(agreementSourceOf).
 * - 관리자(BP 회원가입 약관 둘): terms_agreement_logs — 아이디 · 이름 · 권한 · BP · 경로 · 접속 IP.
 * - 직원(직원 앱 약관 셋): account_terms_agreement_logs — 로그인 이메일 · 이름 · 근무지 · BP · 경로 · 접속 IP.
 * - 위치정보: location_consents 의 버전 글자 — 경로와 IP 를 남기지 않는다. 철회 · 일시 중지한 줄도 그 버전에 동의한 기록이라 보인다.
 * 동의한 줄(is_agreed)만 센다 — 마케팅을 거부한 줄은 동의 이력이 아니다. 탈퇴 · 삭제한 계정의 줄도 기록이라 빼지 않는다.
 */
@Injectable()
export class TermsAgreementHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodesService,
  ) {}

  async list(
    termsVersionId: number,
    query: ListTermsAgreementsQueryDto,
  ): Promise<TermsAgreementListResponseDto> {
    const version = await this.prisma.termsVersion.findFirst({
      where: { termsVersionId, isDeleted: false },
      select: { termsTypeCode: true, version: true },
    });
    if (!version) throw new NotFoundException(TERMS_VERSION_NOT_FOUND);
    const page = {
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    };
    switch (agreementSourceOf(version.termsTypeCode)) {
      case 'ADMIN':
        return this.admins(termsVersionId, query, page);
      case 'STAFF':
        return this.staff(termsVersionId, query, page);
      case 'LOCATION':
        // 위치정보 동의는 경로를 남기지 않는다 — 경로로 거르면 맞는 줄이 없다
        return query.channel
          ? EMPTY
          : this.location(version.version, query, page);
      default:
        return EMPTY;
    }
  }

  private async admins(
    termsVersionId: number,
    query: ListTermsAgreementsQueryDto,
    page: { skip: number; take: number },
  ): Promise<TermsAgreementListResponseDto> {
    const where: Prisma.TermsAgreementLogWhereInput = {
      termsVersionId,
      isAgreed: true,
      ...(query.channel ? { channel: query.channel } : {}),
      ...(query.keyword
        ? {
            adminAccount: {
              OR: [
                { loginId: containsText(query.keyword) },
                { name: containsText(query.keyword) },
              ],
            },
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.termsAgreementLog.findMany({
        where,
        orderBy: [{ agreedAt: 'desc' }, { agreementId: 'desc' }],
        ...page,
        select: {
          agreementId: true,
          agreedAt: true,
          channel: true,
          clientAddress: true,
          adminAccount: {
            select: {
              loginId: true,
              name: true,
              roleTypeCode: true,
              ...BP_NAME,
            },
          },
        },
      }),
      this.prisma.termsAgreementLog.count({ where }),
    ]);
    const roles = new Map(
      (await this.codes.forPlatform(['ROLE_TYPE'])).ROLE_TYPE.map((r) => [
        r.value,
        r.label,
      ]),
    );
    const items = rows.map((r) => ({
      agreementId: r.agreementId,
      loginId: r.adminAccount.loginId,
      name: r.adminAccount.name,
      roleName:
        roles.get(r.adminAccount.roleTypeCode) ?? r.adminAccount.roleTypeCode,
      workplaceNames: [],
      bpNames: [
        tradeNameOf(r.adminAccount.bpCode, r.adminAccount.bpCode.bpCodeId),
      ],
      agreedAt: r.agreedAt.toISOString(),
      channel: r.channel,
      clientAddress: r.clientAddress,
    }));
    return { items, total };
  }

  private async staff(
    termsVersionId: number,
    query: ListTermsAgreementsQueryDto,
    page: { skip: number; take: number },
  ): Promise<TermsAgreementListResponseDto> {
    const where: Prisma.AccountTermsAgreementLogWhereInput = {
      termsVersionId,
      isAgreed: true,
      ...(query.channel ? { channel: query.channel } : {}),
      ...(query.keyword ? { account: accountKeyword(query.keyword) } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.accountTermsAgreementLog.findMany({
        where,
        orderBy: [{ agreedAt: 'desc' }, { accountTermsAgreementLogId: 'desc' }],
        ...page,
        select: {
          accountTermsAgreementLogId: true,
          agreedAt: true,
          channel: true,
          clientAddress: true,
          account: STAFF_ACCOUNT,
        },
      }),
      this.prisma.accountTermsAgreementLog.count({ where }),
    ]);
    const workplaces = await this.workplacesOf(rows.map((r) => r.account));
    const items = rows.map((r) => ({
      ...staffColumns(r.account, workplaces),
      agreementId: r.accountTermsAgreementLogId,
      agreedAt: r.agreedAt.toISOString(),
      channel: r.channel,
      clientAddress: r.clientAddress,
    }));
    return { items, total };
  }

  private async location(
    consentVersion: string,
    query: ListTermsAgreementsQueryDto,
    page: { skip: number; take: number },
  ): Promise<TermsAgreementListResponseDto> {
    const where: Prisma.LocationConsentWhereInput = {
      consentVersion,
      ...(query.keyword ? { account: accountKeyword(query.keyword) } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.locationConsent.findMany({
        where,
        orderBy: [{ agreedAt: 'desc' }, { locationConsentId: 'desc' }],
        ...page,
        select: {
          locationConsentId: true,
          agreedAt: true,
          account: STAFF_ACCOUNT,
        },
      }),
      this.prisma.locationConsent.count({ where }),
    ]);
    const workplaces = await this.workplacesOf(rows.map((r) => r.account));
    const items = rows.map((r) => ({
      ...staffColumns(r.account, workplaces),
      agreementId: r.locationConsentId,
      agreedAt: r.agreedAt.toISOString(),
      channel: null,
      clientAddress: null,
    }));
    return { items, total };
  }

  /** 근무지 점포 이름과 그 BP 상호명 — staff_members.store_id 는 1팀 표와 Prisma 관계가 없어(팀 경계) 따로 읽는다 */
  private async workplacesOf(
    accounts: StaffAccount[],
  ): Promise<Map<number, { name: string; bpName: string }>> {
    const ids = [
      ...new Set(accounts.flatMap((a) => a.staffMembers.map((s) => s.storeId))),
    ];
    if (ids.length === 0) return new Map();
    const stores = await this.prisma.store.findMany({
      where: { storeId: { in: ids } },
      select: { storeId: true, name: true, ...BP_NAME },
    });
    return new Map(
      stores.map((s) => [
        s.storeId,
        { name: s.name, bpName: tradeNameOf(s.bpCode, s.bpCode.bpCodeId) },
      ]),
    );
  }
}

function accountKeyword(keyword: string): Prisma.AccountWhereInput {
  return {
    OR: [{ email: containsText(keyword) }, { realName: containsText(keyword) }],
  };
}

function staffColumns(
  account: StaffAccount,
  workplaces: Map<number, { name: string; bpName: string }>,
) {
  const stores = [...new Set(account.staffMembers.map((s) => s.storeId))]
    .map((id) => workplaces.get(id))
    .filter((w) => w !== undefined);
  return {
    loginId: account.email,
    name: account.realName,
    roleName: null,
    workplaceNames: stores.map((w) => w.name),
    bpNames: [...new Set(stores.map((w) => w.bpName))],
  };
}
