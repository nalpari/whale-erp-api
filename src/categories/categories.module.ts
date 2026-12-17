import { Module } from '@nestjs/common';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';
import { CategoryListsController } from './category-lists.controller';
import { CategoryListsService } from './category-lists.service';

@Module({
  controllers: [CategoryListsController, CategoriesController],
  providers: [CategoryListsService, CategoriesService],
})
export class CategoriesModule {}
