import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/admin', headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0, must-revalidate' }] },
      { source: '/super-admin', headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0, must-revalidate' }] },
      { source: '/project-activity-graph.html', headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0, must-revalidate' }] },
    ];
  },
};

export default nextConfig;
