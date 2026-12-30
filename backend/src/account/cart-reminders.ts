import { Body, ConflictException, Controller, Get, Injectable, Logger, OnModuleDestroy, Put, Query, Req, UseGuards } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ApiOkResponse, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AdminGuard, AuthGuard } from '../auth/guards';
import type { TraceRequest } from '../common/logging/request-context';
export class CartReminderInput {
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiProperty({ minimum: 1, maximum: 43200 }) @IsInt() @Min(1) @Max(43200) waitMinutes!: number;
  @ApiProperty() @Transform(({value}: {value: unknown})=>typeof value==='string'?value.trim():value) @IsString() @MinLength(1) @MaxLength(160) subject!: string;
  @ApiProperty() @Transform(({value}: {value: unknown})=>typeof value==='string'?value.trim():value) @IsString() @MinLength(1) @MaxLength(4000) body!: string;
  @ApiPropertyOptional({format:'date-time'}) @IsOptional() @IsDateString() expectedUpdatedAt?: string;
}
export class CartReminderHistoryQuery {
  @ApiPropertyOptional({default:1}) @IsOptional() @Type(()=>Number) @IsInt() @Min(1) @Max(100000) page=1;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q='';
}
export class CartReminderDeliveryDto {
  @ApiProperty() userId!:string;
  @ApiProperty() episodeId!:string;
  @ApiProperty() fullName!:string;
  @ApiProperty() email!:string;
  @ApiProperty({type:String,nullable:true}) phone!:string|null;
  @ApiProperty({type:String,nullable:true}) subject!:string|null;
  @ApiProperty({type:String,nullable:true}) body!:string|null;
  @ApiProperty({format:'date-time'}) sentAt!:string;
  @ApiProperty({type:String,nullable:true,format:'date-time'}) readAt!:string|null;
  @ApiProperty() messageAvailable!:boolean;
}
export class CartReminderHistoryDto {
  @ApiProperty({type:[CartReminderDeliveryDto]}) items!:CartReminderDeliveryDto[];
  @ApiProperty() total!:number;
  @ApiProperty() page!:number;
  @ApiProperty() pageSize!:number;
}
export class CartReminderSettingsDto {
  @ApiProperty() enabled!: boolean;
  @ApiProperty() waitMinutes!: number;
  @ApiProperty() subject!: string;
  @ApiProperty() body!: string;
  @ApiProperty({format:'date-time'}) updatedAt!: string;
  @ApiProperty({type:String,nullable:true}) lastRunAt!: string | null;
  @ApiProperty({type:String,nullable:true}) lastError!: string | null;
  @ApiProperty() lastSentCount!: number;
  @ApiProperty() deliveryReady!: boolean;
  @ApiProperty() totalSent!: number;
}
@Injectable()
export class CartReminderService implements OnModuleDestroy {
  private readonly logger = new Logger(CartReminderService.name);
  private running: Promise<number> | null = null;
  private stopped = false;
  constructor(private readonly db: DataSource, private readonly audit: AuditService) {}
  async history(input: CartReminderHistoryQuery) {
    return this.db.transaction('REPEATABLE READ',async manager=>{
      const where=`FROM cart_reminder_deliveries d JOIN users u ON u.id=d.user_id LEFT JOIN support_messages m ON m.id=d.message_id
        WHERE ($1='' OR strpos(lower(u.full_name),lower($1))>0 OR strpos(lower(u.email),lower($1))>0 OR strpos(coalesce(u.phone,''),$1)>0 OR strpos(lower(coalesce(d.subject,m.subject,'')),lower($1))>0)`;
      const [count]=await manager.query(`SELECT count(*)::int AS total ${where}`,[input.q.trim()]);
      const items=await manager.query(`SELECT d.user_id AS "userId",d.episode_id AS "episodeId",u.full_name AS "fullName",u.email,u.phone,
        d.sent_at AS "sentAt",coalesce(d.subject,m.subject) AS subject,coalesce(d.body,m.body) AS body,m.read_at AS "readAt",(m.id IS NOT NULL) AS "messageAvailable"
        ${where} ORDER BY d.sent_at DESC,d.user_id,d.episode_id LIMIT 20 OFFSET $2`,[input.q.trim(),(input.page-1)*20]);
      return {items,total:count.total,page:input.page,pageSize:20};
    });
  }
  async settings(): Promise<CartReminderSettingsDto> {
    const [row] = await this.db.query(`SELECT enabled,wait_minutes AS "waitMinutes",subject,body,updated_at AS "updatedAt",
      last_run_at AS "lastRunAt",last_error AS "lastError",last_sent_count AS "lastSentCount",
      (SELECT count(*)::int FROM cart_reminder_deliveries) AS "totalSent",
      EXISTS(SELECT 1 FROM users sender WHERE sender.id=cart_reminder_settings.updated_by AND sender.role='admin' AND sender.status='active') AS "deliveryReady" FROM cart_reminder_settings WHERE id=1`);
    return {...row,updatedAt:row.updatedAt.toISOString(),lastRunAt:row.lastRunAt?.toISOString()??null};
  }
  async save(input: CartReminderInput, actorId: string) {
    await this.db.transaction(async manager=>{
      const [row] = await manager.query('SELECT updated_at FROM cart_reminder_settings WHERE id=1 FOR UPDATE');
      if(input.expectedUpdatedAt && row.updated_at.toISOString()!==new Date(input.expectedUpdatedAt).toISOString()) {
        throw new ConflictException('تنظیمات تغییر کرده است. اطلاعات را تازه‌سازی کنید.');
      }
      await manager.query(`UPDATE cart_reminder_settings SET enabled=$1,wait_minutes=$2,subject=$3,body=$4,updated_by=$5,updated_at=clock_timestamp() WHERE id=1`,[input.enabled,input.waitMinutes,input.subject.trim(),input.body.trim(),actorId]);
      await this.audit.record({action:'cart.reminder_settings.updated',entityType:'inventory',entityId:'cart_reminder_settings',actorUserId:actorId,details:{enabled:input.enabled,waitMinutes:input.waitMinutes}},manager);
    });
    return this.settings();
  }
  @Interval('cart-reminders',30000)
  async scheduled(): Promise<void> {
    if(this.stopped || this.running) return;
    try { await this.runOnce(); } catch {
      this.logger.error('Cart reminder batch failed; delivery transaction rolled back.');
      await this.db.query(`UPDATE cart_reminder_settings SET last_run_at=now(),last_error='اجرای یادآوری ناموفق بود؛ در نوبت بعد دوباره تلاش می‌شود.',last_sent_count=0 WHERE id=1`).catch(()=>undefined);
    }
  }
  runOnce(): Promise<number> {
    if(this.stopped) return Promise.resolve(0);
    if(this.running) return this.running;
    this.running=this.deliver().finally(()=>{this.running=null;}); return this.running;
  }
  async onModuleDestroy() { this.stopped=true; if(this.running) await this.running.catch(()=>undefined); }
  private async deliver(): Promise<number> {
    return this.db.transaction(async manager=>{
      const [lock]=await manager.query('SELECT pg_try_advisory_xact_lock(73812421) AS acquired'); if(!lock.acquired)return 0;
      const [config]=await manager.query(`SELECT s.* FROM cart_reminder_settings s JOIN users sender ON sender.id=s.updated_by AND sender.role='admin' AND sender.status='active' WHERE s.id=1 FOR SHARE OF s,sender`);
      if(!config?.enabled)return 0;
      const rows=await manager.query(`SELECT c.user_id,c.episode_id FROM user_carts c JOIN users u ON u.id=c.user_id
        WHERE c.items <> '[]'::jsonb AND u.role='customer' AND u.status='active'
          AND c.updated_at <= now()-($1::int*interval '1 minute')
          AND NOT EXISTS(SELECT 1 FROM cart_reminder_deliveries d WHERE d.user_id=c.user_id AND d.episode_id=c.episode_id)
          AND EXISTS(SELECT 1 FROM jsonb_array_elements(c.items) line JOIN products p ON p.id=(line->>'productId')::int WHERE p.published=true AND p.colors = '[]'::jsonb AND p.stock-p.reserved_stock >= (line->>'quantity')::int)
          AND NOT EXISTS(SELECT 1 FROM orders o WHERE o.user_id::text=c.user_id::text AND (
            (o.payment_status='paid' AND coalesce(o.paid_at,o.updated_at)>=c.started_at)
            OR (o.created_at>=c.started_at AND (o.status='payment_resolution_required' OR EXISTS(SELECT 1 FROM payment_transactions p WHERE p.order_id=o.id AND p.status IN ('token_requesting','token_ready','redirected','callback_received','verify_pending','verifying','verify_retry_pending','reverse_pending','reverse_retry_pending','manual_review'))))))
        ORDER BY c.updated_at,c.user_id LIMIT 100 FOR UPDATE OF c SKIP LOCKED`,[config.wait_minutes]);
      let sent=0;
      for(const row of rows) {
        const id=randomUUID();
        await manager.query(`INSERT INTO support_messages(id,sender_id,recipient_id,subject,body) VALUES($1,$2,$3,$4,$5)`,[id,config.updated_by,row.user_id,config.subject,config.body]);
        await manager.query(`INSERT INTO cart_reminder_deliveries(user_id,episode_id,message_id,subject,body) VALUES($1,$2,$3,$4,$5)`,[row.user_id,row.episode_id,id,config.subject,config.body]);
        await this.audit.record({action:'cart.reminder.sent',entityType:'inventory',entityId:row.episode_id,actorUserId:config.updated_by,details:{recipientId:row.user_id,messageId:id,waitMinutes:config.wait_minutes}},manager);
        sent++;
      }
      await manager.query(`UPDATE cart_reminder_settings SET last_run_at=now(),last_error=NULL,last_sent_count=$1 WHERE id=1`,[sent]);
      return sent;
    });
  }
}
@ApiTags('Admin cart reminders') @Controller('admin/carts') @UseGuards(AuthGuard,AdminGuard)
export class CartReminderController {
  constructor(private readonly reminders: CartReminderService) {}
  @Get('reminder-settings') @ApiOkResponse({type:CartReminderSettingsDto}) settings(){return this.reminders.settings();}
  @Put('reminder-settings') @ApiOkResponse({type:CartReminderSettingsDto}) save(@Body() input:CartReminderInput,@Req() req:TraceRequest){return this.reminders.save(input,req.user!.id);}
  @Get('reminder-history') @ApiOkResponse({type:CartReminderHistoryDto}) history(@Query() input:CartReminderHistoryQuery){return this.reminders.history(input);}
}
