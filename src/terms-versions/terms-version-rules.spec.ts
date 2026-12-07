import {
  ADMIN_TERMS_COLUMNS,
  ADMIN_TERMS_TYPES,
  agreementSourceOf,
  dueVersion,
  effectiveDateError,
  reagreementError,
  nextVersionOf,
  versionOrderError,
  termsStatesOf,
} from './terms-version-rules';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const row = (
  termsVersionId: number,
  effectiveDate: string,
  isActive: boolean,
  isReagreementRequired = false,
) => ({
  termsVersionId,
  effectiveDate: d(effectiveDate),
  isActive,
  isReagreementRequired,
});

describe('termsStatesOf — 버전 상태는 시행일과 사용 여부로 가른다', () => {
  const today = d('2026-12-03');

  it('시행일이 지난 사용 중 버전 가운데 가장 늦은 것이 적용 중, 시행일이 안 온 것은 시행 예정, 나머지는 지난 버전', () => {
    const states = termsStatesOf(
      [
        row(1, '2026-10-01', true),
        row(2, '2026-11-01', true),
        row(3, '2026-12-15', false),
      ],
      today,
    );
    expect(states.get(1)).toBe('PAST');
    expect(states.get(2)).toBe('ACTIVE');
    expect(states.get(3)).toBe('SCHEDULED');
  });

  it('시행일이 같으면 id 가 큰 것이 적용 중이다(공개 약관 API 와 같은 순서)', () => {
    const states = termsStatesOf(
      [row(4, '2026-10-01', true), row(5, '2026-10-01', true)],
      today,
    );
    expect(states.get(5)).toBe('ACTIVE');
    expect(states.get(4)).toBe('PAST');
  });

  it('사용 여부를 끈 버전은 시행일이 늦어도 적용 중이 아니다(LOCATION v1.0 처럼 손으로 끈 것)', () => {
    const states = termsStatesOf(
      [row(6, '2026-10-01', false), row(7, '2026-10-29', true)],
      today,
    );
    expect(states.get(6)).toBe('PAST');
    expect(states.get(7)).toBe('ACTIVE');
  });

  it('시행일이 오늘인 버전은 시행 예정이 아니다 — 배치가 켜기 전이면 지난 버전으로 보인다', () => {
    const states = termsStatesOf(
      [row(8, '2026-10-01', true), row(9, '2026-12-03', false)],
      today,
    );
    expect(states.get(9)).toBe('PAST');
    expect(states.get(8)).toBe('ACTIVE');
  });
});

describe('effectiveDateError — 시행일은 내일 이후, 번호가 낮은 버전보다 뒤 · 높은 버전보다 앞', () => {
  const today = d('2026-12-03');
  const others = [
    { version: 'v1.0', effectiveDate: d('2026-10-01') },
    { version: 'v1.1', effectiveDate: d('2026-12-15') },
  ];

  it('오늘이나 지난 날이면 거절한다', () => {
    expect(effectiveDateError(d('2026-12-03'), 'v1.2', [], today)).toBe(
      '시행일은 내일 이후로 선택해 주세요.',
    );
  });

  it('번호가 낮은 버전 시행일과 같거나 앞이면 그 버전을 짚어 거절한다', () => {
    expect(effectiveDateError(d('2026-12-15'), 'v1.2', others, today)).toBe(
      '시행일은 v1.1 시행일(2026-12-15) 뒤로 선택해 주세요.',
    );
    expect(effectiveDateError(d('2026-12-10'), 'v1.2', others, today)).toBe(
      '시행일은 v1.1 시행일(2026-12-15) 뒤로 선택해 주세요.',
    );
  });

  it('모든 버전보다 뒤인 내일 이후면 통과한다', () => {
    expect(
      effectiveDateError(d('2026-12-16'), 'v1.2', others, today),
    ).toBeNull();
    expect(effectiveDateError(d('2026-12-04'), 'v1.0', [], today)).toBeNull();
  });

  // 시행 예정이 둘일 때 앞 버전을 고치는 경우 — 번호가 높은 버전이 먼저 시행되면 그 버전이 나중에 지난 버전이 된다(목업 ④)
  it('번호가 높은 버전 시행일과 같거나 뒤면 그 버전을 짚어 거절한다', () => {
    const scheduled = [
      { version: 'v1.0', effectiveDate: d('2026-10-01') },
      { version: 'v1.2', effectiveDate: d('2027-01-15') },
    ];
    expect(effectiveDateError(d('2027-02-01'), 'v1.1', scheduled, today)).toBe(
      '시행일은 v1.2 시행일(2027-01-15) 앞으로 선택해 주세요.',
    );
    expect(effectiveDateError(d('2027-01-15'), 'v1.1', scheduled, today)).toBe(
      '시행일은 v1.2 시행일(2027-01-15) 앞으로 선택해 주세요.',
    );
    // 사이면 통과 — 앞 버전도 제목만 고치는 등 그대로 저장할 수 있다
    expect(
      effectiveDateError(d('2026-12-15'), 'v1.1', scheduled, today),
    ).toBeNull();
  });
});

