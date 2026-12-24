import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsInt, Max, Min } from 'class-validator';

/** 카드를 받을 점포 — 쉼표로 잇는다(?ids=1,2,3). 앱은 화면에 보일 20곳씩 묻는다 (F-STRLST). */
export class PickupStoreCardsQueryDto {
  // 키를 되풀이한 꼴(?ids=1&ids=2)도 받는다. 빈 조각은 버리고 같은 번호는 한 번만 센다
  @ApiProperty({
    type: String,
    example: '1,2,3',
    description: '점포 번호를 쉼표로 이은 것(20곳까지)',
  })
  @Transform(({ value }: { value: unknown }) => [
    ...new Set(
      [value]
        .flat()
        .join(',')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
        .map(Number),
    ),
  ])
  @ArrayMinSize(1, { message: '점포 번호가 없습니다.' })
  @ArrayMaxSize(20, { message: '점포는 한 번에 20곳까지입니다.' })
  @IsInt({ each: true, message: '점포 번호가 숫자가 아닙니다.' })
  @Min(1, { each: true, message: '점포 번호가 숫자가 아닙니다.' })
  @Max(2_147_483_647, { each: true, message: '점포 번호가 숫자가 아닙니다.' })
  ids: number[];
}
