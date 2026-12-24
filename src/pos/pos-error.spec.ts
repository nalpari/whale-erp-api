import { ArgumentsHost, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { PosExceptionFilter } from './pos-error';

describe('PosExceptionFilter', () => {
  it('본문이 문자열이면 예외를 그대로 넘긴다', () => {
    const base = jest
      .spyOn(BaseExceptionFilter.prototype, 'catch')
      .mockImplementation(() => undefined);
    const exception = new HttpException('문자열 본문', 400);
    const host = {} as ArgumentsHost;

    new PosExceptionFilter().catch(exception, host);

    expect(base).toHaveBeenCalledWith(exception, host);
    base.mockRestore();
  });
});
