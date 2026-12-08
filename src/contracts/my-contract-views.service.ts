import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dateOnly } from '../common/date-only';
import { PrismaService } from '../prisma/prisma.service';
import { storeNames } from '../payslips/payslip-shared';
import { article2Of, snapshotOf } from './contract-files.service';
import { isOperatingStore } from './contract-store-open';
import { contractArticles } from './contract-template';
import { CONTRACT_TERMS_SELECT, contractTermsOf } from './contract-terms';
import { employedOn, signDeadlinePassed } from './contract-status';
import { addDays, kstToday } from '../staff-members/kst-date';
import type {
  MyContractDetailDto,
  MyContractListItemDto,
  MyContractListResponseDto,
} from './dto/my-contract-view.dto';
import {
  accountIdentityOf,
  EMPTY_CONTRACT_IDENTITY,
  identityMismatches,
} from './identity-match';
import {
  MY_CONTRACT_NOT_FOUND,
  myVisibleContractWhere,
  myDocumentWhere,
} from './my-contract-scope';

/** 목록 · 상세가 같이 읽는 칸 */
const ITEM_SELECT = {
  contractId: true,
  status: true,
  staffMemberId: true,
  storeId: true,
  employmentType: true,
  contractMethod: true,
  startDate: true,
  endDate: true,
  sentAt: true,
  signDeadlineAt: true,
  // 지금 상태가 된 시각 — 마지막 이력 한 줄. 같은 시각이면 나중에 쓴 줄
  contractStatusHistories: {
    orderBy: [{ changedAt: 'desc' }, { contractStatusHistoryId: 'desc' }],
    take: 1,
    select: { fromStatus: true, toStatus: true, changedAt: true },
  },
  staffMember: {
    select: { employmentStatus: true, retiredDate: true, employmentType: true },
  },
} satisfies Prisma.ContractSelect;

type ItemRow = Prisma.ContractGetPayload<{ select: typeof ITEM_SELECT }>;

/**
 * 목록만 더 읽는 칸 — 근무 종료일을 정한다. 이 계약을 이은 재계약(날인한 적 있는 것) 중 가장 먼저 시작하는 것과, 이 계약이
 * 날인된 적이 있는지(종료 이력이 없는 옛 종료를 가린다)
 */
const LIST_SELECT = {
  ...ITEM_SELECT,
  // 날인한 적 있는 재계약 — 날인 뒤 관리자가 대체 · 종료한 것도 그 시작일까지 이 계약이 이어졌다(SIGNED_ONCE 는 배치 종료만 센다)
  contractsAsPrevious: {
    where: {
      OR: [
        { status: 'SIGNED' },
        {
          status: 'ENDED',
          // 서명 완료에서 닫혔거나, 종료 이력 없이 되돌린 옛 계약이라도 서명 완료로 간 적이 있다
          contractStatusHistories: {
            some: { OR: [{ fromStatus: 'SIGNED' }, { toStatus: 'SIGNED' }] },
          },
        },
      ],
    },
    orderBy: [{ startDate: 'asc' }, { contractId: 'asc' }],
    take: 1,
    select: { startDate: true },
  },
  // 서명 완료를 거친 이력 수 — 서명 완료로 넣은 옛 계약은 서명 완료로 간 줄이 없어 서명 완료에서 나간 줄도 센다(SIGNED_ONCE 와 같은 뜻)
  _count: {
    select: {
      contractStatusHistories: {
        where: { OR: [{ toStatus: 'SIGNED' }, { fromStatus: 'SIGNED' }] },
      },
    },
  },
} satisfies Prisma.ContractSelect;

type ListRow = Prisma.ContractGetPayload<{ select: typeof LIST_SELECT }>;

