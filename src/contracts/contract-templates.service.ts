import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AdminScopeService,
  hidesPersonalData,
} from '../admin-scope/admin-scope.service';
import { ACCOUNT_UNAVAILABLE_MESSAGE } from '../auth/access-messages';
import {
  BP_NOT_FOUND_MESSAGE,
  type TargetBpContext,
} from '../auth/menu-permission.guard';
import { PrismaService } from '../prisma/prisma.service';
import { hhmm } from './contract-terms';
import { checkWorkDay, ContractsService } from './contracts.service';
import { checkTaxFreeLimits, needsTaxFreeLimitCheck } from './tax-free-limit';
import type {
  ContractTemplateDetailDto,
  ContractTemplateGroupDto,
  ContractTemplateListResponseDto,
  ContractTemplateSummaryDto,
  SaveContractTemplateDto,
} from './dto/contract-template.dto';

const TEMPLATE_NOT_FOUND = '근로계약서 템플릿을 찾을 수 없습니다.';
const STORE_NOT_FOUND = '근무지 점포를 찾을 수 없습니다.';

// time 컬럼은 1970-01-01 의 그 시각으로 넘긴다(근로계약과 같다)
const toTime = (hm: string) => new Date(`1970-01-01T${hm}:00.000Z`);
const hours = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());

// 근무 요일은 요일 순서로(enum 선언 순서 MON → SUN) — 저장 응답과 상세가 같은 순서다
const WITH_WORK_DAYS = {
  workDays: { orderBy: { weekday: 'asc' } },
} satisfies Prisma.ContractTemplateInclude;

type TemplateRow = Prisma.ContractTemplateGetPayload<{
  include: typeof WITH_WORK_DAYS;
}>;

/**
 * 근로계약서 작성 템플릿(WHALEERP-816). 작성 화면이 근로 조건을 이름 붙여 저장하고 불러온다. 탭 BP 단위이고, 근무지가 없거나 근무지가
 * 내 관리 범위 안인 템플릿만 보고 · 고치고 · 지운다 — 범위는 근무지 선택지(GET /contracts/store-options)와 같다(본사 역할에게 개인정보가
 * 가려지는 가맹 점포는 뺀다). 운영 중인지는 보지 않는다 — 불러오는 화면이 선택지에 없는 근무지를 비운다.
 * 저장은 형식 · 범위만 본다(임시저장과 같다). 최저임금 · 주휴일 · 수습 조건은 그 값으로 근로계약을 저장할 때 본다.
 */
