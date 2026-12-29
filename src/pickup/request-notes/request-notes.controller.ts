import {
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UserTypes } from '../../auth/auth.decorators';
import { parseRouteId } from '../../common/route-id';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentCustomer,
  type CustomerPrincipal,
} from '../customers/current-customer.decorator';
import { RecentRequestNoteListDto } from './dto/recent-request-note.dto';
import { MAX_RECENT_REQUEST_NOTES } from './recent-request-notes';

/**
 * 내 최근 요청사항 (S-PRNOTE) — 로그인한 회원만. 넣는 것은 결제 승인이 한다(직접 넣는 경로는 없다).
 * 요청사항 칸의 값은 앱 기기 메모리에만 두고 서버에는 결제 요청(주문)으로만 온다.
 */
@ApiBearerAuth()
@UserTypes('customer')
@ApiUnauthorizedResponse({
  description: '고객 토큰이 없거나 끝난 접속 · 탈퇴한 회원',
})
@Controller('pickup/me/request-notes')
export class RequestNotesController {
  constructor(private readonly prisma: PrismaService) {}

  @ApiOperation({
    summary: '최근 요청사항',
    description:
      '요청사항 바텀시트 — 결제가 승인된 주문의 요청사항을 최근 것이 위로 최대 5개. 같은 글은 한 줄이다.',
  })
  @ApiOkResponse({ type: RecentRequestNoteListDto })
  @Get()
  async list(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
  ): Promise<RecentRequestNoteListDto> {
    const rows = await this.prisma.pickupRecentRequestNote.findMany({
      where: { customerId },
      orderBy: [{ usedAt: 'desc' }, { pickupRecentRequestNoteId: 'desc' }],
      take: MAX_RECENT_REQUEST_NOTES,
    });
    return {
      items: rows.map(({ pickupRecentRequestNoteId, note }) => ({
        requestNoteId: pickupRecentRequestNoteId,
        note,
      })),
    };
  }

  @ApiOperation({
    summary: '최근 요청사항 삭제',
    description:
      '줄 오른쪽 [삭제] — 확인 없이 최근 목록에서 삭제한다. 이미 삭제했거나 남의 것이면 아무것도 하지 않고 204.',
  })
  @ApiParam({
    name: 'requestNoteId',
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiNoContentResponse({ description: '삭제했거나 삭제할 것이 없음' })
  @ApiNotFoundResponse({
    description: 'REQUEST_NOTE_NOT_FOUND — 번호 모양이 아니다',
  })
  @Delete(':requestNoteId')
  @HttpCode(204)
  async remove(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Param('requestNoteId') raw: string,
  ): Promise<void> {
    const id = parseRouteId(raw);
    if (id === null)
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        code: 'REQUEST_NOTE_NOT_FOUND',
        message: '요청사항을 찾을 수 없습니다.',
      });
    await this.prisma.pickupRecentRequestNote.deleteMany({
      where: { pickupRecentRequestNoteId: id, customerId },
    });
  }
}