/**
 * 직원 앱의 근로계약 목록 · 상세(WHALEERP-610). 직원 토큰만 — 컨트롤러가 막는다. 날인 · 거부 · 수정 요청은
 * MyContractsService(145)이고, 날인할 수 있는지 · 본인 대조는 그쪽과 같은 함수로 미리 보인다.
 * 남의 계약 · 소속 확인 대기 계약 · 임시저장 · 발송 대기는 없는 것과 같다(404, 목록에서 빠짐).
 */
@Injectable()
export class MyContractViewsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 내 계약 전부(몇 건뿐이라 나누지 않는다). 서명 대기(기한이 급한 순) · 수정 요청 → 서명 완료(최근 것부터) → 끝난 계약
   * (근무 종료일이 늦은 것부터)
   */
  async list(
    accountId: number,
    now = new Date(),
  ): Promise<MyContractListResponseDto> {
    // 관계를 한 트랜잭션에서 차례로 읽는다 — 밖에서 읽으면 Prisma 가 동시에 보내 연결이 하나인 PGlite(e2e)가 끊는다
    const { rows, storeName } = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.contract.findMany({
        where: myVisibleContractWhere(accountId),
        select: LIST_SELECT,
      });
      return {
        rows,
        storeName: await storeNames(
          tx,
          rows.map((r) => r.storeId),
        ),
      };
    });
    const ranked = rows.map((r) => {
      const base = itemOf(r, storeName(r.storeId), now);
      const item = { ...base, workEndDate: workEndDateOf(r, base, now) };
      return { item, group: groupOf(item, r, now) };
    });
    // 기한이 없으면 뒤로(날인 대기). 처리 시각이 없으면(이력 없이 되돌린 계약) 발송 일시로 줄 세운다
    const deadline = (i: MyContractListItemDto) => i.signDeadlineAt ?? '9999';
    const recent = (i: MyContractListItemDto) =>
      i.processedAt ?? i.sentAt ?? '';
    // 끝난 계약 — 근무가 끝난 계약은 근무 종료일, 나머지(거부 · 만료 · 날인할 수 없는 서명 대기 · 날인 전에 닫힌 종료)는
    // 계약 종료일, 없으면 처리 일자
    const ended = (i: MyContractListItemDto) =>
      i.workEndDate ?? i.endDate ?? kstDateOf(recent(i)) ?? '';
    ranked.sort(
      ({ item: a, group }, { item: b, group: other }) =>
        group - other ||
        (a.awaitingSignature
          ? deadline(a).localeCompare(deadline(b))
          : group === ENDED_GROUP
            ? ended(b).localeCompare(ended(a))
            : 0) ||
        recent(b).localeCompare(recent(a)) ||
        b.contractId - a.contractId,
    );
    const items = ranked.map(({ item }) => item);
    return { items, total: items.length };
  }

  /** 내 계약 상세 — 계약서에 그릴 값 · 사업주 칸 · 본인 대조 미리보기 */
  async findOne(
    accountId: number,
    contractId: number,
    now = new Date(),
  ): Promise<MyContractDetailDto> {
    const read = await this.prisma.$transaction(async (tx) => {
      const c = await tx.contract.findFirst({
        where: { contractId, ...myVisibleContractWhere(accountId) },
        select: {
          ...ITEM_SELECT,
          ...CONTRACT_TERMS_SELECT,
          jobTitle: true,
          contractParty: {
            select: {
              enteredName: true,
              enteredPhone: true,
              enteredBirthDate: true,
              enteredGender: true,
              isForeigner: true,
              zipCode: true,
              address: true,
              addressDetail: true,
              employerName: true,
              employerCeoName: true,
              employerRegistrationNumber: true,
              employerAddress: true,
              employerAddressDetail: true,
              employerPhone: true,
              employerFixedAt: true,
              fixedWorkLocation: true,
              fixedJobTitle: true,
            },
          },
          staffMember: {
            select: {
              ...ITEM_SELECT.staffMember.select,
              jobTitle: true,
              name: true,
              phone: true,
              account: {
                select: {
                  realName: true,
                  phone: true,
                  birthDate: true,
                  gender: true,
                  isForeigner: true,
                  zipCode: true,
                  address: true,
                  addressDetail: true,
                },
              },
            },
          },
        },
      });
      if (!c) return null;
      // stores 는 1팀 테이블이라 계약과 Prisma 관계가 없다 — 따로 읽는다(지운 점포여도 보인다)
      const store = await tx.store.findUnique({
        where: { storeId: c.storeId },
        select: {
          name: true,
          phone: true,
          // 날인할 수 있는가(signable · storeNotOperating) — 운영 중인 근무지에서만 날인받는다
          storeStatusCode: true,
          isDeleted: true,
          zipCode: true,
          address: true,
          addressDetail: true,
          businessProfile: {
            select: {
              bizTradeName: true,
              bizRegistrationNumber: true,
              bizCeoName: true,
              bizZipCode: true,
              bizAddress: true,
              bizAddressDetail: true,
            },
          },
        },
      });
      // 직원 앱이 쓰는 종류만(myDocumentWhere) — 필기 서명 · 보낸 원본은 없다
      const documents = await tx.contractDocument.findMany({
        where: myDocumentWhere(contractId),
        select: { contractDocumentId: true, kind: true, fileName: true },
        orderBy: { contractDocumentId: 'asc' },
      });
      // where 의 staffMember.accountId 로 찾았으니 계정은 늘 있다
      return { c, account: c.staffMember.account!, store, documents };
    });
    if (!read) throw new NotFoundException(MY_CONTRACT_NOT_FOUND);
    const { c, store, documents } = read;
    // 토큰을 확인한 뒤 탈퇴했으면 계정 칸이 비어 있다 — 없는 계약과 같게 답한다
    const account = accountIdentityOf(read.account);
    if (!account) throw new NotFoundException(MY_CONTRACT_NOT_FOUND);
    // 계약 행이 점포를 외래키로 가리켜 없으면 데이터가 깨진 것이다(목록의 storeNames 와 같다)
    if (!store)
      throw new InternalServerErrorException(
        `점포 ${c.storeId} 를 찾을 수 없습니다.`,
      );

    const item = itemOf(c, store.name, now);
    const party = c.contractParty;
    // 날인 API(MyContractsService.checkSignable)와 같은 함수 · 같은 빈 값으로 대조한다
    const mismatches = identityMismatches(
      party ?? EMPTY_CONTRACT_IDENTITY,
      account,
    );
    const biz = store.businessProfile;
    const terms = contractTermsOf(c);
    // 당사자 행에 적힌 값(날인 때 고정 · 백필)이 있으면 사업주 칸 · 제2조를 그 값으로 — 처리 완료본과 같은 함수 · 같은 조건
    // (WHALEERP-131). 점포명 · 점포 주소 · 사업장 우편번호(고정하지 않는다 — 직원 앱이 보이지 않는다)는 지금 값이다
    const fixed = snapshotOf(party);
    // 날인을 기다리는 계약만 근무지가 운영 중인지 본다(운영 · 지움 아님 · 사업주 칸 있음) — 날인 API 와 같은 판정(isOperatingStore).
    // 날인 대기가 아니면 늘 false
    const notOperating = item.awaitingSignature && !isOperatingStore(store);
    const article2 = article2Of(c, store.name, fixed);
    // 직원 레코드 직무는 NOT NULL 이라 날인 · 백필이 적은 직무도 늘 있다 — 칸 타입(string)을 맞추려고만 잇는다
    const jobTitle = article2.jobTitle ?? c.staffMember.jobTitle;
    return {
      ...item,
      ...terms,
      // 보낸 원본 · 처리 완료본 PDF 와 같은 템플릿(WHALEERP-131)
      articles: contractArticles({
        ...terms,
        employmentType: c.employmentType,
        storeName: store.name,
        ...article2,
      }),
      signable:
        item.awaitingSignature && mismatches.length === 0 && !notOperating,
      storeNotOperating: notOperating,
      mismatches,
      worker: {
        // 당사자 행이 없는 옛 계약은 직원 레코드 값 — 관리자 상세와 같다(대조는 빈 계약서로 한다)
        name: party?.enteredName ?? c.staffMember.name,
        phone: party?.enteredPhone ?? c.staffMember.phone,
        birthDate: party?.enteredBirthDate
          ? dateOnly(party.enteredBirthDate)
          : null,
        gender: party?.enteredGender ?? null,
        isForeigner: party?.isForeigner ?? false,
        // 그 계약서에 적은 직무(WHALEERP-156) — 칸이 빈 옛 계약만 직원 레코드 값
        jobTitle,
        zipCode: party?.zipCode ?? null,
        address: party?.address ?? null,
        addressDetail: party?.addressDetail ?? null,
      },
      employer: {
        storeName: store.name,
        storePhone: fixed ? fixed.employerPhone : store.phone,
        storeZipCode: store.zipCode,
        storeAddress: store.address,
        storeAddressDetail: store.addressDetail,
        tradeName: fixed ? fixed.employerName : (biz?.bizTradeName ?? null),
        registrationNumber: fixed
          ? fixed.employerRegistrationNumber
          : (biz?.bizRegistrationNumber ?? null),
        ceoName: fixed ? fixed.employerCeoName : (biz?.bizCeoName ?? null),
        bizZipCode: biz?.bizZipCode ?? null,
        bizAddress: fixed ? fixed.employerAddress : (biz?.bizAddress ?? null),
        bizAddressDetail: fixed
          ? fixed.employerAddressDetail
          : (biz?.bizAddressDetail ?? null),
      },
      account: {
        name: account.realName,
        phone: account.phone,
        birthDate: dateOnly(account.birthDate),
        gender: account.gender,
        isForeigner: account.isForeigner,
        zipCode: account.zipCode,
        address: account.address,
        addressDetail: account.addressDetail,
      },
      documents,
    };
  }
}