describe('dueVersion — 전환 배치가 켤 버전', () => {
  const today = d('2026-12-15');

  it('시행일이 온, 꺼진 버전 가운데 지금 적용 중보다 시행일이 늦은 가장 늦은 것', () => {
    const due = dueVersion(
      [
        row(1, '2026-10-01', true),
        row(2, '2026-12-10', false),
        row(3, '2026-12-15', false),
        row(4, '2026-12-20', false),
      ],
      today,
    );
    expect(due).toEqual({ next: 3, previous: 1, reagreement: false });
  });

  // 배치가 밀려 시행일이 지난 버전이 여럿이면 마지막 것만 켜되, 건너뛴 것 가운데 재동의 버전이 있으면 재동의로 본다(2026-12-03 사용자)
  it('건너뛴 버전 가운데 하나라도 재동의면 재동의다', () => {
    expect(
      dueVersion(
        [
          row(1, '2026-10-01', true),
          row(2, '2026-12-10', false, true),
          row(3, '2026-12-15', false),
        ],
        today,
      ),
    ).toEqual({ next: 3, previous: 1, reagreement: true });
    // 적용 중보다 앞선 옛 재동의 버전 · 아직 시행 전인 재동의 버전은 세지 않는다
    expect(
      dueVersion(
        [
          row(0, '2026-09-01', false, true),
          row(1, '2026-10-01', true),
          row(3, '2026-12-15', false),
          row(4, '2026-12-20', false, true),
        ],
        today,
      ),
    ).toEqual({ next: 3, previous: 1, reagreement: false });
  });

  it('켤 것이 없으면 null — 한 번 돈 뒤 다시 돌아도 바뀌는 것이 없다(멱등)', () => {
    // 배치가 v3 을 켠 뒤의 상태 — 건너뛴 v2 는 꺼진 채 남는다
    expect(
      dueVersion(
        [
          row(1, '2026-10-01', false),
          row(2, '2026-12-10', false),
          row(3, '2026-12-15', true),
        ],
        today,
      ),
    ).toBeNull();
  });

  it('적용 중보다 시행일이 앞선 꺼진 버전은 되살리지 않는다', () => {
    expect(
      dueVersion(
        [row(1, '2026-10-01', false), row(2, '2026-10-29', true)],
        today,
      ),
    ).toBeNull();
  });

  it('적용 중 버전이 없던 유형이면 previous 가 null 이다', () => {
    expect(dueVersion([row(5, '2026-12-01', false)], today)).toEqual({
      next: 5,
      previous: null,
      reagreement: false,
    });
  });
});

