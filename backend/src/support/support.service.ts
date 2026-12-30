import { ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, Repository } from 'typeorm';
import {
  ContactMessage,
  NewsletterSubscription,
  Order,
  SparePartRequest,
} from '../entities/entities';
import type {
  CreateContactMessageDto,
  CreateSparePartRequestDto,
  NewsletterSubscriptionDto,
  UpdateContactStatusDto,
  UpdateSparePartStatusDto,
} from './support.dto';

@Injectable()
export class SupportService {
  constructor(
    private readonly database: DataSource,
    @InjectRepository(ContactMessage) private readonly contacts: Repository<ContactMessage>,
    @InjectRepository(SparePartRequest) private readonly spareParts: Repository<SparePartRequest>,
    @InjectRepository(NewsletterSubscription) private readonly newsletter: Repository<NewsletterSubscription>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
  ) {}

  async recipients(query: string) {
    const term = query.trim().slice(0, 100);
    if (term.length < 2) return [];
    return this.database.query(`SELECT id, full_name AS "fullName", email, phone FROM users
      WHERE status = 'active' AND role = 'customer' AND
      (strpos(lower(email), lower($1)) > 0 OR strpos(full_name, $1) > 0 OR strpos(coalesce(phone, ''), $1) > 0)
      ORDER BY full_name, id LIMIT 20`, [term]);
  }

  async sentMessages(page: number) {
    const messages = await this.database.query(`SELECT m.id, m.subject, m.body, m.created_at AS "createdAt", m.read_at AS "readAt",
      u.full_name AS "recipientName", u.email AS "recipientEmail", u.id AS "recipientId"
      FROM support_messages m JOIN users u ON u.id = m.recipient_id
      ORDER BY m.created_at DESC, m.id LIMIT 21 OFFSET $1`, [(page - 1) * 20]);
    return { messages: messages.slice(0, 20), hasMore: messages.length > 20 };
  }

