import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { readLimitedJsonResponse } from '../common/read-limited-json-response';
import { type BrazilianCityDto, type BrazilianStateCode } from './locations.dto';

const IBGE_API_BASE_URL = 'https://servicodados.ibge.gov.br/api/v1/localidades';
const IBGE_REQUEST_TIMEOUT_MS = 5_000;
const IBGE_RESPONSE_MAX_BYTES = 1_048_576;
const CITY_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;
const ibgeCitiesSchema = z.array(z.object({ id: z.number().int().positive(), nome: z.string().trim().min(1).max(120) }).passthrough()).max(1_000);

type CachedCities = { readonly data: BrazilianCityDto[]; readonly expiresAt: number };

@Injectable()
export class BrazilianLocationsProvider {
  private readonly cityCache = new Map<BrazilianStateCode, CachedCities>();
  private readonly cityRequests = new Map<BrazilianStateCode, Promise<BrazilianCityDto[]>>();

  async listCities(stateCode: BrazilianStateCode): Promise<BrazilianCityDto[]> {
    const cached = this.cityCache.get(stateCode);
    if (cached && cached.expiresAt > Date.now()) return cached.data;
    const pending = this.cityRequests.get(stateCode);
    if (pending) return pending;

    const request = this.fetchCities(stateCode, cached);
    this.cityRequests.set(stateCode, request);
    try { return await request; }
    finally { this.cityRequests.delete(stateCode); }
  }

  private async fetchCities(stateCode: BrazilianStateCode, staleCache: CachedCities | undefined): Promise<BrazilianCityDto[]> {
    try {
      const response = await fetch(`${IBGE_API_BASE_URL}/estados/${stateCode}/municipios?orderBy=nome`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(IBGE_REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('IBGE request failed');
      const result = await readLimitedJsonResponse(response, IBGE_RESPONSE_MAX_BYTES);
      if (!result.ok) throw new Error('IBGE response unavailable');
      const parsed = ibgeCitiesSchema.safeParse(result.payload);
      if (!parsed.success) throw new Error('IBGE response invalid');
      const cities = parsed.data.map((city) => ({ id: city.id, name: city.nome }));
      this.cityCache.set(stateCode, { data: cities, expiresAt: Date.now() + CITY_CACHE_TTL_MS });
      return cities;
    } catch {
      if (staleCache) return staleCache.data;
      throw new ServiceUnavailableException({ code: 'BRAZILIAN_CITIES_UNAVAILABLE', message: 'The city list is temporarily unavailable.' });
    }
  }
}
