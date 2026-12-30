import { CatalogQueryDto } from './catalog-query.dto';
import { ProductsService } from './products.service';
import { CatalogPageDto } from './dto/product-response.dto';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CategoryService } from './category.service';
import { CategoryResponseDto } from './category.dto';
@ApiTags('Catalog') @Controller('catalog/categories')
export class CategoryController {
  constructor(private readonly categories: CategoryService) {}
  @Get() @ApiOkResponse({ type: [CategoryResponseDto] })
  list() { return this.categories.list(); }
}

@ApiTags('Catalog') @Controller('catalog/products')
export class CatalogProductsController {
  constructor(private readonly products: ProductsService) {}
  @Get() @ApiOkResponse({ type: CatalogPageDto })
  list(@Query() input: CatalogQueryDto) { return this.products.catalog(input); }
}
