import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { kstToday } from '../../staff-members/kst-date';
import { CustomerError } from './customer-rules';

/** 고객 앱 약관. terms_versions 의 유형 코드(공통코드 TERMS_TYPE)다. */
export const PICKUP_TERMS_TYPES = [
  'PICKUP_SERVICE',
  'PICKUP_PRIVACY',
  'PICKUP_THIRD_PARTY',
  'PICKUP_POLICY',
  'PICKUP_LOCATION',
  'PICKUP_FINANCE',
  'PICKUP_MARKETING',
] as const;
export type PickupTermsType = (typeof PICKUP_TERMS_TYPES)[number];

@Injectable()
export class CustomerTermsService {
  constructor(private readonly prisma: PrismaService) {}

  /** 지금 시행 중인 버전. 없으면 null 이다. */
  current(
    type: PickupTermsType,
    client: Pick<Prisma.TransactionClient, 'termsVersion'> = this.prisma,
  ) {
    return client.termsVersion.findFirst({
      where: {
        termsTypeCode: type,
        isActive: true,
        isDeleted: false,
        effectiveDate: { lte: kstToday() },
      },
      orderBy: [{ effectiveDate: 'desc' }, { termsVersionId: 'desc' }],
      select: {
        termsVersionId: true,
        title: true,
        version: true,
        content: true,
      },
    });
  }

  /** 가장 최근에 동의한 버전. 동의한 적이 없으면 null 이다. */
  async agreedVersion(
    tx: Prisma.TransactionClient,
    customerId: number,
    type: PickupTermsType,
  ): Promise<string | null> {
    const latest = await tx.customerTermsAgreement.findFirst({
      where: { customerId, termsVersion: { termsTypeCode: type } },
      orderBy: [{ agreedAt: 'desc' }, { customerTermsAgreementId: 'desc' }],
      select: { termsVersion: { select: { version: true } } },
    });
    return latest?.termsVersion.version ?? null;
  }

  /** 화면에 보인 버전이 지금 버전이면 동의를 저장한다. 다르면 다시 동의를 받아야 한다(MBR-47). */
  async agree(
    tx: Prisma.TransactionClient,
    customerId: number,
    shown: { type: PickupTermsType; version: string | undefined }[],
    agreedAt: Date,
  ): Promise<void> {
    for (const { type, version } of shown) {
      const terms = await this.current(type, tx);
      if (!terms || terms.version !== version)
        throw new CustomerError('TERMS_CHANGED');
      await tx.customerTermsAgreement.create({
        data: { customerId, termsVersionId: terms.termsVersionId, agreedAt },
      });
    }
  }
}