  async sendMessage(senderId: string, input: import('./support.dto').SendSupportMessageDto) {
    return this.database.transaction(async (manager) => {
      const users = await manager.query(`SELECT id FROM users WHERE id = $1 AND status = 'active' AND role = 'customer' FOR SHARE`, [input.recipientId]);
      if (!users.length) throw new NotFoundException('کاربر فعال پیدا نشد.');
      await manager.query(`INSERT INTO support_messages (id, sender_id, recipient_id, subject, body)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
        [input.id, senderId, input.recipientId, input.subject.trim(), input.body.trim()]);
      const [row] = await manager.query(`SELECT id, sender_id, recipient_id, subject, body FROM support_messages WHERE id = $1`, [input.id]);
      if (row.sender_id !== senderId || row.recipient_id !== input.recipientId || row.subject !== input.subject.trim() || row.body !== input.body.trim()) {
        throw new ConflictException('شناسهٔ پیام تکراری است.');
      }
      return { id: row.id, ok: true };
    });
  }

  async userMessages(userId: string, page: number) {
    const messages = await this.database.query(`SELECT id, subject, body, created_at AS "createdAt", read_at AS "readAt"
      FROM support_messages WHERE recipient_id = $1 ORDER BY created_at DESC, id LIMIT 21 OFFSET $2`, [userId, (page - 1) * 20]);
    return { messages: messages.slice(0, 20), hasMore: messages.length > 20 };
  }

  async readMessage(userId: string, id: string) {
    const rows = await this.database.query(`UPDATE support_messages SET read_at = coalesce(read_at, now())
      WHERE id = $1 AND recipient_id = $2 RETURNING id`, [id, userId]);
    if (!rows[0]?.length) throw new NotFoundException('پیام پیدا نشد.');
    return { ok: true };
  }

  async createContact(input: CreateContactMessageDto): Promise<{ id: string; ok: true }> {
    const row = await this.contacts.save(this.contacts.create({
      name: input.name.trim(),
      phone: input.phone.trim(),
      subject: input.subject,
      message: input.message.trim(),
      status: 'new',
    }));
    return { id: row.id, ok: true };
  }

  async createSparePart(input: CreateSparePartRequestDto): Promise<{ id: string; ok: true }> {
    const orderNumber = input.orderNumber.trim();
    const phone = input.phone.trim();
    const order = await this.orders.findOne({ where: { orderNumber } });
    if (!order || order.phone !== phone) {
      throw new UnauthorizedException({
        code: 'ORDER_IDENTITY_MISMATCH',
        error: 'شماره سفارش و موبایل خریدار با یکدیگر مطابقت ندارند.',
      });
    }
    const row = await this.spareParts.save(this.spareParts.create({
      orderId: order.id,
      orderNumber: order.orderNumber,
      phone,
      productReference: input.productReference.trim(),
      sheetNumber: input.sheetNumber.trim(),
      partNumber: input.partNumber.trim(),
      description: input.description?.trim() ?? '',
      status: 'submitted',
    }));
    return { id: row.id, ok: true };
  }

  async subscribe(input: NewsletterSubscriptionDto): Promise<{ ok: true }> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.newsletter.findOne({ where: { email } });
    await this.newsletter.save(existing ? { ...existing, active: true } : this.newsletter.create({ email, active: true }));
    return { ok: true };
  }

  async adminList(page = 1, query = '', status = 'all') {
    const term = query.trim().slice(0, 100);
    const contactsQuery = this.contacts.createQueryBuilder('contact');
    const partsQuery = this.spareParts.createQueryBuilder('part');
    if (term) {
      contactsQuery.andWhere(new Brackets((qb) => {
        qb.where('strpos(lower(contact.name), lower(:term)) > 0')
          .orWhere('strpos(contact.phone, :term) > 0')
          .orWhere('strpos(lower(contact.message), lower(:term)) > 0');
      }), { term });
      partsQuery.andWhere(new Brackets((qb) => {
        qb.where('strpos(lower(part.orderNumber), lower(:term)) > 0')
          .orWhere('strpos(part.phone, :term) > 0')
          .orWhere('strpos(lower(part.productReference), lower(:term)) > 0')
          .orWhere('strpos(lower(part.description), lower(:term)) > 0');
      }), { term });
    }
    if (status === 'open') {
      contactsQuery.andWhere('contact.status IN (:...statuses)', { statuses: ['new', 'in_progress'] });
      partsQuery.andWhere('part.status IN (:...statuses)', { statuses: ['submitted', 'reviewing'] });
    } else if (status === 'closed') {
      contactsQuery.andWhere('contact.status = :status', { status: 'resolved' });
      partsQuery.andWhere('part.status IN (:...statuses)', { statuses: ['fulfilled', 'rejected'] });
    }
    const [[contacts, contactCount], [spareParts, sparePartCount], newsletterCount] = await Promise.all([
      contactsQuery.orderBy('contact.createdAt', 'DESC').addOrderBy('contact.id', 'DESC').take(20).skip((page - 1) * 20).getManyAndCount(),
      partsQuery.orderBy('part.createdAt', 'DESC').addOrderBy('part.id', 'DESC').take(20).skip((page - 1) * 20).getManyAndCount(),
      this.newsletter.count({ where: { active: true } }),
    ]);
    return { contacts, spareParts, contactCount, sparePartCount, newsletterCount, hasMore: page * 20 < Math.max(contactCount, sparePartCount) };
  }

  async updateContact(id: string, input: UpdateContactStatusDto): Promise<ContactMessage> {
    const row = await this.contacts.findOne({ where: { id } });
    if (!row) throw new NotFoundException({ code: 'CONTACT_NOT_FOUND', error: 'پیام پیدا نشد.' });
    row.status = input.status;
    return this.contacts.save(row);
  }

  async updateSparePart(id: string, input: UpdateSparePartStatusDto): Promise<SparePartRequest> {
    const row = await this.spareParts.findOne({ where: { id } });
    if (!row) throw new NotFoundException({ code: 'SPARE_PART_REQUEST_NOT_FOUND', error: 'درخواست قطعه پیدا نشد.' });
    row.status = input.status;
    return this.spareParts.save(row);
  }
}
