import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { containsText } from '../common/contains-text';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, kstDayStart, parseDateOnly } from '../staff-members/kst-date';
import { formatPhone, maskEmail, maskName, maskPhone } from './customer-mask';
import { CUSTOMER_TERMS_TYPES } from './dto/customer.response.dto';
import type {
  CustomerConsentStateResponseDto,
  CustomerDetailResponseDto,
  CustomerListResponseDto,
} from './dto/customer.response.dto';
import type { ListCustomersDto } from './dto/list-customers.dto';

export const CUSTOMER_NOT_FOUND = '회원을 찾을 수 없습니다.';

const ORDER_BY = [
  { joinedAt: 'desc' },
  { customerId: 'desc' },
] satisfies Prisma.CustomerOrderByWithRelationInput[];

/** 목록 검색 조건. 탈퇴 회원은 개인정보가 삭제됐으므로 이름 · 이메일 · 휴대폰번호 검색은 이용중 회원에서만 한다. */
export function listWhere({
  status,
  searchType,
  keyword,
  joinedFrom,
  joinedTo,
}: Omit<ListCustomersDto, 'page' | 'pageSize'>): Prisma.CustomerWhereInput {
  const and: Prisma.CustomerWhereInput[] = [];
  if (status) and.push({ status });

  const from = joinedFrom ? parseDateOnly(joinedFrom) : null;
  const to = joinedTo ? parseDateOnly(joinedTo) : null;
  if (from || to)
    and.push({
      joinedAt: {
        ...(from && { gte: kstDayStart(from) }),
        ...(to && { lt: kstDayStart(addDays(to, 1)) }),
      },
    });

  if (searchType && keyword) {
    switch (searchType) {
      case 'CODE':
        // mode: 'insensitive' 는 ILIKE 라 % · _ 가 아무 글자에나 맞는다. 코드는 늘 대문자다(CHECK).
        and.push({ customerCode: keyword.toUpperCase() });
        break;
      case 'NAME':
        and.push({ status: 'ACTIVE', name: containsText(keyword) });
        break;
      case 'EMAIL':
        and.push({ status: 'ACTIVE', email: containsText(keyword) });
        break;
      case 'PHONE': {
        const digits = keyword.replace(/\D/g, '');
        // 숫자가 하나도 없으면 맞는 번호가 없다 — 빈 문자열 contains 는 모든 행에 맞는다.
        and.push(
          digits
            ? { status: 'ACTIVE', phone: { contains: digits } }
            : { customerId: { in: [] } },
        );
        break;
      }
    }
  }
  return { AND: and };
}

/**
 * 픽업오더 회원 정보 관리(메뉴 MN000202, S-CUSTLS · S-CUSTDT). 플랫폼이 회원을 보기만 한다.
 * 목록은 이름 · 이메일 · 휴대폰번호를 가리고, 상세는 가리지 않는 대신 연 관리자를 같은 트랜잭션에서 기록한다.
 */
@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async list({
    page,
    pageSize,
    ...filter
  }: ListCustomersDto): Promise<CustomerListResponseDto> {
    const where = listWhere(filter);
    const [rows, total, totalCount] = await this.prisma.$transaction([
      this.prisma.customer.findMany({
        where,
        select: {
          customerId: true,
          customerCode: true,
          status: true,
          name: true,
          email: true,
          phone: true,
          joinedAt: true,
        },
        orderBy: ORDER_BY,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.customer.count({ where }),
      this.prisma.customer.count(),
    ]);
    return {
      items: rows.map((row) => {
        // 탈퇴 회원은 행에 무엇이 남았든 내지 않는다.
        const active = row.status === 'ACTIVE';
        return {
          customerId: row.customerId,
          customerCode: row.customerCode,
          status: row.status,
          maskedName: active && row.name ? maskName(row.name) : null,
          maskedEmail: active && row.email ? maskEmail(row.email) : null,
          maskedPhone: active && row.phone ? maskPhone(row.phone) : null,
          joinedAt: row.joinedAt,
        };
      }),
      total,
      totalCount,
    };
  }

  /** 상세. 열람 기록을 같은 트랜잭션에서 넣는다 — 기록이 실패하면 상세도 주지 않는다. CI · 비밀번호는 읽지 않는다. */
  async detail(
    customerId: number,
    viewerAccountId: number,
  ): Promise<CustomerDetailResponseDto> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.customer.findUnique({
        where: { customerId },
        select: {
          customerId: true,
          customerCode: true,
          status: true,
          name: true,
          email: true,
          phone: true,
          joinedAt: true,
          lastLoginAt: true,
          withdrawnAt: true,
          withdrawalReasons: true,
          marketingPushAgreed: true,
          marketingPushChangedAt: true,
          marketingSmsAgreed: true,
          marketingSmsChangedAt: true,
          locationAgreed: true,
          locationChangedAt: true,
          termsAgreements: {
            where: {
              termsVersion: {
                termsTypeCode: { in: [...CUSTOMER_TERMS_TYPES] },
              },
            },
            select: {
              agreedAt: true,
              termsVersion: { select: { termsTypeCode: true, version: true } },
            },
            orderBy: [
              { agreedAt: 'desc' },
              { customerTermsAgreementId: 'desc' },
            ],
          },
        },
      });
      if (!row) throw new NotFoundException(CUSTOMER_NOT_FOUND);
      await tx.customerViewLog.create({
        data: { customerId, viewerAccountId },
      });

      const active = row.status === 'ACTIVE';
      const consent = (
        agreed: boolean | null,
        changedAt: Date | null,
      ): CustomerConsentStateResponseDto => ({
        agreed: agreed === true,
        changedAt,
      });
      return {
        customerId: row.customerId,
        customerCode: row.customerCode,
        status: row.status,
        name: active ? row.name : null,
        email: active ? row.email : null,
        phone: active && row.phone ? formatPhone(row.phone) : null,
        joinedAt: row.joinedAt,
        lastLoginAt: row.lastLoginAt,
        // 종류마다 가장 최근 동의 하나(최신순으로 읽어 처음 나온 것).
        terms: CUSTOMER_TERMS_TYPES.flatMap((termsType) => {
          const latest = row.termsAgreements.find(
            (t) => t.termsVersion.termsTypeCode === termsType,
          );
          return latest
            ? [
                {
                  termsType,
                  version: latest.termsVersion.version,
                  agreedAt: latest.agreedAt,
                },
              ]
            : [];
        }),
        consents: active
          ? {
              marketingPush: consent(
                row.marketingPushAgreed,
                row.marketingPushChangedAt,
              ),
              marketingSms: consent(
                row.marketingSmsAgreed,
                row.marketingSmsChangedAt,
              ),
              location: consent(row.locationAgreed, row.locationChangedAt),
            }
          : null,
        withdrawnAt: row.withdrawnAt,
        withdrawalReasons: row.withdrawalReasons,
      };
    });
  }
}
