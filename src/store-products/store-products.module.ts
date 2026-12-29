import { Module } from '@nestjs/common';
import { AdminScopeModule } from '../admin-scope/admin-scope.module';
import { StoreProductsController } from './store-products.controller';
import { StoreProductsService } from './store-products.service';

@Module({
  imports: [AdminScopeModule],
  controllers: [StoreProductsController],
  providers: [StoreProductsService],
})
export class StoreProductsModule {}
