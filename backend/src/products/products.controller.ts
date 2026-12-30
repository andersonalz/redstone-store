import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ProductsService } from './products.service';
import { ProductListResponseDto, ProductResponseDto } from './dto/product-response.dto';
import { ProductQueryDto } from './dto/product-query.dto';
@ApiTags('Products') @Controller('products') export class ProductsController {
  constructor(private products: ProductsService) {}
  @Get() @ApiOkResponse({ type: ProductListResponseDto }) async list(@Query() query: ProductQueryDto): Promise<ProductListResponseDto> { return { products: await this.products.list(query) }; }
  @Get(':slug') @ApiOkResponse({ type: ProductResponseDto }) one(@Param('slug') slug: string): Promise<ProductResponseDto> { return this.products.bySlug(slug); }
}
