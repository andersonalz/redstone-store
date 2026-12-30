import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiCreatedResponse, ApiProperty, ApiPropertyOptional, ApiTags, OmitType } from '@nestjs/swagger';
import { Transform,Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested, IsOptional } from 'class-validator';
import { DataSource } from 'typeorm';
import { AuthGuard,AdminGuard } from '../auth/guards';
import { AuthModule } from '../auth/auth.module';
import { AuditService } from '../audit/audit.service';
import type { TraceRequest } from '../common/logging/request-context';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class ArticleSectionDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) heading!:string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(10000) body!:string;
}
export class ArticleInput {
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(160) @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) slug!:string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) title!:string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) excerpt!:string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) category!:string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) authorName!:string;
  @ApiProperty() @IsInt() @Min(1) @Max(180) readMinutes!:number;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(2000) coverUrl!:string;
  @ApiProperty({enum:['draft','published']}) @IsIn(['draft','published']) status!:'draft'|'published';
  @ApiProperty({type:[ArticleSectionDto]}) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({each:true}) @Type(()=>ArticleSectionDto) content!:ArticleSectionDto[];
}
export class ArticleUpdate extends ArticleInput { @ApiProperty() @IsInt() @Min(1) expectedVersion!:number; }
export class ArticleVersion { @ApiProperty() @Type(()=>Number) @IsInt() @Min(1) expectedVersion!:number; }
export class ArticleQuery {
  @ApiPropertyOptional({default:1}) @IsOptional() @Type(()=>Number) @IsInt() @Min(1) @Max(100000) page=1;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q='';
}
export class AdminArticleQuery extends ArticleQuery { @ApiPropertyOptional({enum:['all','draft','published']}) @IsOptional() @IsIn(['all','draft','published']) status='all'; }
export class ArticleSummaryDto extends OmitType(ArticleInput,['content'] as const) {
  @ApiProperty({format:'uuid'}) id!:string;
  @ApiProperty() version!:number;
  @ApiProperty({type:String,nullable:true,format:'date-time'}) publishedAt!:string|null;
  @ApiProperty({format:'date-time'}) updatedAt!:string;
}
export class ArticleResponseDto extends ArticleSummaryDto { @ApiProperty({type:[ArticleSectionDto]}) content!:ArticleSectionDto[]; }
export class ArticlePageDto {
  @ApiProperty({type:[ArticleSummaryDto]}) items!:ArticleSummaryDto[];
  @ApiProperty() total!:number;
  @ApiProperty() page!:number;
  @ApiProperty() pageSize!:number;
}
const columns=`id,slug,title,excerpt,category,author_name AS "authorName",read_minutes AS "readMinutes",cover_url AS "coverUrl",status,version,published_at AS "publishedAt",updated_at AS "updatedAt"`;
@Injectable()
export class JournalService {
  constructor(private readonly db:DataSource,private readonly audit:AuditService){}
  async list(input:ArticleQuery,admin=false,status='all') {
    return this.db.transaction('REPEATABLE READ',async manager=>{
      const filter=admin?status:'published';
      const where=`WHERE ($1='all' OR status=$1) AND ($2='' OR strpos(lower(title),lower($2))>0 OR strpos(lower(category),lower($2))>0 OR strpos(lower(author_name),lower($2))>0)`;
      const [count]=await manager.query(`SELECT count(*)::int AS total FROM journal_articles ${where}`,[filter,input.q.trim()]);
      const items=await manager.query(`SELECT ${columns} FROM journal_articles ${where} ORDER BY ${admin?'updated_at':'published_at'} DESC,id LIMIT 20 OFFSET $3`,[filter,input.q.trim(),(input.page-1)*20]);
      return {items,total:count.total,page:input.page,pageSize:20};
    });
  }
  async get(value:string,admin=false) {
    const [row]=await this.db.query(`SELECT ${columns},content FROM journal_articles WHERE ${admin?'id=$1':'slug=$1 AND status=\'published\''}`,[value]);
    if(!row)throw new NotFoundException('مطلب پیدا نشد.');return row;
  }
  private validateCover(url:string) {
    if(!url)return;
    if(/^\/upload\/[a-zA-Z0-9/_-]+\.(?:png|jpe?g|webp|avif)$/i.test(url))return;
    try {const parsed=new URL(url);if(parsed.protocol!=='https:'||parsed.username||parsed.password)throw new Error();}
    catch {throw new BadRequestException('نشانی تصویر باید با https یا مسیر معتبر /upload/ شروع شود.');}
  }
  async save(input:ArticleInput,actorId:string,id?:string,version?:number) {
    this.validateCover(input.coverUrl);
    let articleId=id;
    try {
      await this.db.transaction(async manager=>{
        const values=[input.slug,input.title,input.excerpt,input.category,input.authorName,input.readMinutes,input.coverUrl,JSON.stringify(input.content),input.status,actorId];
        if(id){
          const [current]=await manager.query('SELECT slug,published_at,version FROM journal_articles WHERE id=$1 FOR UPDATE',[id]);
          if(!current)throw new NotFoundException('مطلب پیدا نشد.');
          if(current.version!==version)throw new ConflictException('مطلب تغییر کرده است. قبل از ذخیره دوباره دریافت کنید.');
          if(current.published_at&&current.slug!==input.slug)throw new BadRequestException('آدرس مطلب پس از اولین انتشار قابل تغییر نیست.');
          await manager.query(`UPDATE journal_articles SET slug=$1,title=$2,excerpt=$3,category=$4,author_name=$5,read_minutes=$6,cover_url=$7,content=$8::jsonb,status=$9::varchar,updated_by=$10,version=version+1,updated_at=clock_timestamp(),published_at=CASE WHEN $9::varchar='published' THEN coalesce(published_at,clock_timestamp()) ELSE published_at END WHERE id=$11`,[...values,id]);
        }else{
          const [row]=await manager.query(`INSERT INTO journal_articles(slug,title,excerpt,category,author_name,read_minutes,cover_url,content,status,updated_by,published_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::varchar,$10,CASE WHEN $9::varchar='published' THEN clock_timestamp() ELSE NULL END) RETURNING id`,values);articleId=row.id;
        }
        await this.audit.record({action:id?'journal.article.updated':'journal.article.created',entityType:'journal',entityId:articleId,actorUserId:actorId,details:{status:input.status}},manager);
      });
    }catch(error){if((error as {code?:string}).code==='23505')throw new ConflictException('این آدرس قبلاً برای مطلب دیگری استفاده شده است.');throw error;}
    return this.get(articleId!,true);
  }
  async remove(id:string,version:number,actorId:string) {
    await this.db.transaction(async manager=>{
      const [row]=await manager.query('SELECT version FROM journal_articles WHERE id=$1 FOR UPDATE',[id]);
      if(!row)throw new NotFoundException('مطلب پیدا نشد.');if(row.version!==version)throw new ConflictException('مطلب تغییر کرده است. دوباره دریافت کنید.');
      await manager.query('DELETE FROM journal_articles WHERE id=$1',[id]);
      await this.audit.record({action:'journal.article.deleted',entityType:'journal',entityId:id,actorUserId:actorId},manager);
    });return {ok:true};
  }
}
@ApiTags('Journal') @Controller('journal')
export class JournalController {
  constructor(private readonly journal:JournalService){}
  @Get() @ApiOkResponse({type:ArticlePageDto}) list(@Query() input:ArticleQuery){return this.journal.list(input);}
  @Get(':slug') @ApiOkResponse({type:ArticleResponseDto}) get(@Param('slug') slug:string){return this.journal.get(slug);}
}
@ApiTags('Admin journal') @Controller('admin/journal') @UseGuards(AuthGuard,AdminGuard)
export class AdminJournalController {
  constructor(private readonly journal:JournalService){}
  @Get() @ApiOkResponse({type:ArticlePageDto}) list(@Query() input:AdminArticleQuery){return this.journal.list(input,true,input.status);}
  @Get(':id') @ApiOkResponse({type:ArticleResponseDto}) get(@Param('id',ParseUUIDPipe) id:string){return this.journal.get(id,true);}
  @Post() @ApiCreatedResponse({type:ArticleResponseDto}) create(@Body() input:ArticleInput,@Req() req:TraceRequest){return this.journal.save(input,req.user!.id);}
  @Put(':id') @ApiOkResponse({type:ArticleResponseDto}) update(@Param('id',ParseUUIDPipe) id:string,@Body() input:ArticleUpdate,@Req() req:TraceRequest){return this.journal.save(input,req.user!.id,id,input.expectedVersion);}
  @Delete(':id') remove(@Param('id',ParseUUIDPipe) id:string,@Query() input:ArticleVersion,@Req() req:TraceRequest){return this.journal.remove(id,input.expectedVersion,req.user!.id);}
}
@Module({imports:[AuthModule],controllers:[JournalController,AdminJournalController],providers:[JournalService]})
export class JournalModule {}
