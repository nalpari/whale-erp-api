import { Module } from '@nestjs/common';
import { AdminScopeModule } from '../admin-scope/admin-scope.module';
import { BatchModule } from '../batch/batch.module';
import { CodesModule } from '../codes/codes.module';
import { optionalMailServiceProvider } from '../mail/mail.module';
import { MyPayslipsController } from './my-payslips.controller';
import { MyPayslipsService } from './my-payslips.service';
import { PayslipDraftService } from './payslip-draft.service';
import { PayslipEditService } from './payslip-edit.service';
import { PayslipListService } from './payslip-list.service';
import { PayslipPurgeScheduler } from './payslip-purge';
import { PayslipSendService } from './payslip-send.service';
import { PayslipsController } from './payslips.controller';
import { personalDataKeyProvider } from '../common/personal-data-key.provider';

@Module({
  // CodesModule — 상여 추가의 상여 종류(BP 공통코드 BONUS_TYPE, WHALEERP-796)
  imports: [AdminScopeModule, BatchModule, CodesModule],
  controllers: [PayslipsController, MyPayslipsController],
  providers: [
    // 급여명세서 상세의 급여 계좌(2026-11-30)를 풀 키
    personalDataKeyProvider,
    PayslipListService,
    PayslipDraftService,
    PayslipEditService,
    PayslipSendService,
    MyPayslipsService,
    PayslipPurgeScheduler,
    // 메일 설정(MAIL_*)이 둘 다 비면 null — api 는 뜨고 발송만 실패로 알린다(문의 · 도입문의와 같다)
    optionalMailServiceProvider,
  ],
})
export class PayslipsModule {}