@Injectable()
export class ContractTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AdminScopeService,
    private readonly contracts: ContractsService,
  ) {}

  async list(
    adminAccountId: number,
    bp: TargetBpContext,
  ): Promise<ContractTemplateListResponseDto> {
    const { where } = await this.visible(adminAccountId, bp);
    const rows = await this.prisma.contractTemplate.findMany({
      where,
      orderBy: [{ name: 'asc' }, { contractTemplateId: 'asc' }],
    });
    const names = await this.namesOf(rows);
    const groups = new Map<number | null, ContractTemplateGroupDto>();
    for (const row of rows) {
      const item = summaryOf(row, names);
      const group = groups.get(item.storeId) ?? {
        storeId: item.storeId,
        storeName: item.storeName,
        items: [],
      };
      group.items.push(item);
      groups.set(item.storeId, group);
    }
    return { groups: [...groups.values()].sort(byStore) };
  }

  async get(
    adminAccountId: number,
    contractTemplateId: number,
    bp: TargetBpContext,
  ): Promise<ContractTemplateDetailDto> {
    const { where } = await this.visible(adminAccountId, bp);
    return this.detailOf(await this.find(contractTemplateId, where));
  }

  async create(
    dto: SaveContractTemplateDto,
    adminAccountId: number,
    bp: TargetBpContext,
  ): Promise<ContractTemplateDetailDto> {
    await this.checkSave(dto, adminAccountId, bp, null);
    const row = await this.prisma
      .$transaction(async (tx) => {
        await lockLiveScope(tx, bp.bpCodeId, dto.storeId);
        return tx.contractTemplate.create({
          data: {
            ...fieldsOf(dto),
            bpCodeId: bp.bpCodeId,
            createdBy: adminAccountId,
            modifiedBy: adminAccountId,
            workDays: { create: workDayRows(dto) },
          },
          include: WITH_WORK_DAYS,
        });
      })
      .catch(raceNameTaken);
    return this.detailOf(row);
  }

  /** 덮어쓰기 — 칸을 모두 본문 값으로 바꾸고(빠진 칸은 비운다) 근무 요일을 갈아 끼운다 */
  async update(
    contractTemplateId: number,
    dto: SaveContractTemplateDto,
    adminAccountId: number,
    bp: TargetBpContext,
  ): Promise<ContractTemplateDetailDto> {
    const where = await this.checkSave(
      dto,
      adminAccountId,
      bp,
      contractTemplateId,
    );
    const row = await this.prisma
      .$transaction(async (tx) => {
        await lockLiveScope(tx, bp.bpCodeId, dto.storeId);
        // 템플릿 행을 근무 요일보다 먼저 잠근다 — 같은 템플릿의 덮어쓰기 둘이 겹치면 뒤의 것이 여기서 기다렸다가
        // 앞의 것이 넣은 근무 요일까지 지운다(먼저 지우면 그 행을 못 보고 같은 요일을 또 넣어 기본키가 부딪친다)
        await tx.$queryRaw`
          SELECT 1 FROM contract_templates WHERE contract_template_id = ${contractTemplateId} FOR UPDATE`;
        // 잠근 뒤 아직 내가 보는 템플릿인지 다시 본다 — 그사이 다른 관리자가 범위 밖 근무지로 옮겼을 수 있다
        if (
          !(await tx.contractTemplate.findFirst({
            where: { contractTemplateId, ...where },
            select: { contractTemplateId: true },
          }))
        )
          throw new NotFoundException(TEMPLATE_NOT_FOUND);
        await tx.contractTemplateWorkDay.deleteMany({
          where: { contractTemplateId },
        });
        return tx.contractTemplate.update({
          where: { contractTemplateId },
          data: {
            ...fieldsOf(dto),
            modifiedBy: adminAccountId,
            modifiedAt: new Date(),
            workDays: { create: workDayRows(dto) },
          },
          include: WITH_WORK_DAYS,
        });
      })
      .catch(raceTemplateGone)
      .catch(raceNameTaken);
    return this.detailOf(row);
  }

  async remove(
    contractTemplateId: number,
    adminAccountId: number,
    bp: TargetBpContext,
  ): Promise<void> {
    const { where } = await this.visible(adminAccountId, bp);
    await this.find(contractTemplateId, where);
    // 근무 요일은 외래키 ON DELETE CASCADE 로 함께 지워진다. 확인 뒤 다른 요청이 먼저 지웠거나 범위 밖 근무지로
    // 옮겼으면(같은 조건으로 지운다) 404
    const { count } = await this.prisma.contractTemplate.deleteMany({
      where: { contractTemplateId, ...where },
    });
    if (count === 0) throw new NotFoundException(TEMPLATE_NOT_FOUND);
  }

  /** 내가 보는 템플릿 조건(탭 BP 이고 근무지가 없거나 보이는 근무지)과 보이는 근무지 */
  private async visible(
    adminAccountId: number,
    bp: TargetBpContext,
  ): Promise<{ where: Prisma.ContractTemplateWhereInput; storeIds: number[] }> {
    await this.contracts.checkTargetBp(bp);
    const manageable = await this.scope.getManageableStores(adminAccountId, bp);
    if (!manageable) throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
    const storeIds = manageable.stores
      // 근무지 선택지와 같다 — 직원이 아직 없어 동의 없음으로 점포 단위 판단
      .filter((s) => !hidesPersonalData(manageable.roleTypeCode, s, false))
      .map((s) => s.storeId);
    return {
      where: {
        bpCodeId: bp.bpCodeId,
        OR: [{ storeId: null }, { storeId: { in: storeIds } }],
      },
      storeIds,
    };
  }

  private async find(
    contractTemplateId: number,
    where: Prisma.ContractTemplateWhereInput,
  ): Promise<TemplateRow> {
    const row = await this.prisma.contractTemplate.findFirst({
      where: { contractTemplateId, ...where },
      include: WITH_WORK_DAYS,
    });
    if (!row) throw new NotFoundException(TEMPLATE_NOT_FOUND);
    return row;
  }

  /**
   * 저장 · 덮어쓰기 검사 — 덮어쓸 템플릿이 보이는지(contractTemplateId, 새로 만들면 null), 근무지가 보이는 근무지인지, 근무 요일 ·
   * 수습 짝, 이름이 탭 BP 의 다른 템플릿과 겹치는지
   */
  private async checkSave(
    dto: SaveContractTemplateDto,
    adminAccountId: number,
    bp: TargetBpContext,
    contractTemplateId: number | null,
  ): Promise<Prisma.ContractTemplateWhereInput> {
    const { where, storeIds } = await this.visible(adminAccountId, bp);
    if (contractTemplateId !== null) await this.find(contractTemplateId, where);
    if (dto.storeId != null && !storeIds.includes(dto.storeId))
      throw new NotFoundException(STORE_NOT_FOUND);
    const workDays = dto.workDays ?? [];
    if (new Set(workDays.map((d) => d.weekday)).size !== workDays.length)
      throw new BadRequestException('같은 요일을 두 번 넣었습니다.');
    workDays.forEach(checkWorkDay);
    if (
      (dto.probationMonths == null) !==
      (dto.probationWageReductionRate == null)
    )
      throw new BadRequestException('수습 기간과 임금 감액률은 함께 넣습니다.');
    // 불러온 값이 작성 화면의 입력 상한을 넘지 않게 식대 · 자가운전보조금 상한을 본다(WHALEERP-817). 템플릿은 작성 중인
    // 값이라 임시저장처럼 상한 공통코드를 쓸 수 없어도 저장한다
    if (needsTaxFreeLimitCheck(dto))
      checkTaxFreeLimits(dto, await this.contracts.taxFreeLimits(), true);
    const taken = await this.prisma.contractTemplate.findFirst({
      where: {
        bpCodeId: bp.bpCodeId,
        name: dto.name,
        ...(contractTemplateId !== null && {
          NOT: { contractTemplateId },
        }),
      },
      select: { contractTemplateId: true, storeId: true },
    });
    if (taken)
      throw nameTaken(
        taken.storeId === null || storeIds.includes(taken.storeId)
          ? taken.contractTemplateId
          : null,
      );
    return where;
  }

  private async detailOf(row: TemplateRow): Promise<ContractTemplateDetailDto> {
    const names = await this.namesOf([row]);
    return {
      ...summaryOf(row, names),
      workLocation: row.workLocation,
      jobTitle: row.jobTitle,
      workDays: row.workDays.map((d) => ({
        weekday: d.weekday,
        startTime: hhmm(d.startTime),
        endTime: hhmm(d.endTime),
        breakStartTime: d.breakStartTime && hhmm(d.breakStartTime),
        breakEndTime: d.breakEndTime && hhmm(d.breakEndTime),
      })),
      weeklyHoliday: row.weeklyHoliday,
      mealAllowanceAmount: row.mealAllowanceAmount,
      carAllowanceAmount: row.carAllowanceAmount,
      childcareAllowanceAmount: row.childcareAllowanceAmount,
      monthlyOvertimeHours: hours(row.monthlyOvertimeHours),
      baseNightHours: hours(row.baseNightHours),
      payMonth: row.payMonth,
      payDay: row.payDay,
      payMethod: row.payMethod,
      probationMonths: row.probationMonths,
      probationWageReductionRate: row.probationWageReductionRate,
      annualLeaveTerms: row.annualLeaveTerms,
      severancePayTerms: row.severancePayTerms,
      isHealthPensionInsured: row.isHealthPensionInsured,
      isEmploymentInjuryInsured: row.isEmploymentInjuryInsured,
    };
  }

  /** 점포명 · 최종수정 관리자 이름(없으면 로그인 아이디) — 1팀 표라 관계 없이 따로 읽는다 */
  private async namesOf(
    rows: { storeId: number | null; modifiedBy: number }[],
  ): Promise<Names> {
    const storeIds = [
      ...new Set(rows.flatMap((r) => (r.storeId === null ? [] : [r.storeId]))),
    ];
    const adminIds = [...new Set(rows.map((r) => r.modifiedBy))];
    if (rows.length === 0) return { stores: new Map(), admins: new Map() };
    const [stores, admins] = await Promise.all([
      this.prisma.store.findMany({
        where: { storeId: { in: storeIds } },
        select: { storeId: true, name: true },
      }),
      this.prisma.adminAccount.findMany({
        where: { adminAccountId: { in: adminIds } },
        select: { adminAccountId: true, name: true, loginId: true },
      }),
    ]);
    return {
      stores: new Map(stores.map((s) => [s.storeId, s.name])),
      admins: new Map(
        admins.map((a) => [a.adminAccountId, a.name ?? a.loginId]),
      ),
    };
  }
}

