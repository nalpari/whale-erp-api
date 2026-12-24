import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { readOptionalMailConfig } from '../../mail/mail.config';
import { createMailTransport } from '../../mail/mail.module';
import { MailService } from '../../mail/mail.service';
import type { PrismaService } from '../../prisma/prisma.service';

export const PICKUP_RESET_CODE_TEMPLATE = 'EMAIL_PICKUP_RESET_CODE';

/** 비밀번호 찾기 인증번호를 보내는 함수. 보낼 수 없는 환경이면 null 이고 요청은 503 이다. */
export type ResetCodeSender =
  ((email: string, code: string) => Promise<void>) | null;
export const RESET_CODE_SENDER = Symbol('RESET_CODE_SENDER');

/** MAIL_* 가 있으면 메일로 보낸다. 없을 때 APP_ENV=local 이면 서버 로그에 적어 메일 없이 확인할 수 있게 한다. */
export function createResetCodeSender(
  config: Pick<ConfigService, 'get'>,
  prisma: PrismaService,
): ResetCodeSender {
  const mail = readOptionalMailConfig((key) => config.get<string>(key));
  if (mail !== null) {
    const service = new MailService(createMailTransport(mail), mail, prisma);
    return async (email, code) => {
      await service.send({
        templateCode: PICKUP_RESET_CODE_TEMPLATE,
        to: email,
        variables: { 인증번호: code },
        maskedVariables: ['인증번호'],
        isRecipientMasked: true,
      });
    };
  }
  if (process.env.APP_ENV !== 'local') return null;
  const logger = new Logger('PickupResetCode');
  return (email, code) => {
    logger.log(`[로컬 전용] ${email} 인증번호 ${code}`);
    return Promise.resolve();
  };
}
