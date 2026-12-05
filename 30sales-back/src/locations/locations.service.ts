import { Injectable } from '@nestjs/common';
import { BRAZILIAN_STATE_CODES } from './locations.dto';
import { BrazilianLocationsProvider } from './brazilian-locations.provider';
import { BrazilianStateDto, type BrazilianCityDto, type BrazilianStateCode } from './locations.dto';
import { BRAZILIAN_STATE_NAMES } from './brazilian-states.constants';

const BRAZILIAN_STATES: readonly BrazilianStateDto[] = BRAZILIAN_STATE_CODES.map((code) => new BrazilianStateDto(code, BRAZILIAN_STATE_NAMES[code]));

@Injectable()
export class LocationsService {
  constructor(private readonly locationsProvider: BrazilianLocationsProvider) {}

  listStates(): readonly BrazilianStateDto[] { return BRAZILIAN_STATES; }

  listCities(stateCode: BrazilianStateCode): Promise<BrazilianCityDto[]> {
    return this.locationsProvider.listCities(stateCode);
  }
}
