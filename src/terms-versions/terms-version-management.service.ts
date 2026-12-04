import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { adminNames } from '../common/admin-names';
import { CodesService } from '../codes/codes.service';
import { PrismaService } from '../prisma/prisma.service';
import { kstToday, parseDateOnly } from '../staff-members/kst-date';
import type {
  CreateTermsVersionDto,
  UpdateTermsVersionDto,
} from './dto/save-terms-version.dto';
import type {
  ManagedTermsVersionDetailResponseDto,
  ManagedTermsVersionListResponseDto,
  ManagedTermsVersionResponseDto,
  TermsTypeListResponseDto,
  TermsVersionBriefResponseDto,
} from './dto/terms-version-management.response.dto';
import {
  agreementSourceOf,
  compareVersions,
  effectiveDateError,
  reagreementError,
  type TermsVersionState,
  termsStatesOf,
  nextVersionOf,
  versionOrderError,
} from './terms-version-rules';

export const TERMS_VERSION_NOT_FOUND = '약관 버전을 찾을 수 없습니다.';
const TYPE_NOT_FOUND = '약관 유형을 찾을 수 없습니다.';
const TYPE_WITHOUT_SOURCE =
  '동의 이력을 남길 곳이 정해지지 않은 약관 유형입니다.';

const ROW = {
  termsVersionId: true,
  termsTypeCode: true,
  version: true,
  title: true,
  effectiveDate: true,
  isActive: true,
  isReagreementRequired: true,
  createdAt: true,
  createdBy: true,
  updatedAt: true,
  updatedBy: true,
} as const satisfies Prisma.TermsVersionSelect;

type Row = Prisma.TermsVersionGetPayload<{ select: typeof ROW }>;

const ymd = (date: Date) => date.toISOString().slice(0, 10);

const higherFirst = (a: Row, b: Row) =>
  compareVersions(b.version, a.version) || b.termsVersionId - a.termsVersionId;

/**
 * 이용약관 관리(`/terms-versions`, 플랫폼 · 목업 docs/mockup/system/terms.html). 플랫폼 운영자가 약관 버전을 등록 · 수정 · 삭제한다.
 * - 새 버전은 꺼진 채로(is_active = false) 들어가고, 전환 배치(매시, TermsVersionActivationService)가 시행일에 켠다 — 그 전까지
 *   공개 약관 API 와 동의를 남기는 곳은 지금 버전을 그대로 쓴다.
 * - 시행 예정 버전만 고치고 지운다. 적용 중 · 지난 버전은 동의 이력이 가리키므로 읽기만 하고, 문구를 바꾸려면 새 버전을 등록한다.
 * - 쓰는 경로는 유형마다 advisory lock 을 잡는다 — 두 운영자가 같은 유형에 시행일을 겹쳐 넣거나 같은 번호를 넣는 것을 막는다.
 */
