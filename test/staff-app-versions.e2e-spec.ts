import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

/** GET /public-staff-app-versions 의 HTTP 계약 — 로그인 전에 부르므로 토큰 없이 열려야 한다. */
describe('직원 앱 버전 (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        staffAppVersion: {
          findMany: () =>
            Promise.resolve([
              {
                platform: 'ANDROID',
                minVersion: '1.0.0',
                latestVersion: '1.1.0',
              },
              { platform: 'IOS', minVersion: '1.0.0', latestVersion: '1.0.0' },
            ]),
        },
      })
      .compile();
    app = fixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('토큰 없이 두 플랫폼의 값을 받고, 캐시되지 않는다', async () => {
    const res = await request(app.getHttpServer())
      .get('/public-staff-app-versions')
      .expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      android: { minVersion: '1.0.0', latestVersion: '1.1.0' },
      ios: { minVersion: '1.0.0', latestVersion: '1.0.0' },
    });
  });
});
