import { createHash } from 'node:crypto';
import { InicisClient, InicisError } from './inicis.client';

const sha512 = (text: string) =>
  createHash('sha512').update(text).digest('hex');

describe('InicisClient', () => {
  // 2026-12-17 10:20:30 KST
  const now = new Date('2026-12-17T01:20:30.000Z');
  const make = (reply: string | Error, staging = false, status = 200) => {
    const fetchFn = jest.fn<Promise<Response>, [string, RequestInit]>(() =>
      reply instanceof Error
        ? Promise.reject(reply)
        : Promise.resolve(new Response(reply, { status })),
    );
    const client = new InicisClient(
      {
        mid: 'INIpayTest',
        hashKey: 'hash-key',
        apiKey: 'api-key',
        clientIp: '10.0.0.1',
        staging,
        canInquireByOid: true,
      },
      fetchFn,
      () => now,
    );
    const sent = () => ({
      url: fetchFn.mock.calls[0][0],
      body: Object.fromEntries(
        new URLSearchParams(fetchFn.mock.calls[0][1].body as string),
      ),
    });
    return { client, fetchFn, sent };
  };
  const auth = {
    idcName: 'ks',
    authTid: 'INIMX_AUTH1',
    oid: 'P1024-1',
    amount: 13000,
  };
  const approved = {
    P_STATUS: '00',
    P_RMESG: '성공',
    P_MID: 'INIpayTest',
    P_OID: 'P1024-1',
    P_APPL_TID: 'INIMX_CARD1',
    P_APPL_DT: '20261217',
    P_APPL_TM: '102030',
    P_AMT: '13000',
    P_APPL_NO: '12345678',
    P_FN_NM: '신한카드',
    P_CARD_NUM: '123412******1234',
    P_CARD_QUOTA: '00',
    P_CARD_PURCHASE_NAME: '신한카드',
    P_SRC_CODE: 'O',
  };

  it('결제창 해시는 이니시스 기술지원이 공개한 검산 값과 같다', () => {
    const client = new InicisClient(
      {
        mid: 'INIpayTest',
        hashKey: '789012345678901234567890',
        apiKey: '',
        clientIp: '',
        staging: true,
        canInquireByOid: false,
      },
      fetch,
      () => new Date(1678259123456),
    );
    expect(
      client.windowFields({
        oid: '20150515208799704143',
        amount: 1000,
        goodsName: '아메리카노',
        buyerName: '박민준',
        nextUrl: 'https://example.test/next',
        isCardOnly: false,
      }),
    ).toMatchObject({
      P_MID: 'INIpayTest',
      P_AMT: '1000',
      P_TIMESTAMP: '1678259123456',
      P_CHKFAKE:
        'hE/Q+F//ZmnoGFNercEp6qyTaIuq7CLbrrUHtFWRKyktueQl97wjjISvqBB0aZC25b79YNs7bLxPT/hKMwySNA==',
    });
  });

  it('상품명은 80바이트를 넘지 않게 글자 단위로 자른다', () => {
    const { client } = make('');
    const { P_GOODS } = client.windowFields({
      oid: 'P1',
      amount: 1000,
      goodsName: '가'.repeat(40),
      buyerName: '박민준',
      nextUrl: 'https://example.test/next',
      isCardOnly: false,
    });
    expect(P_GOODS).toBe('가'.repeat(26));
  });

  describe('approve', () => {
    it.each([
      ['JSON', JSON.stringify(approved)],
      ['key=value', new URLSearchParams(approved).toString()],
    ])('%s 응답을 읽고 승인 값을 준다', async (_, reply) => {
      const { client, sent } = make(reply);
      expect(await client.approve(auth)).toEqual({
        ok: true,
        tid: 'INIMX_CARD1',
        approvedAt: new Date('2026-12-17T01:20:30.000Z'),
        approvalNumber: '12345678',
        cardName: '신한카드',
        cardNumber: '123412******1234',
        installmentMonths: 0,
        acquirerName: '신한카드',
        easyPayCode: 'O',
      });
      expect(sent()).toEqual({
        url: 'https://kspaypro.inicis.com/payment/v1/rest/payAppl.ini',
        body: {
          P_MID: 'INIpayTest',
          P_AUTH_TID: 'INIMX_AUTH1',
          P_AMT: '13000',
          P_CHARSET: 'UTF-8',
        },
      });
    });

    it('승인번호가 없는 간편결제 머니도 승인이다', async () => {
      const { client } = make(
        JSON.stringify({ ...approved, P_APPL_NO: '', P_CARD_NUM: null }),
      );
      expect(await client.approve(auth)).toMatchObject({
        ok: true,
        approvalNumber: null,
        cardNumber: null,
      });
    });

    it('거절이면 코드와 사유를 그대로 준다', async () => {
      const { client } = make(
        JSON.stringify({ P_STATUS: '8037', P_RMESG: '한도초과' }),
      );
      expect(await client.approve(auth)).toEqual({
        ok: false,
        code: '8037',
        message: '한도초과',
      });
    });

    it('승인 시각을 읽을 수 없으면 지금 시각으로 둔다', async () => {
      const { client } = make(
        JSON.stringify({ ...approved, P_APPL_TM: '256000' }),
      );
      expect(await client.approve(auth)).toMatchObject({
        ok: true,
        approvedAt: now,
      });
    });

    it('HTTP 오류면 본문에 거절 코드가 있어도 결과를 모르는 것으로 본다', async () => {
      const { client } = make(
        JSON.stringify({ P_STATUS: '9999', P_RMESG: '시스템 오류' }),
        false,
        502,
      );
      await expect(client.approve(auth)).rejects.toThrow(InicisError);
    });

    // 승인됐는지 모르는 경우다 — 거절로 다루면 돈만 빠져나간 주문이 남는다
    it.each([
      ['연결 끊김', new Error('ECONNRESET')],
      ['읽을 수 없는 응답', '<html>502</html>'],
      ['다른 금액', JSON.stringify({ ...approved, P_AMT: '1' })],
      ['다른 주문', JSON.stringify({ ...approved, P_OID: 'P9' })],
      ['거래번호 없음', JSON.stringify({ ...approved, P_APPL_TID: null })],
    ])('%s 은 거절이 아니라 오류로 던진다', async (_, reply) => {
      await expect(make(reply).client.approve(auth)).rejects.toThrow(
        InicisError,
      );
    });

    it('금액이 다르면 거래번호를 싣고, 다른 주문의 거래번호는 싣지 않는다', async () => {
      const tidOf = (reply: object) =>
        make(JSON.stringify(reply))
          .client.approve(auth)
          .then(
            () => undefined,
            (e: InicisError) => e.tid,
          );
      expect(await tidOf({ ...approved, P_AMT: '1' })).toBe('INIMX_CARD1');
      expect(await tidOf({ ...approved, P_OID: 'P9' })).toBeNull();
    });

    // idcName 은 고객 브라우저를 거쳐 온다 — 그대로 주소에 쓰면 가짜 승인 서버로 보낼 수 있다
    it.each([
      ['evil.test/', false],
      ['stg', false],
      ['', false],
      ['fc', true],
    ])('허용하지 않은 센터 %s 로는 보내지 않는다', async (idcName, staging) => {
      const { client, fetchFn } = make(JSON.stringify(approved), staging);
      await expect(client.approve({ ...auth, idcName })).rejects.toThrow(
        InicisError,
      );
      expect(fetchFn).not.toHaveBeenCalled();
    });
  });

  it('망취소는 인증 거래번호와 해시를 보낸다', async () => {
    const { client, sent } = make(JSON.stringify({ P_STATUS: '00' }));
    await client.netCancel(auth, '저장 실패');
    const { url, body } = sent();
    expect(url).toBe(
      'https://kspaypro.inicis.com/payment/v1/rest/payNetCancel.ini',
    );
    expect(body).toMatchObject({
      P_AUTH_TID: 'INIMX_AUTH1',
      P_AMT: '13000',
      P_OID: 'P1024-1',
      P_CANCEL_MSG: '저장 실패',
      P_TIMESTAMP: String(now.getTime()),
      P_CHKFAKE: createHash('sha512')
        .update(`13000P1024-1${now.getTime()}hash-key`)
        .digest('base64'),
    });
  });

  it('망취소가 거절되면 던진다', async () => {
    const { client } = make(
      JSON.stringify({ P_STATUS: '01', P_RMESG: '인증 이력이 없습니다.' }),
    );
    await expect(client.netCancel(auth, '저장 실패')).rejects.toThrow(
      '인증 이력이 없습니다.',
    );
  });

  describe('refund', () => {
    it('전체취소 전문을 보내고 취소 시각을 준다', async () => {
      const { client, sent } = make(
        JSON.stringify({
          resultCode: '00',
          resultMsg: '정상처리되었습니다.',
          cancelDate: '20261217',
          cancelTime: '102031',
        }),
      );
      expect(await client.refund('INIMX_CARD1', '고객 요청')).toEqual({
        ok: true,
        canceledAt: new Date('2026-12-17T01:20:31.000Z'),
      });
      expect(sent()).toEqual({
        url: 'https://iniapi.inicis.com/api/v1/refund',
        body: {
          type: 'Refund',
          paymethod: 'Card',
          timestamp: '20261217102030',
          clientIp: '10.0.0.1',
          mid: 'INIpayTest',
          tid: 'INIMX_CARD1',
          msg: '고객 요청',
          hashData: sha512(
            'api-keyRefundCard2026121710203010.0.0.1INIpayTestINIMX_CARD1',
          ),
        },
      });
    });

    it('거절이면 상세 코드와 사유를 준다', async () => {
      const { client } = make(
        JSON.stringify({
          resultCode: '01',
          resultMsg: '취소불가능 거래',
          detailResultCode: '504628',
        }),
      );
      expect(await client.refund('T', '사유')).toEqual({
        ok: false,
        code: '504628',
        message: '취소불가능 거래',
      });
    });

    it('응답을 못 받으면 던진다', async () => {
      await expect(
        make(new Error('timeout')).client.refund('T', '사유'),
      ).rejects.toThrow(InicisError);
    });
  });

  describe('inquire', () => {
    it.each([
      ['0', 'APPROVED'],
      ['1', 'CANCELED'],
      ['9', 'NOT_FOUND'],
    ])('거래 상태 %s → %s', async (status, expected) => {
      const { client, sent } = make(
        JSON.stringify({
          resultCode: '00',
          status,
          tid: 'INIMX_CARD1',
          price: '13000',
        }),
        true,
      );
      expect(await client.inquire({ oid: 'P1024-1' })).toEqual({
        status: expected,
        tid: 'INIMX_CARD1',
        amount: 13000,
      });
      expect(sent()).toMatchObject({
        url: 'https://stginiapi.inicis.com/api/v1/extra',
        body: {
          type: 'Extra',
          paymethod: 'Inquiry',
          oid: 'P1024-1',
          hashData: sha512(
            'api-keyExtraInquiry2026121710203010.0.0.1INIpayTest',
          ),
        },
      });
    });

    it('주문번호 조회 계약이 없으면 주문번호로 묻지 않는다', async () => {
      const fetchFn = jest.fn();
      const client = new InicisClient(
        {
          mid: 'M',
          hashKey: 'H',
          apiKey: 'A',
          clientIp: 'I',
          staging: true,
          canInquireByOid: false,
        },
        fetchFn,
      );
      await expect(client.inquire({ oid: 'P1' })).rejects.toThrow(InicisError);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it('다른 거래의 응답이면 던진다', async () => {
      const { client } = make(
        JSON.stringify({ resultCode: '00', status: '0', tid: 'OTHER' }),
      );
      await expect(client.inquire({ tid: 'T' })).rejects.toThrow(InicisError);
    });

    it('거래금액을 읽을 수 없으면 null 이다', async () => {
      for (const price of [undefined, '', '1,000원']) {
        const { client } = make(
          JSON.stringify({ resultCode: '00', status: '0', price }),
        );
        expect((await client.inquire({ tid: 'T' })).amount).toBeNull();
      }
    });

    it('조회가 실패하거나 모르는 상태면 던진다', async () => {
      for (const reply of [
        { resultCode: '01', resultMsg: '조회 실패' },
        { resultCode: '00', status: '7' },
      ])
        await expect(
          make(JSON.stringify(reply)).client.inquire({ tid: 'T' }),
        ).rejects.toThrow(InicisError);
    });
  });
});