/**
 * 목록 묶음 — 서명 대기(날인할 수 있는 것) · 수정 요청, 서명 완료(근무 중), 끝난 계약 순. 거절 · 만료 · 종료와 기한이 지났거나
 * 퇴직해 날인할 수 없는 서명 대기, 퇴직한 레코드의 서명 완료(퇴직 확정 전 · 옛 데이터 — 확정은 서명 완료를 닫는다, WHALEERP-820)는 끝난 쪽이다
 */
const ENDED_GROUP = 3;
function groupOf(i: MyContractListItemDto, r: ListRow, now: Date): number {
  if (i.awaitingSignature) return 0;
  if (i.status === 'CORRECTION_REQUESTED') return 1;
  if (i.status === 'SIGNED' && employedOn(r.staffMember, now)) return 2;
  return ENDED_GROUP;
}

/** ISO 시각의 한국 날짜 YYYY-MM-DD. 빈 값이면 null */
function kstDateOf(iso: string | null): string | null {
  return iso ? dateOnly(kstToday(new Date(iso))) : null;
}

/**
 * 근무 종료일 — 근무가 끝난 계약만: 서명 완료에서 종료(ENDED)된 계약(퇴직 확정이 닫은 것 포함, WHALEERP-820)과 계약 시작 뒤에 퇴직한
 * 레코드의 서명 완료(퇴직 확정 전). 계약 종료일 · 이은 재계약 시작
 * 전날 · 퇴직일(계약 시작 뒤일 때) · 종료한 날(한국 날짜) 중 가장 이른 날이다. 저장된 계약 종료일은 날인한 합의라 고치지 않고
 * (재계약 · 퇴직도 그대로 둔다) 목록에서만 계산한다. 넷 다 없으면 발송 일자, 그것도 없으면 시작일 — 근무가 끝난 계약은 시작일까지
 * 없는 옛 계약이 아니면 근무 종료일이 비지 않는다. 그 밖(재직 중 서명 완료 · 거부 · 만료 · 날인 전 상태에서 닫힌 종료 · 시작 전
 * 퇴직 · 시작 전에 끝난 계약)은 null
 */
