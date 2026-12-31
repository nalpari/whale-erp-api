import {
  Controller,
  Get,
  Logger,
  NotFoundException,
  Param,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../auth/auth.decorators';
import { parseRouteId } from '../../common/route-id';
import { StoreCatalogService } from '../catalog/store-catalog.service';
import { STORE_NOT_FOUND } from './stores.service';
import { storeMapPage } from './store-map-page';

export const STORE_MAP_NO_COORDINATE = '점포 좌표가 없습니다.';
export const STORE_MAP_UNAVAILABLE = '지도를 불러올 수 없습니다.';

/**
 * 앱의 점포 지도 창이 웹뷰로 여는 카카오 지도 페이지 (PL-STRINF SIF-03). 로그인 없이 연다.
 * 점포 번호만 받고 이름 · 좌표는 앱에 보이는 점포에서 읽는다 — 주소로 받은 글을 우리 도메인 페이지에 띄우지 않는다.
 * 오류는 HTTP 상태로만 알린다(앱은 모두 불러오기 실패로 본다).
 */
@ApiExcludeController()
@Public()
@Controller('pickup/stores')
export class StoreMapController {
  private readonly logger = new Logger(StoreMapController.name);
  private warned = false;

  constructor(
    private readonly catalog: StoreCatalogService,
    private readonly config: ConfigService,
  ) {}

  @Get(':storeId/map')
  async map(
    @Param('storeId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    // 오류(404 · 503)도 캐시에 두지 않는다 — 좌표 · 키를 넣은 뒤 다시 열면 바로 보이게
    res.set({ 'Cache-Control': 'no-store' });
    const storeId = parseRouteId(raw);
    if (storeId === null) throw new NotFoundException(STORE_NOT_FOUND);
    const [store] = await this.catalog.findVisibleStores({
      storeIds: [storeId],
    });
    if (!store) throw new NotFoundException(STORE_NOT_FOUND);
    const { name, latitude, longitude } = store;
    if (latitude === null || longitude === null)
      throw new NotFoundException(STORE_MAP_NO_COORDINATE);
    const key = this.config.get<string>('KAKAO_MAP_APP_KEY');
    if (!key) {
      // 앱이 다시 시도할 때마다 쌓이지 않게 한 번만 남긴다
      if (!this.warned)
        this.logger.error('KAKAO_MAP_APP_KEY 가 없어 점포 지도를 내지 못한다');
      this.warned = true;
      throw new ServiceUnavailableException(STORE_MAP_UNAVAILABLE);
    }
    const page = storeMapPage({ name, latitude, longitude }, key);
    // Referrer-Policy 는 기본값 그대로 — 카카오가 Referer 로 등록 도메인을 확인한다
    res.set({
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': page.csp,
      'X-Content-Type-Options': 'nosniff',
    });
    return page.html;
  }
}