/**
 * 이름이 겹친 저장 — 409 CONTRACT_TEMPLATE_NAME_TAKEN. 겹친 템플릿을 내가 볼 수 있으면 그 ID 를 실어 화면이 덮어쓸지 묻게 하고, 볼 수
 * 없으면(다른 점포 범위) null 이라 다른 이름을 쓰게 한다.
 */
function nameTaken(contractTemplateId: number | null): ConflictException {
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code: 'CONTRACT_TEMPLATE_NAME_TAKEN',
    message:
      contractTemplateId === null
        ? '같은 이름의 템플릿이 있습니다. 다른 이름을 입력해 주세요.'
        : '같은 이름의 템플릿이 있습니다.',
    contractTemplateId,
  });
}

/**
 * 검사와 저장 사이에 같은 이름이 먼저 저장됐다(BP 고유 인덱스) — 그 템플릿이 누구 것인지 다시 읽지 않고 ID 없이 409 로 답한다.
 * 다시 저장하면 검사가 ID 를 싣는다.
 */
function raceNameTaken(e: unknown): never {
  if (
    e instanceof Prisma.PrismaClientKnownRequestError &&
    e.code === 'P2002' &&
    isNameKeyViolation(e)
  )
    throw nameTaken(null);
  throw e;
}

/** pg 어댑터가 담는 충돌 제약 — 이름이 있으면 이름, 없으면 칸으로 본다(bp-admins 의 isEmailKeyViolation 과 같다) */
function isNameKeyViolation(e: Prisma.PrismaClientKnownRequestError): boolean {
  const constraint = (
    e.meta?.driverAdapterError as
      | { cause?: { constraint?: { index?: string; fields?: string[] } } }
      | undefined
  )?.cause?.constraint;
  return (
    constraint?.index === 'contract_templates_bp_code_id_name_key' ||
    (constraint?.index === undefined && !!constraint?.fields?.includes('name'))
  );
}

