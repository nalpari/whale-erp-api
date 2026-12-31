import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { runInNewContext } from 'node:vm';
import type { Response } from 'express';
import { StoreCatalogService } from '../catalog/store-catalog.service';
import { jsonForScript } from './store-map-page';
import {
  STORE_MAP_NO_COORDINATE,
  StoreMapController,
} from './store-map.controller';
import { STORE_NOT_FOUND } from './stores.service';

type Visible = Awaited<ReturnType<StoreCatalogService['findVisibleStores']>>;

describe('StoreMapController', () => {
  let stores: Visible;
  let key: string | undefined;
  const findVisibleStores = jest.fn(() => Promise.resolve(stores));
  const headers: Record<string, string> = {};
  const res = {
    set: (h: Record<string, string>) => Object.assign(headers, h),
  } as unknown as Response;
  const controller = new StoreMapController(
    { findVisibleStores } as unknown as StoreCatalogService,
    {
      get: (name: string) => (name === 'KAKAO_MAP_APP_KEY' ? key : undefined),
    } as unknown as ConfigService,
  );

  beforeEach(() => {
    stores = [
      {
        storeId: 7,
        bpCodeId: 1,
        name: '무교점',
        latitude: 37.5679,
        longitude: 126.9796,
      },
    ];
    key = 'js-key';
    findVisibleStores.mockClear();
    for (const k of Object.keys(headers)) delete headers[k];
  });

  it('점포 번호로 앱에 보이는 점포를 읽어 그 이름 · 좌표로 그린다', async () => {
    const html = await controller.map('7', res);
    expect(findVisibleStores).toHaveBeenCalledWith({ storeIds: [7] });
    expect(html).toContain('"name":"무교점"');
    expect(html).toContain('"latitude":37.5679');
    expect(html).toContain('"draggable":false');
    expect(html).toContain('"zoomable":false');
    expect(html).toContain('appkey=js-key');
    // 고객 위치는 쓰지 않는다(PL MBR-46)
    expect(html).not.toContain('geolocation');
    expect(headers['Content-Type']).toBe('text/html; charset=utf-8');
    expect(headers['Cache-Control']).toBe('no-store');
    // 카카오가 Referer 로 등록 도메인을 확인한다
    expect(headers['Referrer-Policy']).toBeUndefined();
  });

  it('인라인 스크립트는 그 요청의 nonce 로만 돈다', async () => {
    const html = await controller.map('7', res);
    const nonce = /<script nonce="([^"]+)">/.exec(html)?.[1];
    expect(nonce).toBeTruthy();
    const csp = headers['Content-Security-Policy'];
    expect(csp).toContain(`script-src 'nonce-${nonce}' https://dapi.kakao.com`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-eval');
    // 카카오 sdk.js 가 부르는 kakao.js · 타일은 kakaocdn.net 에서 온다
    const directive = (name: string) =>
      csp.split(';').find((d) => d.trim().startsWith(name)) ?? '';
    expect(directive('script-src')).toContain('https://*.kakaocdn.net');
    expect(directive('img-src')).toContain('https://*.kakaocdn.net');
    await controller.map('7', res);
    expect(headers['Content-Security-Policy']).not.toContain(nonce);
  });

  it('점포명에 태그가 있어도 스크립트 밖으로 나가지 않는다', async () => {
    stores[0].name = '</script><script>alert(1)</script>&\u2028';
    const html = await controller.map('7', res);
    expect(html).not.toContain('<script>alert');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).toContain('\\u003c/script\\u003e');
    // 페이지는 textContent 로만 넣는다
    expect(html).toContain('name.textContent=s.name');
    expect(html).not.toContain('innerHTML');
  });

  /** 페이지 스크립트를 가짜 카카오 SDK 로 돌린다. 그림 load · error 는 window capture 로 넘긴다. */
  async function runPage() {
    const html = await controller.map('7', res);
    const json =
      /<script type="application\/json" id="store">([\s\S]*?)<\/script>/.exec(
        html,
      )![1];
    const code = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)![1];
    const told: string[] = [];
    const drawn: unknown[] = [];
    // 실제 브라우저처럼 그림의 load 는 window 까지 오지 않는다(error 는 온다)
    const on: Record<string, (e: object) => void> = {};
    const onDoc: Record<string, (e: object) => void> = {};
    let sdk: { src: string; onload(): void; onerror(): void } | undefined;
    let tiles: (() => void) | undefined;
    const timers: { f: () => void; ms: number }[] = [];
    const ctx: Record<string, unknown> = {
      JSON,
      setTimeout: (f: () => void, ms: number) => timers.push({ f, ms }),
      window: {
        MapSheet: { postMessage: (m: string) => told.push(m) },
        addEventListener: (ev: string, f: (e: object) => void) => {
          on[ev] = f;
        },
      },
      document: {
        addEventListener: (ev: string, f: (e: object) => void) => {
          onDoc[ev] = f;
        },
        getElementById: (id: string) =>
          id === 'store' ? { textContent: json } : { id },
        createElement: () => ({
          set textContent(v: string) {
            drawn.push(['name', v]);
          },
        }),
        head: { appendChild: (s: typeof sdk) => (sdk = s) },
      },
    };
    runInNewContext(code, ctx);
    ctx.kakao = {
      maps: {
        load: (cb: () => void) => cb(),
        LatLng: function (lat: number, lng: number) {
          drawn.push(['at', lat, lng]);
        },
        Map: function (this: Record<string, unknown>, _e: unknown, o: object) {
          drawn.push(['map', o]);
          this.setZoomable = (z: boolean) => drawn.push(['zoomable', z]);
        },
        Marker: function () {
          drawn.push(['marker']);
        },
        CustomOverlay: function () {
          drawn.push(['overlay']);
        },
        event: {
          addListener: (_m: unknown, ev: string, f: () => void) => {
            if (ev === 'tilesloaded') tiles = f;
          },
        },
      },
    };
    const img = (naturalWidth: number) => ({
      target: { tagName: 'IMG', naturalWidth },
    });
    return {
      told,
      drawn,
      timers,
      sdk: () => sdk!,
      tiles: () => tiles!(),
      tileLoad: () => onDoc.load(img(256)),
      markerLoad: () => onDoc.load(img(29)),
      imgError: () => on.error(img(0)),
    };
  }

  it('페이지 스크립트는 서버 값으로 핀 · 이름을 그리고 앱에 ready 하나만 알린다', async () => {
    stores[0].name = '</script>"무교점"';
    const p = await runPage();
    expect(p.sdk().src).toBe(
      'https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=js-key',
    );
    p.sdk().onload();
    expect(p.drawn).toEqual([
      ['at', 37.5679, 126.9796],
      [
        'map',
        expect.objectContaining({
          level: 3,
          draggable: false,
          disableDoubleClickZoom: true,
        }),
      ],
      ['zoomable', false],
      ['marker'],
      ['name', '</script>"무교점"'],
      ['overlay'],
    ]);
    expect(p.told).toEqual([]);
    p.tiles();
    p.tiles();
    p.sdk().onerror();
    // 먼저 생긴 것 하나만 알린다
    expect(p.told).toEqual(['ready']);
  });

  it('타일 일부가 실패해도 한 장이라도 받았으면 ready 다 — tilesloaded 는 오지 않는다', async () => {
    const p = await runPage();
    p.sdk().onload();
    p.markerLoad();
    p.imgError();
    expect(p.told).toEqual([]);
    p.tileLoad();
    p.tileLoad();
    expect(p.told).toEqual(['ready']);
  });

  it('타일 하나가 응답 없이 매달려도 첫 타일 3초 뒤 ready 다', async () => {
    const p = await runPage();
    p.sdk().onload();
    p.markerLoad();
    expect(p.timers).toEqual([]);
    p.tileLoad();
    p.tileLoad();
    // 첫 타일에서 한 번만 잰다
    expect(p.timers.map((x) => x.ms)).toEqual([3000]);
    expect(p.told).toEqual([]);
    p.timers[0].f();
    expect(p.told).toEqual(['ready']);
  });

  it('타일을 한 장도 받지 못하면 알리지 않는다 — 앱의 시간 초과가 실패로 본다', async () => {
    const p = await runPage();
    p.sdk().onload();
    p.markerLoad();
    p.imgError();
    p.imgError();
    expect(p.told).toEqual([]);
    expect(p.timers).toEqual([]);
  });

  it('지도를 그리다 오류가 나면 error 하나만 알린다', async () => {
    const html = await controller.map('7', res);
    const json =
      /<script type="application\/json" id="store">([\s\S]*?)<\/script>/.exec(
        html,
      )![1];
    const code = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)![1];
    const told: string[] = [];
    let sdk: { onload(): void; onerror(): void } | undefined;
    let onError: ((e: object) => void) | undefined;
    const ctx: Record<string, unknown> = {
      JSON,
      window: {
        MapSheet: { postMessage: (m: string) => told.push(m) },
        addEventListener: (ev: string, f: (e: object) => void) => {
          if (ev === 'error') onError = f;
        },
      },
      document: {
        addEventListener: () => {},
        getElementById: () => ({ textContent: json }),
        createElement: () => ({}),
        head: { appendChild: (s: typeof sdk) => (sdk = s) },
      },
      // 도메인이 등록되지 않으면 SDK 안에서 오류가 난다
      kakao: { maps: { load: (cb: () => void) => cb() } },
    };
    runInNewContext(code, ctx);
    // 그리다 난 오류는 window 의 error 로 간다
    expect(() => sdk!.onload()).toThrow();
    onError!({});
    sdk!.onerror();
    expect(told).toEqual(['error']);
  });

  it('jsonForScript 는 되읽으면 같은 값이다', () => {
    const v = { name: '<b>&\u2028\u2029"' };
    expect(JSON.parse(jsonForScript(v))).toEqual(v);
  });

  it('앱에 보이지 않는 점포 · 잘못된 번호는 404', async () => {
    stores = [];
    await expect(controller.map('7', res)).rejects.toThrow(
      new NotFoundException(STORE_NOT_FOUND),
    );
    await expect(controller.map('abc', res)).rejects.toThrow(NotFoundException);
    expect(findVisibleStores).toHaveBeenCalledTimes(1);
  });

  it('좌표가 없는 점포는 404', async () => {
    stores[0].latitude = null;
    await expect(controller.map('7', res)).rejects.toThrow(
      new NotFoundException(STORE_MAP_NO_COORDINATE),
    );
  });

  it('키가 없으면 503', async () => {
    key = undefined;
    await expect(controller.map('7', res)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('HTTP 로는 HTML 한 장과 보안 머리를 준다 · 오류는 상태 번호다', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [StoreMapController],
      providers: [
        { provide: StoreCatalogService, useValue: { findVisibleStores } },
        {
          provide: ConfigService,
          useValue: {
            get: (name: string) =>
              name === 'KAKAO_MAP_APP_KEY' ? key : undefined,
          },
        },
      ],
    }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    const server = app.getHttpServer() as App;
    try {
      const ok = await request(server).get('/pickup/stores/7/map').expect(200);
      expect(ok.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(ok.headers['content-security-policy']).toContain('nonce-');
      expect(ok.text).toMatch(/^<!DOCTYPE html>/);
      stores = [];
      await request(server)
        .get('/pickup/stores/7/map')
        .expect(404)
        .expect('Cache-Control', 'no-store');
      stores = [
        {
          storeId: 7,
          bpCodeId: 1,
          name: '무교점',
          latitude: 37.5,
          longitude: 127,
        },
      ];
      key = undefined;
      await request(server)
        .get('/pickup/stores/7/map')
        .expect(503)
        .expect('Cache-Control', 'no-store');
    } finally {
      await app.close();
    }
  });
});
