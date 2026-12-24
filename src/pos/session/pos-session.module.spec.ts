import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { PosSessionModule } from './pos-session.module';

@Global()
@Module({
  providers: [{ provide: PrismaService, useValue: {} }],
  exports: [PrismaService],
})
class PrismaStubModule {}

describe('PosSessionModule', () => {
  it('POS_JWT_SECRET 이 JWT_SECRET 과 같으면 모듈이 만들어지지 않는다', async () => {
    const key = 'k'.repeat(32);
    await expect(
      Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            ignoreEnvFile: true,
            ignoreEnvVars: true,
            load: [() => ({ JWT_SECRET: key, POS_JWT_SECRET: key })],
          }),
          PrismaStubModule,
          PosSessionModule,
        ],
      }).compile(),
    ).rejects.toThrow('JWT_SECRET 과 달라야');
  });
});
