import { PATH_METADATA } from '@nestjs/common/constants';
import { USER_TYPES } from '../auth/auth.decorators';
import { MyConsentController } from './my-consent.controller';
import type { MyConsentService } from './my-consent.service';

const me = { type: 'account', id: 12, email: 'a@b.c', sid: 31 } as never;

/** 핸들러에 적힌 Swagger 응답 — 상태 코드 → { description } */
const responsesOf = (proto: object, method: string) =>
  Reflect.getMetadata(
    'swagger/apiResponse',
    Object.getOwnPropertyDescriptor(proto, method)?.value as object,
  ) as Record<string, { description?: string }>;

describe('MyConsentController', () => {
  it('직원 앱 계정 토큰만 — 관리자 토큰은 가드가 403', () => {
    expect(Reflect.getMetadata(USER_TYPES, MyConsentController)).toEqual([
      'account',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, MyConsentController)).toBe('me');
  });

  it('agreeLocation 은 POST /me/location-consent 이고 토큰의 계정 · 화면이 보여 준 약관 버전으로 부른다', async () => {
    const fn = jest.fn().mockResolvedValue(undefined);
    const controller = new MyConsentController({
      agreeLocation: fn,
    } as unknown as MyConsentService);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        Object.getOwnPropertyDescriptor(
          MyConsentController.prototype,
          'agreeLocation',
        )?.value as object,
      ),
    ).toBe('location-consent');
    await controller.agreeLocation(me, { termsVersion: 'v1.1' });
    expect(fn).toHaveBeenCalledWith(12, 'v1.1');
    await controller.agreeLocation(me, { termsVersion: null });
    expect(fn).toHaveBeenLastCalledWith(12, null);
  });

  it.each([
    ['pauseLocation', 'location-consent/pause'],
    ['resumeLocation', 'location-consent/resume'],
    ['withdrawLocation', 'location-consent/withdraw'],
    ['withdrawHqSharing', 'hq-sharing-consent/withdraw'],
  ] as const)(
    '%s 는 POST /me/%s 이고 토큰의 계정으로만 부른다',
    async (method, path) => {
      const fn = jest.fn().mockResolvedValue(undefined);
      const controller = new MyConsentController({
        [method]: fn,
      } as unknown as MyConsentService);
      expect(
        Reflect.getMetadata(
          PATH_METADATA,
          Object.getOwnPropertyDescriptor(MyConsentController.prototype, method)
            ?.value as object,
        ),
      ).toBe(path);
      await controller[method](me);
      expect(fn).toHaveBeenCalledWith(12);
    },
  );

  it('agreeHqSharing 은 POST /me/hq-sharing-consent 이고 토큰의 계정 · 화면이 보여 준 문구 버전으로 부른다(ATT-30 v252)', async () => {
    const fn = jest.fn().mockResolvedValue(undefined);
    const controller = new MyConsentController({
      agreeHqSharing: fn,
    } as unknown as MyConsentService);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        Object.getOwnPropertyDescriptor(
          MyConsentController.prototype,
          'agreeHqSharing',
        )?.value as object,
      ),
    ).toBe('hq-sharing-consent');
    await controller.agreeHqSharing(me, { consentVersion: 'v1.0' });
    expect(fn).toHaveBeenCalledWith(12, 'v1.0');
  });

  it('agreeTerms 는 POST /me/terms-agreement 이고 토큰의 계정 · 보인 약관 버전 셋 · 마케팅 동의(빼면 false) · 접속 IP 로 부른다(ACC-23)', async () => {
    const fn = jest.fn().mockResolvedValue(undefined);
    const controller = new MyConsentController({
      agreeTerms: fn,
    } as unknown as MyConsentService);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        Object.getOwnPropertyDescriptor(
          MyConsentController.prototype,
          'agreeTerms',
        )?.value as object,
      ),
    ).toBe('terms-agreement');
    const shown = {
      termsServiceVersion: 'v1.0',
      privacyVersion: 'v1.1',
      marketingVersion: 'v1.0',
    };
    await controller.agreeTerms(me, shown, '203.0.113.7');
    expect(fn).toHaveBeenCalledWith(12, shown, false, '203.0.113.7', undefined);
    // 다시 동의 팝업이 보인 약관 유형은 그대로 넘긴다(WHALEERP-818)
    await controller.agreeTerms(
      me,
      {
        ...shown,
        marketingAgreed: true,
        reagreementTermsTypeCodes: ['STAFF_PRIVACY'],
      },
      undefined,
    );
    expect(fn).toHaveBeenLastCalledWith(12, shown, true, undefined, [
      'STAFF_PRIVACY',
    ]);
  });

  it('위치정보 동의는 시행 중인 약관이 없을 때의 500 을 문서에 적는다', () => {
    expect(
      responsesOf(MyConsentController.prototype, 'agreeLocation')['500']
        .description,
    ).toContain('약관');
  });
});
