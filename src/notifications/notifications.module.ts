import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthSessionModule } from '../auth-session/auth-session.module';
import {
  MyNotificationPreferencesController,
  MyNotificationsController,
} from './my-notifications.controller';
import { MyNotificationsService } from './my-notifications.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { OpsNotificationService } from './ops-notification.service';
import { FcmClient } from './push/fcm.client';
import { readFcmConfig } from './push/fcm.config';
import { PushSendScheduler } from './push/push-send.scheduler';
import { PushSendService } from './push/push-send.service';

// 업무 모듈이 import 해 OpsNotificationService.notify 를 부른다. 받는 사람은 ./recipients 의 함수로 만든다.
@Module({
  imports: [AuthSessionModule],
  controllers: [
    NotificationsController,
    MyNotificationsController,
    MyNotificationPreferencesController,
  ],
  providers: [
    NotificationsService,
    MyNotificationsService,
    OpsNotificationService,
    {
      provide: FcmClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService): FcmClient | null => {
        const fcm = readFcmConfig((key) => config.get<string>(key));
        if (!fcm)
          new Logger(NotificationsModule.name).warn(
            'FIREBASE_SERVICE_ACCOUNT 가 비어 있어 앱 푸시를 보내지 않는다',
          );
        return fcm && new FcmClient(fcm);
      },
    },
    PushSendService,
    PushSendScheduler,
  ],
  exports: [OpsNotificationService],
})
export class NotificationsModule {}
