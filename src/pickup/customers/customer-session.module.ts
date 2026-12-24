import { Module } from '@nestjs/common';
import { CustomerSessionService } from './customer-session.service';

/** 전역 가드(AuthModule)와 픽업 모듈이 함께 쓴다. PrismaService 말고 기대는 것이 없어 순환이 생기지 않는다. */
@Module({
  providers: [CustomerSessionService],
  exports: [CustomerSessionService],
})
export class CustomerSessionModule {}
