import type { Metadata } from 'next';
import './theme.css';

export const metadata:Metadata={title:'HYDRA · Operação editorial',description:'Planejamento e produção editorial'};
export const dynamic='force-dynamic';
export default function Layout({children}:{children:React.ReactNode}) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
