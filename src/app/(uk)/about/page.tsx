import {pageMetadata} from '@/lib/site';
import {BreadcrumbLd} from '@/components/breadcrumb-ld';
import {Handbook} from '@/components/handbook';
export const metadata=pageMetadata('/about','Про нас','Хто створює NetScope, як ми розвиваємо мережеві інструменти та пояснюємо результати перевірок.');
export default function About(){return <><BreadcrumbLd path="/about" name="Про нас" en={false}/><Handbook about/></>}
