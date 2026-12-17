import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { ProductImagesService } from './product-images.service';
import { ProductListsController } from './product-lists.controller';
import { ProductListsService } from './product-lists.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [StorageModule],
  // 등록 순서가 곧 경로 순서다 — 리스트가 먼저여야 /products/lists 를 /products/:id 가 가로채지 않는다.
  controllers: [ProductListsController, ProductsController],
  providers: [ProductsService, ProductListsService, ProductImagesService],
})
export class ProductsModule {}
