import type { NextConfig } from 'next';

/**
 * Security headers.
 *
 * These are cheap, they apply to every response, and each one closes a
 * different door. Setting them here rather than per-route means a new page
 * cannot be added without them.
 */
const securityHeaders = [
  // Stops the browser guessing a file's type from its contents — the trick that
  // turns an uploaded text file into an executed script.
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Refuses to be embedded in a frame, so the app cannot be invisibly overlaid
  // on a page that tricks the user into clicking things (clickjacking).
  { key: 'X-Frame-Options', value: 'DENY' },
  // Do not leak the page the user came from to other sites.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Turn off browser features this app has no use for. If a dependency is ever
  // compromised, it still cannot reach the camera or the microphone.
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
