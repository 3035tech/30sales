import { z } from 'zod';
import { brazilianCitySchema, brazilianStateSchema } from '../contracts';
import { request } from '../request';

export const locationsApi = {
  states: () => request('/api/v1/locations/states', z.array(brazilianStateSchema)),
  cities: (stateCode: string) => request(`/api/v1/locations/states/${encodeURIComponent(stateCode)}/cities`, z.array(brazilianCitySchema)),
};
