import { Module } from '@nestjs/common';
import { ProductBadgesController } from './product-badges.controller';
import { ProductBadgesService } from './product-badges.service';

@Module({
  controllers: [ProductBadgesController],
  providers: [ProductBadgesService],
})
export class ProductBadgesModule {}