@Injectable()
export class TermsVersionManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodesService,
  ) {}

  /** 왼쪽 약관 유형 — 플랫폼 공통코드 `TERMS_TYPE` 순서대로 */
  async types(): Promise<TermsTypeListResponseDto> {
    const types = await this.typeList();
    // 지운 버전도 읽는다 — 다음 번호(nextVersion)는 지운 번호까지 넘어야 한다. 나머지는 지우지 않은 것만 본다.
    const rows = await this.prisma.termsVersion.findMany({
      where: { termsTypeCode: { in: types.map((t) => t.value) } },
      select: { ...ROW, isDeleted: true },
    });
    const today = kstToday();
    const items = types.map((type) => {
      const all = rows.filter((r) => r.termsTypeCode === type.value);
      const own = all.filter((r) => !r.isDeleted);
      const states = termsStatesOf(own, today);
      const active = own.find((r) => states.get(r.termsVersionId) === 'ACTIVE');
      const scheduled = own
        .filter((r) => states.get(r.termsVersionId) === 'SCHEDULED')
        .sort(
          (a, b) => a.effectiveDate.getTime() - b.effectiveDate.getTime(),
        )[0];
      return {
        termsTypeCode: type.value,
        label: type.label,
        activeVersion: active ? brief(active) : null,
        scheduledVersion: scheduled ? brief(scheduled) : null,
        versionCount: own.length,
        nextVersion: nextVersionOf(all.map((r) => r.version)),
      };
    });
    return { items, total: items.length };
  }

  /** 한 유형의 버전 목록 — 버전 번호가 높은 것부터 */
  async list(
    termsTypeCode: string,
  ): Promise<ManagedTermsVersionListResponseDto> {
    await this.assertType(termsTypeCode);
    const rows = await this.prisma.termsVersion.findMany({
      where: { termsTypeCode, isDeleted: false },
      select: ROW,
    });
    const states = termsStatesOf(rows, kstToday());
    const names = await adminNames(
      this.prisma,
      rows.flatMap((r) => [r.createdBy, r.updatedBy]),
    );
    const items = [...rows]
      .sort(higherFirst)
      .map((r) => toResponse(r, states.get(r.termsVersionId)!, names));
    return { items, total: items.length };
  }

  async detail(id: number): Promise<ManagedTermsVersionDetailResponseDto> {
    const row = await this.prisma.termsVersion.findFirst({
      where: { termsVersionId: id, isDeleted: false },
      select: { ...ROW, content: true },
    });
    if (!row) throw new NotFoundException(TERMS_VERSION_NOT_FOUND);
    const siblings = await this.prisma.termsVersion.findMany({
      where: { termsTypeCode: row.termsTypeCode, isDeleted: false },
      select: ROW,
    });
    const state = termsStatesOf(siblings, kstToday()).get(id) ?? 'PAST';
    const names = await adminNames(this.prisma, [row.createdBy, row.updatedBy]);
    return { ...toResponse(row, state, names), content: row.content };
  }

  async create(
    by: number,
    dto: CreateTermsVersionDto,
  ): Promise<{ termsVersionId: number }> {
    await this.assertType(dto.termsTypeCode);
    // 공통코드에 유형을 더해도 동의를 남길 곳(agreementSourceOf)이 없으면 전환 배치 간주 동의 · 동의 이력이 조용히 비므로 받지 않는다
    if (!agreementSourceOf(dto.termsTypeCode))
      throw new BadRequestException(TYPE_WITHOUT_SOURCE);
    assertReagreement(dto.termsTypeCode, dto.isReagreementRequired);
    const effectiveDate = dateOf(dto.effectiveDate);
    return this.prisma.$transaction(async (tx) => {
      await lockType(tx, dto.termsTypeCode);
      // 지운 버전의 번호도 다시 쓰지 않는다 — (유형, 버전) 고유 인덱스가 삭제 행까지 본다
      const taken = await tx.termsVersion.findFirst({
        where: { termsTypeCode: dto.termsTypeCode, version: dto.version },
        select: { termsVersionId: true },
      });
      if (taken) throw new ConflictException('이미 있는 버전입니다.');
      const existing = await tx.termsVersion.findMany({
        where: { termsTypeCode: dto.termsTypeCode },
        select: { version: true },
      });
      const orderError = versionOrderError(
        dto.version,
        existing.map((e) => e.version),
      );
      if (orderError) throw new BadRequestException(orderError);
      await assertEffectiveDate(
        tx,
        dto.termsTypeCode,
        dto.version,
        effectiveDate,
        null,
      );
      return tx.termsVersion.create({
        data: {
          termsTypeCode: dto.termsTypeCode,
          version: dto.version,
          title: dto.title,
          effectiveDate,
          content: dto.content,
          isReagreementRequired: dto.isReagreementRequired,
          isActive: false,
          createdBy: by,
        },
        select: { termsVersionId: true },
      });
    });
  }

  async update(
    by: number,
    id: number,
    dto: UpdateTermsVersionDto,
  ): Promise<void> {
    const effectiveDate = dateOf(dto.effectiveDate);
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockScheduled(
        tx,
        id,
        '시행 예정 버전만 고칠 수 있습니다.',
      );
      assertReagreement(row.termsTypeCode, dto.isReagreementRequired);
      await assertEffectiveDate(
        tx,
        row.termsTypeCode,
        row.version,
        effectiveDate,
        id,
      );
      await tx.termsVersion.update({
        where: { termsVersionId: id },
        data: {
          title: dto.title,
          effectiveDate,
          content: dto.content,
          isReagreementRequired: dto.isReagreementRequired,
          updatedBy: by,
        },
      });
    });
  }

  async remove(by: number, id: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockScheduled(tx, id, '시행 예정 버전만 지울 수 있습니다.');
      await tx.termsVersion.update({
        where: { termsVersionId: id },
        data: { isDeleted: true, updatedBy: by },
      });
    });
  }

  /**
   * 버전을 읽고 그 유형을 잠근 뒤, 잠근 상태에서 다시 읽어 시행 예정인지 본다 — 잠그기 전에 전환 배치가 켰을 수 있다.
   * 시행 예정 = 꺼져 있고 시행일이 오늘(한국) 뒤.
   */
  private async lockScheduled(
    tx: Prisma.TransactionClient,
    id: number,
    message: string,
  ): Promise<Row> {
    const where = { termsVersionId: id, isDeleted: false };
    const first = await tx.termsVersion.findFirst({ where, select: ROW });
    if (!first) throw new NotFoundException(TERMS_VERSION_NOT_FOUND);
    await lockType(tx, first.termsTypeCode);
    // 잠그는 사이 다른 운영자가 지웠으면 없다
    const row = await tx.termsVersion.findFirst({ where, select: ROW });
    if (!row) throw new NotFoundException(TERMS_VERSION_NOT_FOUND);
    if (row.isActive || row.effectiveDate <= kstToday())
      throw new ConflictException(message);
    return row;
  }

  private async typeList() {
    return (await this.codes.forPlatform(['TERMS_TYPE'])).TERMS_TYPE;
  }

  private async assertType(termsTypeCode: string): Promise<void> {
    const types = await this.typeList();
    if (!types.some((t) => t.value === termsTypeCode))
      throw new BadRequestException(TYPE_NOT_FOUND);
  }
}

