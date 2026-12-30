import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AdminGuard } from '../auth/guards';
import type { TraceRequest } from '../common/logging/request-context';
import { CategoryService } from '../products/category.service';
import { CategoryInputDto, CategoryDeleteDto, CategoryResponseDto } from '../products/category.dto';
@ApiTags('Admin categories') @Controller('admin/categories') @UseGuards(AuthGuard, AdminGuard)
export class AdminCategoryController {
  constructor(private readonly categories: CategoryService) {}
  @Get() @ApiOkResponse({ type: [CategoryResponseDto] }) list() { return this.categories.list(true); }
  @Post() @ApiCreatedResponse({ type: CategoryResponseDto }) create(@Body() input: CategoryInputDto, @Req() request: TraceRequest) { return this.categories.save(input, request.user!.id); }
  @Patch(':key') @ApiOkResponse({ type: CategoryResponseDto }) update(@Param('key') key: string, @Body() input: CategoryInputDto, @Req() request: TraceRequest) { return this.categories.save(input, request.user!.id, key); }
  @Delete(':key') remove(@Param('key') key: string, @Body() input: CategoryDeleteDto, @Req() request: TraceRequest) { return this.categories.remove(key, request.user!.id, input.replacementKey); }
}