function workEndDateOf(
  r: ListRow,
  item: Omit<MyContractListItemDto, 'workEndDate'>,
  now: Date,
): string | null {
  const retired = dateOnly(r.staffMember.retiredDate);
  const last = r.contractStatusHistories[0];
  // 종료는 서명 완료에서 닫혔어야 근무한 것이다. 종료 이력이 없는 옛 종료는 서명 완료를 거친 적이 있는지로 본다
  const endedFromSigned =
    last?.toStatus === 'ENDED'
      ? last.fromStatus === 'SIGNED'
      : r._count.contractStatusHistories > 0;
  // 계약 시작 전에 퇴직했으면 근무하지 않았다 — 퇴직 확정이 닫은 퇴직일 뒤 시작 계약(WHALEERP-820)도 서명 완료에서 닫혔지만 비운다
  const startedBeforeRetired = !(
    retired &&
    item.startDate &&
    retired < item.startDate
  );
  // 퇴직한 레코드의 서명 완료(퇴직 확정 전)는 퇴직일까지 근무했다
  const worked =
    startedBeforeRetired &&
    ((item.status === 'ENDED' && endedFromSigned) ||
      (item.status === 'SIGNED' && !employedOn(r.staffMember, now)));
  if (!worked) return null;
  const next = r.contractsAsPrevious[0];
  const candidates = [
    item.endDate,
    next?.startDate ? dateOnly(addDays(next.startDate, -1)) : null,
    retired && (!item.startDate || retired >= item.startDate) ? retired : null,
    item.status === 'ENDED' ? kstDateOf(item.processedAt) : null,
  ].filter((d): d is string => d !== null);
  const end = candidates.sort()[0] ?? kstDateOf(item.sentAt) ?? item.startDate;
  // 시작 전에 끝났으면(날인 뒤 시작 전 종료 · 시작 전 재계약 · 시작 전 발송 일자로 대신한 값) 시작일보다 앞선 근무 종료일을
  // 내지 않는다
  return item.startDate && end && end < item.startDate ? null : end;
}

