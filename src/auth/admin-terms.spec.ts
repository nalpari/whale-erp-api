import { outdatedAdminTerms } from './admin-terms';

const current = new Map([
  [
    'TERMS_SERVICE',
    {
      termsVersionId: 11,
      termsTypeCode: 'TERMS_SERVICE',
      version: 'v1.1',
      title: '이용약관',
    },
  ],
  [
    'PRIVACY_COLLECT',
    {
      termsVersionId: 20,
      termsTypeCode: 'PRIVACY_COLLECT',
      version: 'v1.0',
      title: '개인정보',
    },
  ],
]);

const agreed = new Date('2026-10-01T00:00:00Z');

describe('outdatedAdminTerms — 관리자가 다시 동의할 약관', () => {
  it('동의한 버전이 적용 중 버전과 다른 유형만', () => {
    expect(
      outdatedAdminTerms(
        {
          termsAgreedAt: agreed,
          termsOfUseVersionId: 10,
          privacyVersionId: 20,
        },
        current,
      ),
    ).toEqual([current.get('TERMS_SERVICE')]);
  });

  it('둘 다 적용 중 버전에 동의했으면 없다', () => {
    expect(
      outdatedAdminTerms(
        {
          termsAgreedAt: agreed,
          termsOfUseVersionId: 11,
          privacyVersionId: 20,
        },
        current,
      ),
    ).toEqual([]);
  });

  it('동의한 적이 없는 계정(첫 로그인 동의 대상)은 재동의가 아니다', () => {
    expect(
      outdatedAdminTerms(
        {
          termsAgreedAt: null,
          termsOfUseVersionId: null,
          privacyVersionId: null,
        },
        current,
      ),
    ).toEqual([]);
  });

  it('동의는 했는데 칸이 비어 있는 유형도 다시 묻는다', () => {
    expect(
      outdatedAdminTerms(
        {
          termsAgreedAt: agreed,
          termsOfUseVersionId: 11,
          privacyVersionId: null,
        },
        current,
      ),
    ).toEqual([current.get('PRIVACY_COLLECT')]);
  });

  it('적용 중 버전이 없는 유형(운영자가 모두 끔)은 묻지 않는다', () => {
    expect(
      outdatedAdminTerms(
        {
          termsAgreedAt: agreed,
          termsOfUseVersionId: 10,
          privacyVersionId: 19,
        },
        new Map([['PRIVACY_COLLECT', current.get('PRIVACY_COLLECT')!]]),
      ),
    ).toEqual([current.get('PRIVACY_COLLECT')]);
  });
});
