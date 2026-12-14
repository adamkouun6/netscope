import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{source:'/social.png',headers:[{key:'Cache-Control',value:'public, max-age=86400'}]}, {source:'/analytics/:path*',headers:[{key:'Cache-Control',value:'public, max-age=120, stale-while-revalidate=300'}]}, {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Frame-Options', value: 'DENY' },
        ...(process.env.NODE_ENV==='development'?[{ key: 'Content-Security-Policy', value: [
          "default-src 'self'", "base-uri 'none'", "frame-ancestors 'none'", "object-src 'none'", "form-action 'self'",
          `script-src 'self' 'unsafe-inline' 'unsafe-eval'`,
          "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "frame-src https://www.openstreetmap.org", "connect-src 'self' https:",
        ].join('; ') }]:[]),
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
};

export default config;