function itemOf(
  r: ItemRow,
  storeName: string,
  now: Date,
): Omit<MyContractListItemDto, 'workEndDate'> {
  // where 가 VISIBLE 로 거른다 — status 가 비어 있는 행은 오지 않는다
  const status = r.status!;
  const last = r.contractStatusHistories[0];
  return {
    contractId: r.contractId,
    status,
    staffMemberId: r.staffMemberId,
    storeId: r.storeId,
    storeName,
    // 계약 사본(그 계약의 고용 형태). 비어 있는 옛 계약은 직원 레코드 값 — 관리자 상세의 원본
    employmentType: r.employmentType ?? r.staffMember.employmentType,
    contractMethod: r.contractMethod,
    startDate: dateOnly(r.startDate),
    endDate: dateOnly(r.endDate),
    sentAt: r.sentAt?.toISOString() ?? null,
    signDeadlineAt: r.signDeadlineAt?.toISOString() ?? null,
    // 서명 대기 그대로 다시 보내면(근로자 정보 수정 · 재발송) 이력이 쌓이지 않고 발송 일시만 바뀐다
    processedAt:
      status === 'PENDING_SIGNATURE'
        ? (r.sentAt?.toISOString() ?? null)
        : last && last.toStatus === status
          ? last.changedAt.toISOString()
          : null,
    // 날인 API 의 상태 · 기한 · 재직 확인과 같은 판정
    awaitingSignature:
      status === 'PENDING_SIGNATURE' &&
      !signDeadlinePassed(r, now) &&
      employedOn(r.staffMember, now),
  };
}
