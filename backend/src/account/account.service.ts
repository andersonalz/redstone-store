import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserAddress } from '../entities/entities';
import { OrdersService } from '../orders/orders.service';
import { AccountOverviewDto } from './dto/account-overview.dto';
import { UpdateAccountProfileDto } from './dto/account-overview.dto';
import { AddressInputDto, UpdateAddressDto } from './dto/address.dto';

@Injectable()
export class AccountService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserAddress) private readonly addresses: Repository<UserAddress>,
    private readonly orders: OrdersService,
  ) {}

  async overview(userId: string): Promise<AccountOverviewDto> {
    const user = await this.users.findOneBy({ id: userId });
    if (!user) {
      throw new NotFoundException({ code: 'NOT_FOUND', error: 'حساب کاربری پیدا نشد.' });
    }
    return {
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      recentOrders: await this.orders.listOrders(userId, 5),
    };
  }

  async updateProfile(
    userId: string,
    input: UpdateAccountProfileDto,
  ): Promise<AccountOverviewDto> {
    const user = await this.users.findOneBy({ id: userId });
    if (!user) {
      throw new NotFoundException({ code: 'NOT_FOUND', error: 'حساب کاربری پیدا نشد.' });
    }
    const phone = input.phone?.trim() || null;
    if (phone && phone !== user.phone) {
      const owner = await this.users.findOneBy({ phone });
      if (owner && owner.id !== userId) {
        throw new ConflictException({
          code: 'PHONE_ALREADY_USED',
          error: 'این شماره موبایل برای حساب دیگری ثبت شده است.',
        });
      }
    }
    user.fullName = input.fullName.trim();
    user.phone = phone;
    await this.users.save(user);
    return this.overview(userId);
  }

  async listAddresses(userId: string): Promise<UserAddress[]> {
    return this.addresses.find({ where: { userId }, order: { isDefault: 'DESC', createdAt: 'DESC' } });
  }

  async createAddress(userId: string, input: AddressInputDto): Promise<UserAddress> {
    const count = await this.addresses.count({ where: { userId } });
    const makeDefault = input.isDefault === true || count === 0;
    if (makeDefault) await this.addresses.update({ userId }, { isDefault: false });
    return this.addresses.save(this.addresses.create({ ...input, userId, title: input.title?.trim() || 'آدرس من', recipientName: input.recipientName.trim(), phone: input.phone.trim(), province: input.province.trim(), city: input.city.trim(), street: input.street.trim(), alley: input.alley?.trim() || '', plaque: input.plaque.trim(), unit: input.unit?.trim() || '', postalCode: input.postalCode.trim(), isDefault: makeDefault }));
  }

  async updateAddress(userId: string, id: string, input: UpdateAddressDto): Promise<UserAddress> {
    const row = await this.addresses.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException({ code: 'ADDRESS_NOT_FOUND', error: 'آدرس پیدا نشد.' });
    const makeDefault = input.isDefault === true;
    if (makeDefault) await this.addresses.update({ userId }, { isDefault: false });
    Object.assign(row, { ...input, title: input.title?.trim() || 'آدرس من', recipientName: input.recipientName.trim(), phone: input.phone.trim(), province: input.province.trim(), city: input.city.trim(), street: input.street.trim(), alley: input.alley?.trim() || '', plaque: input.plaque.trim(), unit: input.unit?.trim() || '', postalCode: input.postalCode.trim(), isDefault: makeDefault || row.isDefault });
    return this.addresses.save(row);
  }

  async deleteAddress(userId: string, id: string): Promise<{ ok: true }> {
    const row = await this.addresses.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException({ code: 'ADDRESS_NOT_FOUND', error: 'آدرس پیدا نشد.' });
    await this.addresses.remove(row);
    if (row.isDefault) {
      const next = await this.addresses.findOne({ where: { userId }, order: { createdAt: 'DESC' } });
      if (next) { next.isDefault = true; await this.addresses.save(next); }
    }
    return { ok: true };
  }

  async setDefaultAddress(userId: string, id: string): Promise<UserAddress> {
    const row = await this.addresses.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException({ code: 'ADDRESS_NOT_FOUND', error: 'آدرس پیدا نشد.' });
    await this.addresses.update({ userId }, { isDefault: false });
    row.isDefault = true;
    return this.addresses.save(row);
  }
}
