import {pageMetadata} from '@/lib/site';
import {BreadcrumbLd} from '@/components/breadcrumb-ld';
import {Handbook} from '@/components/handbook';
export const metadata=pageMetadata('/guide','Мережевий посібник','Як виміряти швидкість інтернету, прочитати DNS, зрозуміти пінг і знайти причину перебоїв.');
export default function Guide(){return <><BreadcrumbLd path="/guide" name="Мережевий посібник" en={false}/><Handbook/></>}
