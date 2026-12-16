import { Module } from '@nestjs/common';
import { OptionProductsController } from './option-products.controller';
import { OptionProductsService } from './option-products.service';

@Module({
  controllers: [OptionProductsController],
  providers: [OptionProductsService],
})
export class OptionProductsModule {}
