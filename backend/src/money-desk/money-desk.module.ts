import { Module } from '@nestjs/common';
import { MoneyDeskRepository } from './money-desk.repository';
import { MoneyDeskResolver } from './money-desk.resolver';
import { MoneyDeskService } from './money-desk.service';

@Module({ providers: [MoneyDeskRepository, MoneyDeskService, MoneyDeskResolver] })
export class MoneyDeskModule {}
