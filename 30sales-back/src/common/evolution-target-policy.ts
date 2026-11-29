const allowedPrivateHosts = new Set((process.env.EVOLUTION_ALLOWED_PRIVATE_HOSTS ?? '').split(',').map((host) => host.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean));

/** Exact, operator-controlled exception for Evolution instances hosted on private DNS. */
export function isAllowedPrivateEvolutionHost(hostname: string): boolean {
  return allowedPrivateHosts.has(hostname.toLowerCase().replace(/\.$/, ''));
}