describe('동의 이력이 어디 있는가', () => {
  it('BP 회원가입 약관 둘은 관리자 동의 이력과 관리자 계정의 동의 버전 칸', () => {
    expect(agreementSourceOf('TERMS_SERVICE')).toBe('ADMIN');
    expect(agreementSourceOf('PRIVACY_COLLECT')).toBe('ADMIN');
    // 관리자 약관 유형과 계정 칸 대응표는 한 곳 — 유형마다 칸 쌍이 있다
    expect(ADMIN_TERMS_TYPES.map((t) => agreementSourceOf(t))).toEqual([
      'ADMIN',
      'ADMIN',
    ]);
    expect(ADMIN_TERMS_COLUMNS.TERMS_SERVICE).toEqual({
      version: 'termsOfUseVersionId',
      agreedAt: 'termsOfUseAgreedAt',
      versionSql: 'terms_of_use_version_id',
      agreedAtSql: 'terms_of_use_agreed_at',
    });
    expect(ADMIN_TERMS_COLUMNS.PRIVACY_COLLECT.versionSql).toBe(
      'privacy_version_id',
    );
  });

  it('직원 앱 약관 셋은 직원 동의 이력, 위치정보는 위치정보 동의', () => {
    expect(agreementSourceOf('STAFF_TERMS_SERVICE')).toBe('STAFF');
    expect(agreementSourceOf('STAFF_PRIVACY')).toBe('STAFF');
    expect(agreementSourceOf('MARKETING')).toBe('STAFF');
    expect(agreementSourceOf('LOCATION')).toBe('LOCATION');
  });

  it('모르는 유형은 동의 이력이 없다', () => {
    expect(agreementSourceOf('NEW_TYPE')).toBeNull();
  });
});

describe('nextVersionOf — 등록 창에 미리 채울 다음 번호(지운 번호 포함, 가장 높은 것의 다음)', () => {
  it('버전이 없으면 v1.0', () => expect(nextVersionOf([])).toBe('v1.0'));
  it('가장 높은 번호의 뒷자리 + 1 — 숫자로 견준다', () =>
    expect(nextVersionOf(['v1.0', 'v1.10', 'v1.9'])).toBe('v1.11'));
  it('뒷자리가 9999 이면 앞자리를 올린다(형식 상한)', () =>
    expect(nextVersionOf(['v2.9999'])).toBe('v3.0'));
});

describe('versionOrderError — 새 버전 번호는 그 유형의 (지운 것 포함) 가장 높은 번호보다 높아야 한다', () => {
  it('더 높으면 통과, 숫자로 견준다(v1.10 > v1.9)', () => {
    expect(versionOrderError('v1.10', ['v1.0', 'v1.9'])).toBeNull();
    expect(versionOrderError('v2.0', ['v1.9'])).toBeNull();
    expect(versionOrderError('v1.0', [])).toBeNull();
  });

  it('같거나 낮으면 가장 높은 번호를 짚어 거절한다', () => {
    expect(versionOrderError('v0.9', ['v1.0', 'v1.1'])).toBe(
      '버전은 v1.1 보다 높게 입력해 주세요.',
    );
    expect(versionOrderError('v1.9', ['v1.10'])).toBe(
      '버전은 v1.10 보다 높게 입력해 주세요.',
    );
  });
});

describe('reagreementError — 위치정보 약관은 버전이 바뀌면 늘 다시 동의받는다', () => {
  it('위치정보에 재동의를 끄면 거절, 켜면 통과', () => {
    expect(reagreementError('LOCATION', false)).toBe(
      '위치정보 약관은 새 버전이 시행되면 모든 직원에게 다시 동의받습니다 — 재동의를 켜 주세요.',
    );
    expect(reagreementError('LOCATION', true)).toBeNull();
  });

  it('다른 유형은 어느 쪽이든 통과', () => {
    expect(reagreementError('TERMS_SERVICE', false)).toBeNull();
    expect(reagreementError('MARKETING', true)).toBeNull();
  });
});
