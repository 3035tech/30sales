import { Module } from '@nestjs/common';
import { BrazilianLocationsProvider } from './brazilian-locations.provider';
import { LocationsController } from './locations.controller';
import { LocationsService } from './locations.service';

@Module({ controllers: [LocationsController], providers: [LocationsService, BrazilianLocationsProvider] })
export class LocationsModule {}