/**
 * 탭 BP 행과 근무지 점포 행을 FOR SHARE 로 잠그고 그사이 지워지지 않았는지 다시 본다 — BP 삭제 · 점포 삭제(FOR UPDATE
 * 뒤 그 템플릿을 지운다)와 겹쳐 지운 BP · 점포의 템플릿이 남지 않게. 쓰기 트랜잭션의 맨 앞이고 순서는 BP → 점포 →
 * 템플릿(BP 삭제 · 점포 삭제와 같은 순서).
 */
async function lockLiveScope(
  tx: Prisma.TransactionClient,
  bpCodeId: number,
  storeId: number | null | undefined,
): Promise<void> {
  const [bp] = await tx.$queryRaw<{ isDeleted: boolean }[]>`
    SELECT is_deleted AS "isDeleted" FROM bp_codes WHERE bp_code_id = ${bpCodeId} FOR SHARE`;
  if (!bp || bp.isDeleted) throw new NotFoundException(BP_NOT_FOUND_MESSAGE);
  // 근무지 없는 템플릿(빠졌거나 null)은 점포를 잠그지 않는다
  if (storeId == null) return;
  const [store] = await tx.$queryRaw<{ isDeleted: boolean }[]>`
    SELECT is_deleted AS "isDeleted" FROM stores WHERE store_id = ${storeId} FOR SHARE`;
  if (!store || store.isDeleted) throw new NotFoundException(STORE_NOT_FOUND);
}

