import { Module } from '@nestjs/common';
import { BatchModule } from '../batch/batch.module';
import { CodesModule } from '../codes/codes.module';
import { TermsAgreementHistoryService } from './terms-agreement-history.service';
import { TermsVersionActivationScheduler } from './terms-version-activation.scheduler';
import { TermsVersionActivationService } from './terms-version-activation.service';
import { TermsVersionManagementController } from './terms-version-management.controller';
import { TermsVersionManagementService } from './terms-version-management.service';
import { TermsVersionsController } from './terms-versions.controller';
import { TermsVersionsService } from './terms-versions.service';

@Module({
  imports: [CodesModule, BatchModule],
  controllers: [TermsVersionsController, TermsVersionManagementController],
  providers: [
    TermsVersionsService,
    TermsVersionManagementService,
    TermsAgreementHistoryService,
    TermsVersionActivationService,
    TermsVersionActivationScheduler,
  ],
})
export class TermsVersionsModule {}
