import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, Module, Put, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDefined, IsIn, IsInt, IsString, Matches, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { DataSource } from 'typeorm';
import { AuthGuard, AdminGuard } from '../auth/guards';
import { AuthModule } from '../auth/auth.module';
import { AuditService } from '../audit/audit.service';
import type { TraceRequest } from '../common/logging/request-context';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class ContactContentDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) title!:string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(2000) description!:string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(5000) introduction!:string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(60) @Matches(/^[0-9۰-۹٠-٩+()\s-]*$/) phone!:string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(1500) address!:string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(1000) hours!:string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(2000) locationUrl!:string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(5000) note!:string;
}
export class PolicySectionDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) title!:string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(20000) body!:string;
}
export class PolicyContentDto {
  @ApiProperty({enum:['terms','privacy','shipping','returns']}) @IsIn(['terms','privacy','shipping','returns']) slug!:string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) title!:string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(2000) description!:string;
  @ApiProperty({type:[PolicySectionDto]}) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({each:true}) @Type(()=>PolicySectionDto) sections!:PolicySectionDto[];
}
export class SiteContentDto {
  @ApiProperty({type:ContactContentDto}) @IsDefined() @ValidateNested() @Type(()=>ContactContentDto) contact!:ContactContentDto;
  @ApiProperty({type:[PolicyContentDto]}) @IsArray() @ArrayMinSize(4) @ArrayMaxSize(4) @ValidateNested({each:true}) @Type(()=>PolicyContentDto) policies!:PolicyContentDto[];
}
export class SaveSiteContentDto extends SiteContentDto {
  @ApiProperty() @IsInt() @Min(1) expectedVersion!:number;
}
export class SiteContentResponseDto extends SiteContentDto {
  @ApiProperty() version!:number;
  @ApiProperty({format:'date-time'}) updatedAt!:string;
}
@Injectable()
export class SiteContentService {
  constructor(private readonly db:DataSource,private readonly audit:AuditService){}
  async get():Promise<SiteContentResponseDto> {
    const [row]=await this.db.query('SELECT content,version,updated_at FROM site_content WHERE id=1');
    return {...row.content,version:row.version,updatedAt:row.updated_at.toISOString()};
  }
  async save(input:SaveSiteContentDto,actorId:string) {
    if(new Set(input.policies.map(policy=>policy.slug)).size!==4)throw new BadRequestException('هر صفحه قوانین باید دقیقاً یک بار ثبت شود.');
    if(input.contact.locationUrl){
      try {const url=new URL(input.contact.locationUrl);if(url.protocol!=='https:'||url.username||url.password)throw new Error();}
      catch {throw new BadRequestException('پیوند موقعیت باید یک آدرس معتبر با https باشد.');}
    }
    await this.db.transaction(async manager=>{
      const [rows]=await manager.query('UPDATE site_content SET content=$1::jsonb,version=version+1,updated_at=clock_timestamp(),updated_by=$2 WHERE id=1 AND version=$3 RETURNING version',[JSON.stringify({contact:input.contact,policies:input.policies}),actorId,input.expectedVersion]);
      if(!rows.length)throw new ConflictException('محتوا توسط مدیر دیگری تغییر کرده است. قبل از ذخیره دوباره دریافت کنید.');
      await this.audit.record({action:'site.content.updated',entityType:'inventory',entityId:'site_content',actorUserId:actorId,details:{version:rows[0].version}},manager);
    });
    return this.get();
  }
}
@ApiTags('Site content') @Controller('site-content')
export class PublicSiteContentController {
  constructor(private readonly content:SiteContentService){}
  @Get() @ApiOkResponse({type:SiteContentResponseDto}) get(){return this.content.get();}
}
@ApiTags('Admin site content') @Controller('admin/site-content') @UseGuards(AuthGuard,AdminGuard)
export class AdminSiteContentController {
  constructor(private readonly content:SiteContentService){}
  @Get() @ApiOkResponse({type:SiteContentResponseDto}) get(){return this.content.get();}
  @Put() @ApiOkResponse({type:SiteContentResponseDto}) save(@Body() input:SaveSiteContentDto,@Req() req:TraceRequest){return this.content.save(input,req.user!.id);}
}
@Module({imports:[AuthModule],controllers:[PublicSiteContentController,AdminSiteContentController],providers:[SiteContentService]})
export class SiteContentModule {}
