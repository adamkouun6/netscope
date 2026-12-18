import { Dashboard } from '@/components/dashboard';

import {metadataFor} from '@/lib/site';
export const metadata=metadataFor('overview');
export default function Home() {
  return <Dashboard />;
}
