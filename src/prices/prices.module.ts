import { Module } from '@nestjs/common';
import { PriceHistoriesService } from './price-histories.service';
import { PricesController } from './prices.controller';
import { PricesService } from './prices.service';

@Module({
  controllers: [PricesController],
  providers: [PricesService, PriceHistoriesService],
})
export class PricesModule {}