/** 같은 유형에 쓰는 경로끼리 차례로 — 전환 배치(TermsVersionActivationService) · 관리자 재동의도 같은 키를 잡는다 */
export async function lockType(
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  termsTypeCode: string,
): Promise<void> {
  const key = `terms_versions:${termsTypeCode}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

async function assertEffectiveDate(
  tx: Prisma.TransactionClient,
  termsTypeCode: string,
  version: string,
  effectiveDate: Date,
  self: number | null,
): Promise<void> {
  const others = await tx.termsVersion.findMany({
    where: {
      termsTypeCode,
      isDeleted: false,
      ...(self === null ? {} : { termsVersionId: { not: self } }),
    },
    select: { version: true, effectiveDate: true },
  });
  const error = effectiveDateError(effectiveDate, version, others, kstToday());
  if (error) throw new BadRequestException(error);
}

function assertReagreement(termsTypeCode: string, required: boolean): void {
  const error = reagreementError(termsTypeCode, required);
  if (error) throw new BadRequestException(error);
}

/** DTO 가 모양 · 달력을 이미 봤다 */
function dateOf(raw: string): Date {
  const date = parseDateOnly(raw);
  if (!date) throw new BadRequestException('시행일을 선택해 주세요.');
  return date;
}

function brief(row: Row): TermsVersionBriefResponseDto {
  return {
    termsVersionId: row.termsVersionId,
    version: row.version,
    effectiveDate: ymd(row.effectiveDate),
  };
}

function toResponse(
  row: Row,
  state: TermsVersionState,
  names: Map<number | null, string | null>,
): ManagedTermsVersionResponseDto {
  // 등록할 때는 수정자를 비워 둔다 — 수정자가 있어야 고친 적이 있는 것이다(updated_at 은 등록 때도 찍힌다)
  const edited = row.updatedBy !== null;
  return {
    termsVersionId: row.termsVersionId,
    termsTypeCode: row.termsTypeCode,
    version: row.version,
    title: row.title,
    effectiveDate: ymd(row.effectiveDate),
    state,
    isReagreementRequired: row.isReagreementRequired,
    createdAt: row.createdAt.toISOString(),
    createdByName: names.get(row.createdBy) ?? null,
    updatedAt: edited ? row.updatedAt.toISOString() : null,
    updatedByName: edited ? (names.get(row.updatedBy) ?? null) : null,
  };
}
