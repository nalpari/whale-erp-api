import { Module } from '@nestjs/common';
import { AuthSessionService } from './auth-session.service';
import { MyPushTokenController } from './my-push-token.controller';

@Module({
  controllers: [MyPushTokenController],
  providers: [AuthSessionService],
  exports: [AuthSessionService],
})
export class AuthSessionModule {}
