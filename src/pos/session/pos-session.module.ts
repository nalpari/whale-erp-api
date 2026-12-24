import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PosJwtService, readPosJwtSecret } from './pos-jwt.service';
import { PosSessionService } from './pos-session.service';

// 가드(AuthModule)와 POS 로그인(PosModule)이 함께 쓴다.
@Module({
  providers: [
    PosSessionService,
    {
      provide: PosJwtService,
      inject: [ConfigService],
      // 비었거나 짧거나 JWT_SECRET 과 같으면 기동을 멈춘다.
      useFactory: (config: ConfigService) =>
        new PosJwtService({
          secret: readPosJwtSecret(
            config.get<string>('POS_JWT_SECRET'),
            config.get<string>('JWT_SECRET'),
          ),
        }),
    },
  ],
  exports: [PosSessionService, PosJwtService],
})
export class PosSessionModule {}
