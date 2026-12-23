import { Dashboard } from '@/components/dashboard';
import { EarlyIdentity } from '@/components/early-identity';

import {metadataFor} from '@/lib/site';
export const metadata=metadataFor('overview');
export default function Home() {
  return <><EarlyIdentity /><Dashboard /></>;
}
