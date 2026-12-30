import { ConflictException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CouponReservationStatus } from '../common/enums/coupon-reservation-status.enum';
import { Coupon, CouponReservation } from '../entities/entities';

export interface CouponQuote {
  code: string;
  title: string;
  discountToman: number;
  updatedAt: Date;
}

@Injectable()
export class CouponReservationService {
  async calculate(
    manager: EntityManager,
    rawCode: string,
    subtotalToman: number,
    lockCoupon: boolean,
  ): Promise<CouponQuote> {
    const code = rawCode.trim().toUpperCase();
    let query = manager
      .getRepository(Coupon)
      .createQueryBuilder('coupon')
      .where('coupon.code = :code', { code })
      .andWhere('coupon.active = true');
    if (lockCoupon) {
      query = query.setLock('pessimistic_write');
    }
    const coupon = await query.getOne();
    if (!coupon || subtotalToman < coupon.minOrderToman) {
      throw this.invalidCoupon();
    }

    if (coupon.usageLimit !== null) {
      const reservations = manager.getRepository(CouponReservation);
      const [reserved, consumed] = await Promise.all([
        reservations.countBy({
          couponId: coupon.code,
          status: CouponReservationStatus.RESERVED,
        }),
        reservations.countBy({
          couponId: coupon.code,
          status: CouponReservationStatus.CONSUMED,
        }),
      ]);
      // usageCount may contain successful uses from before coupon_reservations
      // existed. It is only a legacy floor; new capacity is driven by reservation rows.
      const allocated = reserved + Math.max(consumed, coupon.usageCount);
      if (allocated >= coupon.usageLimit) {
        throw this.invalidCoupon();
      }
    }

    let discountToman =
      coupon.kind === 'percent'
        ? Math.floor((subtotalToman * coupon.value) / 100)
        : coupon.value;
    if (coupon.maxDiscountToman !== null) {
      discountToman = Math.min(discountToman, coupon.maxDiscountToman);
    }
    return {
      code: coupon.code,
      title: coupon.title,
      discountToman: Math.min(discountToman, subtotalToman),
      updatedAt: coupon.updatedAt,
    };
  }

  async reserve(
    manager: EntityManager,
    coupon: CouponQuote,
    orderId: string,
    userId: string,
    expiresAt: Date,
  ): Promise<CouponReservation> {
    const repository = manager.getRepository(CouponReservation);
    return repository.save(repository.create({
      couponId: coupon.code,
      orderId,
      userId,
      status: CouponReservationStatus.RESERVED,
      discountToman: String(coupon.discountToman),
      expiresAt,
      consumedAt: null,
      releasedAt: null,
    }));
  }

  async consume(manager: EntityManager, orderId: string, consumedAt = new Date()): Promise<boolean> {
    const reservation = await manager.getRepository(CouponReservation).findOne({
      where: { orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!reservation || reservation.status !== CouponReservationStatus.RESERVED) {
      return false;
    }
    const coupon = await manager.getRepository(Coupon).findOne({
      where: { code: reservation.couponId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!coupon) {
      throw new ConflictException({ code: 'COUPON_NOT_FOUND', error: 'کوپن رزروشده پیدا نشد.' });
    }
    reservation.status = CouponReservationStatus.CONSUMED;
    reservation.consumedAt = consumedAt;
    coupon.usageCount += 1;
    await manager.getRepository(CouponReservation).save(reservation);
    await manager.getRepository(Coupon).save(coupon);
    return true;
  }

  async release(manager: EntityManager, orderId: string, releasedAt = new Date()): Promise<boolean> {
    const reservation = await manager.getRepository(CouponReservation).findOne({
      where: { orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!reservation || reservation.status !== CouponReservationStatus.RESERVED) {
      return false;
    }
    reservation.status = CouponReservationStatus.RELEASED;
    reservation.releasedAt = releasedAt;
    await manager.getRepository(CouponReservation).save(reservation);
    return true;
  }

  private invalidCoupon(): ConflictException {
    return new ConflictException({ code: 'INVALID_COUPON', error: 'کد تخفیف معتبر نیست.' });
  }
}