/** 근무지 없는 묶음이 맨 앞, 그다음 점포 이름순(같으면 점포 ID 순) */
function byStore(
  a: ContractTemplateGroupDto,
  b: ContractTemplateGroupDto,
): number {
  if (a.storeId === null || b.storeId === null)
    return (a.storeId === null ? 0 : 1) - (b.storeId === null ? 0 : 1);
  return (
    (a.storeName ?? '').localeCompare(b.storeName ?? '', 'ko') ||
    a.storeId - b.storeId
  );
}

/** 확인과 덮어쓰기 사이에 다른 요청이 템플릿을 지웠다(P2025) — 500 이 아니라 404 */
function raceTemplateGone(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')
    throw new NotFoundException(TEMPLATE_NOT_FOUND);
  throw e;
}

type Names = { stores: Map<number, string>; admins: Map<number, string> };

function summaryOf(
  row: Omit<TemplateRow, 'workDays'>,
  names: Names,
): ContractTemplateSummaryDto {
  return {
    contractTemplateId: row.contractTemplateId,
    name: row.name,
    storeId: row.storeId,
    storeName:
      row.storeId === null ? null : (names.stores.get(row.storeId) ?? null),
    employmentType: row.employmentType,
    wageAmount: row.wageAmount,
    modifiedAt: row.modifiedAt.toISOString(),
    modifiedBy: names.admins.get(row.modifiedBy) ?? null,
  };
}

/** 본문의 칸 — 빠진 칸은 비운다(덮어쓰기가 앞 값을 남기지 않게) */
const fieldsOf = (dto: SaveContractTemplateDto) => ({
  name: dto.name,
  storeId: dto.storeId ?? null,
  workLocation: dto.workLocation ?? null,
  employmentType: dto.employmentType ?? null,
  jobTitle: dto.jobTitle ?? null,
  weeklyHoliday: dto.weeklyHoliday ?? null,
  wageAmount: dto.wageAmount ?? null,
  mealAllowanceAmount: dto.mealAllowanceAmount ?? null,
  carAllowanceAmount: dto.carAllowanceAmount ?? null,
  childcareAllowanceAmount: dto.childcareAllowanceAmount ?? null,
  monthlyOvertimeHours: dto.monthlyOvertimeHours ?? null,
  baseNightHours: dto.baseNightHours ?? null,
  payMonth: dto.payMonth ?? null,
  payDay: dto.payDay ?? null,
  payMethod: dto.payMethod ?? null,
  probationMonths: dto.probationMonths ?? null,
  probationWageReductionRate: dto.probationWageReductionRate ?? null,
  annualLeaveTerms: dto.annualLeaveTerms ?? null,
  severancePayTerms: dto.severancePayTerms ?? null,
  isHealthPensionInsured: dto.isHealthPensionInsured ?? null,
  isEmploymentInjuryInsured: dto.isEmploymentInjuryInsured ?? null,
});

const workDayRows = (dto: SaveContractTemplateDto) =>
  (dto.workDays ?? []).map((d) => ({
    weekday: d.weekday,
    startTime: toTime(d.startTime),
    endTime: toTime(d.endTime),
    breakStartTime: d.breakStartTime ? toTime(d.breakStartTime) : null,
    breakEndTime: d.breakEndTime ? toTime(d.breakEndTime) : null,
  }));
