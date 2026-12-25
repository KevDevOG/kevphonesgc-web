import { MetadataRoute } from 'next'
import { getPublicDeviceIds } from '@/components/public/stock/get-public-stock'
import { getDevicePath } from '@/lib/catalog/public-device'

// Read in every request, so that it only lists devices published at that moment. When they cannot
// be read it fails: a shorter list would tell search engines that they are gone.
export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = 'https://kevphones.es'
  const deviceIds = await getPublicDeviceIds()

  return [
    {
      url: `${baseUrl}/`,
      changeFrequency: 'daily',
      priority: 1,
    },
    {
      url: `${baseUrl}/stock`,
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/stock/iphone`,
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/cotizar`,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/vender`,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    ...deviceIds.map(id => ({
      url: `${baseUrl}${getDevicePath(id)}`,
      changeFrequency: 'daily' as const,
      priority: 0.8,
    })),
  ]
}
