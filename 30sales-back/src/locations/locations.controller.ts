import { Controller, Get, Param } from '@nestjs/common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { brazilianStateCodeSchema, type BrazilianStateCode } from './locations.dto';
import { LocationsService } from './locations.service';

@Controller('api/v1/locations')
export class LocationsController {
  constructor(private readonly locationsService: LocationsService) {}

  @Get('states')
  listStates() { return this.locationsService.listStates(); }

  @Get('states/:stateCode/cities')
  listCities(@Param('stateCode', new ZodValidationPipe(brazilianStateCodeSchema)) stateCode: BrazilianStateCode) {
    return this.locationsService.listCities(stateCode);
  }
}
